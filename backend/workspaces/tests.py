import subprocess
import tempfile
from datetime import timedelta
from unittest.mock import patch

from accounts.models import User
from django.test import TestCase
from django.utils import timezone
from dulwich.objects import Blob, ShaFile
from dulwich.repo import Repo

from . import store
from .models import FILE_MAX_BYTES, GitObject, Workspace


class WorkspaceStoreTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Personal", owner=self.owner)

    def commit(self, changes, expected=None, message=""):
        """Commit, expecting each changed file as it currently is unless told otherwise."""
        if expected is None:
            expected = {path: store.read(self.workspace, path).blob_hash for path in changes}
        return store.commit(
            self.workspace,
            self.owner,
            message,
            {path: (expected[path], content) for path, content in changes.items()},
        )

    def content(self, path):
        return store.read(self.workspace, path).content

    def test_content_round_trips_byte_exact(self):
        files = {
            "a.md": b"- no final newline",
            "b.md": b"- trailing spaces   \n\n\n",
            "c.md": "- [x] done\r\n- café 😀\n".encode(),
            "image.png": b"\x89PNG\r\n\x1a\n\x00\xff\xfe binary",
            "empty.txt": b"",
        }
        self.commit(files)

        for path, content in files.items():
            with self.subTest(path=path):
                self.assertEqual(self.content(path), content)
        self.assertEqual(list(store.list_paths(self.workspace).files), sorted(files))

    def test_identical_content_is_stored_once(self):
        self.commit({"a.md": b"same\n", "b.md": b"same\n"})
        self.commit({"c.md": b"same\n"})

        self.assertEqual(
            GitObject.objects.filter(workspace=self.workspace, type=Blob.type_num).count(), 1
        )

    def test_files_over_the_size_limit_are_rejected(self):
        self.commit({"limit.bin": b"x" * FILE_MAX_BYTES})

        with self.assertRaises(store.InvalidContent):
            self.commit({"over.bin": b"x" * (FILE_MAX_BYTES + 1)})

    def test_changed_file_is_refused_and_nothing_written(self):
        self.commit({"a.md": b"one\n"})
        read = store.read(self.workspace, "a.md")
        self.commit({"a.md": b"two\n"})
        revisions = store.history(self.workspace)

        with self.assertRaises(store.StaleFile):
            self.commit(
                {"a.md": b"conflicting\n", "b.md": b"new\n"},
                expected={"a.md": read.blob_hash, "b.md": None},
            )

        self.assertEqual(self.content("a.md"), b"two\n")
        self.assertIsNone(self.content("b.md"))
        self.assertEqual(store.history(self.workspace), revisions)

    def test_file_created_since_read_is_refused(self):
        missing = store.read(self.workspace, "a.md")
        self.commit({"a.md": b"theirs\n"})

        with self.assertRaises(store.StaleFile):
            self.commit({"a.md": b"mine\n"}, expected={"a.md": missing.blob_hash})

    def test_commits_to_other_files_dont_conflict(self):
        self.commit({"a.md": b"one\n"})
        read = store.read(self.workspace, "a.md")
        other = self.commit({"b.md": b"other\n"})

        mine = self.commit({"a.md": b"mine\n"}, expected={"a.md": read.blob_hash})

        self.assertEqual([r.id for r in store.history(self.workspace)][:2], [mine, other])
        self.assertEqual(
            store.files_at(self.workspace, mine), {"a.md": b"mine\n", "b.md": b"other\n"}
        )

    def test_file_added_or_changed_under_a_listed_folder_is_refused(self):
        self.commit({"notes/a.md": b"a\n", "notesbook.md": b"beside, not under\n"})
        listed = store.list_paths(self.workspace, "notes")
        self.commit({"notesbook.md": b"changed\n"})
        self.assertEqual(store.list_paths(self.workspace, "notes"), listed)
        self.assertEqual(list(listed.files), ["notes/a.md"])

        for change in ({"notes/b.md": b"added\n"}, {"notes/a.md": b"changed\n"}):
            with self.subTest(change=change):
                self.commit(change)
                with self.assertRaises(store.StaleFile):
                    store.commit(
                        self.workspace,
                        self.owner,
                        "",
                        {"notes/c.md": (None, b"mine\n")},
                        folders={"notes": listed.version},
                    )
                self.assertIsNone(self.content("notes/c.md"))
                listed = store.list_paths(self.workspace, "notes")

    def test_delete_keeps_history(self):
        first = self.commit({"a.md": b"kept in history\n"})
        second = self.commit({"a.md": None})

        self.assertIsNone(self.content("a.md"))
        self.assertEqual(store.files_at(self.workspace, first), {"a.md": b"kept in history\n"})
        self.assertEqual(store.files_at(self.workspace, second), {})

    def test_every_revision_rebuilds_from_history(self):
        steps = [
            {"a.md": b"1\n", "b.md": b"1\n"},
            {"a.md": b"2\n"},
            {"b.md": None, "dir/c.md": b"1\n"},
            {"a.md": None, "b.md": b"back\n"},
        ]
        expected, revisions = {}, []
        for changes in steps:
            head = self.commit(changes)
            for path, content in changes.items():
                if content is None:
                    expected.pop(path)
                else:
                    expected[path] = content
            revisions.append((head, dict(expected)))

        for revision, files in revisions:
            with self.subTest(revision=revision):
                self.assertEqual(store.files_at(self.workspace, revision), files)
        self.assertEqual(
            {path: self.content(path) for path in list(store.list_paths(self.workspace).files)},
            expected,
        )

    def test_invalid_paths_are_rejected(self):
        for path in (
            "",
            "/a.md",
            "a/../b.md",
            "./a.md",
            "a//b.md",
            "a/",
            "a\\b.md",
            "a\nb.md",
            "a:b.md",
            "trailing.",
            "dir /a.md",
            "CON.md",
            "docs/lpt1.txt",
            "COM¹.md",
            "lpt0.md",
            "a\x85b.md",
            "a\ud800b.md",
            "x" * 256 + ".md",
            "dir/" + "x" * 197,
            ".git/config",
            ".GIT/hooks/post-checkout",
            ".g\u200cit/config",
            "git~1/config",
            "CONIN$.md",
            "NUL .txt",
        ):
            with self.subTest(path=path), self.assertRaises(store.InvalidPath):
                self.commit({path: b"x\n"})

    def test_paths_a_case_insensitive_filesystem_cant_hold_are_rejected(self):
        with self.assertRaises(store.InvalidPath):
            self.commit({"Notes.md": b"a\n", "notes.md": b"b\n"})

        self.commit({"Notes.md": b"a\n", "dir/x.md": b"x\n"})
        for changes in (
            {"NOTES.md": b"b\n"},
            {"notes.md/y.md": b"y\n"},
            {"DIR": b"file\n"},
            {"Dir/y.md": b"y\n"},
        ):
            with self.subTest(changes=changes), self.assertRaises(store.InvalidPath):
                self.commit(changes)

        renamed = self.commit({"Notes.md": None, "notes.md": b"a\n"})
        self.assertEqual(list(store.list_paths(self.workspace).files), ["dir/x.md", "notes.md"])
        self.assertEqual(
            store.files_at(self.workspace, renamed), {"dir/x.md": b"x\n", "notes.md": b"a\n"}
        )

    def test_longest_portable_path_is_accepted(self):
        self.commit({"dir/" + "x" * 196: b"x\n"})

    def test_unicode_paths_are_normalized(self):
        decomposed = "café.md"
        self.commit({decomposed: b"x\n"})

        self.assertEqual(list(store.list_paths(self.workspace).files), ["café.md"])
        self.assertEqual(self.content(decomposed), b"x\n")

    def test_history_is_a_git_repository_that_git_reads(self):
        self.owner.first_name = "Ann <ann@example.test>\nEvil"
        self.commit({"README.md": b"- one\n", "notes/a.md": b"a\n"}, message="first")
        self.commit({"README.md": b"- two\n", "notes/a.md": None}, message="second")

        with tempfile.TemporaryDirectory() as path:
            repo = Repo.init_bare(path)
            for oid, type_, data in GitObject.objects.filter(workspace=self.workspace).values_list(
                "oid", "type", "data"
            ):
                repo.object_store.add_object(ShaFile.from_raw_string(type_, bytes(data)))
            repo.refs[b"refs/heads/main"] = self.workspace.head.encode()
            repo.refs.set_symbolic_ref(b"HEAD", b"refs/heads/main")

            def git(*args):
                return subprocess.run(
                    ["git", *args], cwd=path, check=True, capture_output=True, text=True
                ).stdout

            git("fsck", "--full", "--strict")
            self.assertEqual(git("log", "--format=%s").split(), ["second", "first"])
            self.assertEqual(git("show", "HEAD~1:notes/a.md"), "a\n")
            self.assertEqual(git("ls-tree", "-r", "--name-only", "HEAD").split(), ["README.md"])

    def test_deleting_a_workspace_deletes_its_history_and_leaves_others(self):
        other = Workspace.objects.create(name="Other", owner=self.owner)
        store.commit(other, self.owner, "", {"shared.md": (None, b"shared\n")})
        self.commit({"shared.md": b"shared\n", "own.md": b"own\n"})
        self.commit({"own.md": b"edited\n"})

        self.workspace.delete()

        self.assertFalse(GitObject.objects.exclude(workspace=other).exists())
        self.assertEqual(store.read(other, "shared.md").content, b"shared\n")

    def test_deleting_an_account_deletes_its_workspaces_content(self):
        self.commit({"a.md": b"private\n"})

        self.owner.delete()

        self.assertFalse(GitObject.objects.exists())

    def test_unchanged_or_invalid_changes_are_rejected(self):
        self.commit({"a.md": b"same\n"})

        with self.assertRaises(store.NoChanges):
            self.commit({"a.md": b"same\n"})
        with self.assertRaises(store.InvalidPath):
            self.commit({"missing.md": None})
        with self.assertRaises(store.InvalidContent):
            self.commit({"b.md": "text, not bytes\n"})


