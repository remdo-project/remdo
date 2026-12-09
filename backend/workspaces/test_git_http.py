import base64
import gzip
import os
import subprocess
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from accounts import access_tokens
from accounts.models import AccessToken, User
from django.test import LiveServerTestCase, TestCase
from django.utils import timezone
from dulwich.protocol import pkt_line

from . import store
from .models import Workspace, WorkspaceMember


class GitAccessTests(LiveServerTestCase):
    """Real Git clones and pulls notebooks from the live server."""

    def setUp(self):
        self.owner = User.objects.create_user("owner@example.test", "Owner-password-123")
        self.member = User.objects.create_user("member@example.test", "Member-password-123")
        self.workspace = Workspace.objects.create(name="Research notes", owner=self.owner)
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)
        self.now = timezone.now()
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.home = Path(home.name)
        # Git runs without the developer's configuration, credential helpers or prompts.
        self.env = {
            "PATH": os.environ["PATH"],
            "HOME": home.name,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_TERMINAL_PROMPT": "0",
            "LC_ALL": "C",
        }

    def save(self, text):
        """Save README.md as a live document's save does."""
        self.now += timedelta(seconds=10)
        expected = store.read(self.workspace, store.README).blob_hash
        with patch("django.utils.timezone.now", return_value=self.now):
            return store.commit(
                self.workspace,
                self.owner,
                "save",
                {store.README: (expected, text.encode())},
                continuing=True,
            )

    def url(self, token, notebook_id=None):
        host = self.live_server_url.removeprefix("http://")
        return (
            f"http://git:{token}@{host}/git/{notebook_id or self.workspace.pk}/research-notes.git"
        )

    def git(self, *args, cwd=None):
        return subprocess.run(
            ["git", *args],
            cwd=cwd or self.home,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=60,
        )

    def clone(self, token):
        result = self.git("clone", self.url(token))
        self.assertEqual(result.returncode, 0, result.stderr)
        return self.home / "research-notes"

    def test_a_member_clones_and_pulls_everything_saved_up_to_each_fetch(self):
        self.save("- one\n")
        cloned_revision = self.save("- one\n- two\n")
        clone = self.clone(access_tokens.issue(self.member, "Laptop"))

        self.assertEqual((clone / "README.md").read_text(), "- one\n- two\n")
        self.assertEqual(self.git("rev-parse", "HEAD", cwd=clone).stdout.strip(), cloned_revision)
        # The clone sealed the revision it fetched, so the next save starts a new one.
        latest = self.save("- one\n- two\n- three\n")
        self.assertEqual(
            [revision.id for revision in store.history(self.workspace)][1], cloned_revision
        )

        pull = self.git("pull", "--ff-only", cwd=clone)
        self.assertEqual(pull.returncode, 0, pull.stderr)
        self.assertEqual((clone / "README.md").read_text(), "- one\n- two\n- three\n")
        self.assertEqual(self.git("rev-parse", "HEAD", cwd=clone).stdout.strip(), latest)

    def test_a_never_saved_notebook_clones_onto_main_and_pulls_its_first_save(self):
        clone = self.clone(access_tokens.issue(self.member, "Laptop"))
        self.assertEqual(self.git("branch", "--show-current", cwd=clone).stdout.strip(), "main")
        self.assertEqual(
            self.git("log", "--format=%an %s", cwd=clone).stdout.strip(),
            "RemDo user Start the notebook",
        )
        first = self.save("- first\n")

        pull = self.git("pull", cwd=clone)
        self.assertEqual(pull.returncode, 0, pull.stderr)
        self.assertEqual(self.git("rev-parse", "HEAD", cwd=clone).stdout.strip(), first)

    def test_a_token_works_when_git_sends_no_username(self):
        self.save("- one\n")
        token = access_tokens.issue(self.owner, "Laptop")

        result = self.git("clone", self.url(token).replace("//git:", "//:"))

        self.assertEqual(result.returncode, 0, result.stderr)

    def test_a_partial_clone_checks_out_every_file(self):
        self.save("- one\n")

        result = self.git(
            "clone", "--filter=blob:none", self.url(access_tokens.issue(self.owner, ""))
        )

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.home / "research-notes" / "README.md").read_text(), "- one\n")

    def test_a_push_is_refused_as_read_only(self):
        self.save("- one\n")
        clone = self.clone(access_tokens.issue(self.owner, "Laptop"))
        self.git(
            "-c",
            "user.name=Owner",
            "-c",
            "user.email=o@x",
            "commit",
            "--allow-empty",
            "-m",
            "x",
            cwd=clone,
        )

        push = self.git("push", cwd=clone)
        self.assertNotEqual(push.returncode, 0)
        self.assertIn("remote: RemDo Git access is read-only.", push.stderr)

    def test_refused_tokens_and_unreadable_notebooks_reveal_nothing(self):
        self.save("- one\n")
        revoked = access_tokens.issue(self.owner, "Revoked")
        AccessToken.objects.filter(name="Revoked").delete()
        outsider = User.objects.create_user("outsider@example.test", "Outsider-password-123")
        outsider_token = access_tokens.issue(outsider, "Laptop")
        deactivated = access_tokens.issue(self.member, "Laptop")
        self.member.is_active = False
        self.member.save()

        for token in (revoked, deactivated, "remdo_pat_guess"):
            result = self.git("clone", self.url(token), "refused")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("remote: Invalid access token.", result.stderr)
            self.assertIn("Authentication failed", result.stderr)
        for notebook_id in (self.workspace.pk, "missing"):
            result = self.git("clone", self.url(outsider_token, notebook_id), "refused")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("remote: Repository not found.", result.stderr)

    def test_a_one_notebook_token_reaches_only_that_notebook(self):
        self.save("- one\n")
        other = Workspace.objects.create(name="Other", owner=self.owner)
        token = access_tokens.issue(self.owner, "Backup", self.workspace.pk)

        self.clone(token)
        for notebook_id in (other.pk, "missing"):
            result = self.git("clone", self.url(token, notebook_id), "refused")
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("remote: This access token can't read this notebook.", result.stderr)
            self.assertIn("Authentication failed", result.stderr)

    def test_a_credential_helper_drops_a_token_refused_for_another_notebook(self):
        other = Workspace.objects.create(name="Other", owner=self.owner)
        token = access_tokens.issue(self.owner, "Backup", self.workspace.pk)
        saved = self.home / "credentials"
        host = self.live_server_url.removeprefix("http://")
        saved.write_text(f"http://git:{token}@{host}\n")

        result = self.git(
            "-c",
            f"credential.helper=store --file={saved}",
            "clone",
            f"http://{host}/git/{other.pk}/other.git",
        )

        self.assertIn("Authentication failed", result.stderr)
        self.assertEqual(saved.read_text(), "")

    def test_a_token_reaches_nothing_its_user_can_no_longer_open(self):
        self.save("- one\n")
        token = access_tokens.issue(self.member, "Laptop", self.workspace.pk)
        WorkspaceMember.objects.filter(user=self.member).delete()

        result = self.git("clone", self.url(token), "refused")

        self.assertIn("remote: Repository not found.", result.stderr)


class UploadPackRequestTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner@example.test", "Owner-password-123")
        self.workspace = Workspace.objects.create(name="Notes", owner=self.owner)
        self.head = store.commit(self.workspace, self.owner, "", {store.README: (None, b"- a\n")})
        token = access_tokens.issue(self.owner, "Laptop")
        self.authorization = "Basic " + base64.b64encode(f"git:{token}".encode()).decode()

    def upload_pack(self, want, encoding=None, haves=0):
        """Request the pack for `want`, as Git does after reading the refs."""
        request = (
            pkt_line(f"want {want} side-band-64k thin-pack ofs-delta\n".encode())
            + pkt_line(None)
            + pkt_line(f"have {want}\n".encode()) * haves
            + pkt_line(b"done\n")
        )
        headers = {"Authorization": self.authorization}
        if encoding == "gzip":
            request = gzip.compress(request)
            headers["Content-Encoding"] = "gzip"
        return self.client.post(
            f"/git/{self.workspace.pk}.git/git-upload-pack",
            request,
            content_type="application/x-git-upload-pack-request",
            headers=headers,
        )

    def test_a_gzip_encoded_request_gets_its_pack(self):
        # Git compresses request bodies over 1 KiB, as a long history's haves make them.
        response = self.upload_pack(self.head, encoding="gzip")

        self.assertEqual(response.status_code, 200)
        self.assertIn(b"PACK", response.content)

    def test_a_malformed_request_is_refused(self):
        response = self.client.post(
            f"/git/{self.workspace.pk}.git/git-upload-pack",
            pkt_line(f"want {self.head} side-band-64k thin-pack ofs-delta shallow\n".encode())
            + pkt_line(b"deepen many\n")
            + pkt_line(None),
            content_type="application/x-git-upload-pack-request",
            headers={"Authorization": self.authorization},
        )

        self.assertEqual(response.status_code, 400)

    def test_a_request_expanding_past_the_limit_is_refused(self):
        with patch("workspaces.git_http.MAX_REQUEST_BYTES", 64 * 1024):
            response = self.upload_pack(self.head, encoding="gzip", haves=2000)

        self.assertEqual(response.status_code, 413)

    def test_a_corrupt_gzip_body_is_refused(self):
        response = self.client.post(
            f"/git/{self.workspace.pk}.git/git-upload-pack",
            b"not gzip",
            content_type="application/x-git-upload-pack-request",
            headers={"Authorization": self.authorization, "Content-Encoding": "gzip"},
        )

        self.assertEqual(response.status_code, 400)

    def test_a_save_after_the_refs_were_read_leaves_the_advertised_head_fetchable(self):
        store.commit(
            self.workspace,
            self.owner,
            "save",
            {store.README: (store.read(self.workspace, store.README).blob_hash, b"- b\n")},
            continuing=True,
        )

        response = self.upload_pack(self.head)

        self.assertEqual(response.status_code, 200)
        self.assertIn(b"PACK", response.content)