class OpenHeadTests(TestCase):
    """A live document's saves gather in an open head until it is sealed."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")
        cls.agent = User.objects.create_user("agent@example.test", "Agent-password-123")

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Personal", owner=self.owner)
        self.now = timezone.now()

    def save(self, content, author=None, after=timedelta(0), continuing=True):
        self.now += after
        expected = store.read(self.workspace, "a.md").blob_hash
        with patch("django.utils.timezone.now", return_value=self.now):
            return store.commit(
                self.workspace,
                author or self.owner,
                "save",
                {"a.md": (expected, content)},
                continuing=continuing,
            )

    def test_saves_by_one_author_in_quick_succession_gather_in_one_revision(self):
        first = self.save(b"1\n")
        second = self.save(b"2\n", after=timedelta(seconds=90))

        self.assertEqual([revision.id for revision in store.history(self.workspace)], [second])
        self.assertNotEqual(second, first)
        self.assertEqual(store.files_at(self.workspace, second), {"a.md": b"2\n"})
        self.assertEqual(store.contents(self.workspace, [store.blob_hash(b"1\n"), first]), {})
        self.assertFalse(GitObject.objects.filter(workspace=self.workspace, oid=first).exists())

    def test_a_save_to_another_file_keeps_what_the_open_head_wrote_before(self):
        self.save(b"1\n")
        with patch("django.utils.timezone.now", return_value=self.now + timedelta(seconds=10)):
            head = store.commit(
                self.workspace, self.owner, "save", {"b.md": (None, b"b\n")}, continuing=True
            )

        self.assertEqual(len(store.history(self.workspace)), 1)
        self.assertEqual(store.files_at(self.workspace, head), {"a.md": b"1\n", "b.md": b"b\n"})

    def test_a_pause_or_another_author_seals_the_head(self):
        for later in ({"after": timedelta(minutes=3)}, {"author": self.agent}):
            with self.subTest(**{key: str(value) for key, value in later.items()}):
                self.workspace = Workspace.objects.create(name=str(later), owner=self.owner)
                opened = self.save(b"open\n")
                sealed_by = self.save(b"next\n", **later)

                history = store.history(self.workspace)
                self.assertEqual([revision.id for revision in history], [sealed_by, opened])
                self.assertFalse(history[1].open)
                self.assertEqual(store.files_at(self.workspace, opened), {"a.md": b"open\n"})

    def test_an_author_renamed_between_saves_keeps_their_head_open(self):
        self.save(b"1\n")
        self.owner.first_name = "Renamed"
        head = self.save(b"2\n", after=timedelta(seconds=10))

        [revision] = store.history(self.workspace)
        self.assertEqual((revision.id, revision.author), (head, store.ident(self.owner)))

    def test_a_head_open_ten_minutes_seals_even_while_saves_continue(self):
        self.save(b"0\n")
        for minute in range(1, 11):
            head = self.save(f"{minute}\n".encode(), after=timedelta(minutes=1))

        self.assertEqual(len(store.history(self.workspace)), 2)
        self.assertEqual(store.history(self.workspace)[0].id, head)

    def test_a_commit_that_isnt_continuing_adds_a_sealed_revision(self):
        revision = self.save(b"agent\n", continuing=False)
        after = self.save(b"typed\n")

        history = store.history(self.workspace)
        self.assertEqual([revision.id for revision in history], [after, revision])
        self.assertEqual([revision.open for revision in history], [True, False])

    def test_content_another_revision_holds_is_kept_when_the_head_replaces_it(self):
        first = self.save(b"kept\n", continuing=False)
        self.save(b"typed\n")
        self.save(b"kept\n", after=timedelta(seconds=10))

        self.save(b"mine\n", after=timedelta(seconds=10))

        self.assertEqual(store.files_at(self.workspace, first), {"a.md": b"kept\n"})
