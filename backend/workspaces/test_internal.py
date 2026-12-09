import base64
import json
from unittest.mock import patch

from accounts.models import User
from django.conf import settings
from django.db import DatabaseError
from django.test import Client, TestCase, override_settings

from . import outline_tree, store, text_format
from .models import LINK_KEY_HEADER, DocumentState, GitObject, Workspace, WorkspaceMember

EMPTY = {"id": None, "children": []}


def tree_of(text):
    return text_format.to_json(text_format.read(text))


LINKED = tree_of("- see **this** <https://x.com>\n")
# The note above with its autolink deleted in the editor, which still holds it as written.
UNLINKED = {
    **LINKED,
    "children": [{**LINKED["children"][0], "runs": [{"kind": "verbatim", "text": "see **this**"}]}],
}


@override_settings(CSRF_TRUSTED_ORIGINS=["https://app.example"])
class WorkspaceRoomTests(TestCase):
    """The hub's loads and saves of a workspace's document, through the internal endpoints."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.other = User.objects.create_user("other@example.test")
        cls.member = User.objects.create_user("member@example.test", first_name="Mia")

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Notes", owner=self.owner)
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)
        self.client = Client(enforce_csrf_checks=True)
        self.authorize_url = f"/internal/collaboration/notebooks/{self.workspace.pk}/authorize"
        self.content = f"/internal/collaboration/notebooks/{self.workspace.pk}/content"
        self.headers = {"HTTP_X_REMDO_COLLABORATION_SECRET": settings.COLLAB_INTERNAL_SECRET}

    def load(self):
        response = self.client.get(self.content, **self.headers)
        self.assertEqual(response.status_code, 200)
        return response.json()

    def save(self, tree, version, state=b"state", load=False, author=None):
        body = {
            "state": base64.b64encode(state).decode(),
            "tree": tree,
            "version": version,
            "load": load,
            "author": author,
        }
        return self.client.put(
            self.content,
            json.dumps(body),
            content_type="application/json",
            **self.headers,
        )

    def readme(self):
        return store.read(self.workspace, "README.md")

    def test_only_the_owner_and_members_may_open_the_room_and_only_editors_change_it(self):
        viewer = User.objects.create_user("viewer@example.test")
        WorkspaceMember.objects.create(workspace=self.workspace, user=viewer, role="view")

        def authorize(user):
            self.client.force_login(user)
            return self.client.get(
                self.authorize_url, HTTP_ORIGIN="https://app.example", **self.headers
            )

        for user, can_edit in ((self.owner, True), (self.member, True), (viewer, False)):
            self.assertEqual(
                authorize(user).json(), {"userId": str(user.pk), "canEdit": can_edit}, user
            )
        self.assertEqual(authorize(self.other).status_code, 403)

    def test_the_notebooks_link_opens_the_room_read_only_when_the_session_grants_nothing(self):
        self.workspace.link_key = "k" * 22
        self.workspace.save()

        def authorize(user, key, origin="https://app.example"):
            if user:
                self.client.force_login(user)
            else:
                self.client.logout()
            return self.client.get(
                self.authorize_url,
                HTTP_ORIGIN=origin,
                headers={LINK_KEY_HEADER: key},
                **self.headers,
            )

        via_link = {"canEdit": False, "viaLink": True}
        self.assertEqual(authorize(None, "k" * 22).json(), via_link)
        self.assertEqual(authorize(self.other, "k" * 22).json(), via_link)
        self.assertEqual(
            authorize(self.member, "k" * 22).json(),
            {"userId": str(self.member.pk), "canEdit": True},
        )
        refused = [
            authorize(None, "x" * 22),
            authorize(None, ""),
            authorize(None, "k" * 22, origin="https://attacker.example"),
        ]
        self.workspace.link_key = ""
        self.workspace.save()
        refused.append(authorize(None, "k" * 22))
        self.assertEqual([response.status_code for response in refused], [403] * 4)

    def test_a_browser_session_opens_the_room_only_from_a_trusted_origin(self):
        self.client.force_login(self.owner)
        for origin in ("", "https://attacker.example", "null"):
            response = self.client.get(self.authorize_url, HTTP_ORIGIN=origin, **self.headers)
            self.assertEqual(response.status_code, 403, origin)

    def test_every_operation_requires_the_internal_secret(self):
        self.client.force_login(self.owner)
        for secret in ("", "wrong", "é"):
            headers = {"HTTP_X_REMDO_COLLABORATION_SECRET": secret}
            responses = [
                self.client.get(self.authorize_url, HTTP_ORIGIN="https://app.example", **headers),
                self.client.get(self.content, **headers),
                self.client.put(self.content, "{}", content_type="application/json", **headers),
            ]
            self.assertEqual([response.status_code for response in responses], [403] * 3, secret)
        self.assertFalse(DocumentState.objects.exists())

    def test_a_save_must_be_json_and_content_takes_only_loads_and_saves(self):
        response = self.client.put(
            self.content, b"state", content_type="application/octet-stream", **self.headers
        )
        self.assertEqual(response.status_code, 415)
        self.assertEqual(self.client.post(self.content, **self.headers).status_code, 405)
        self.assertFalse(DocumentState.objects.exists())

    def test_integrations_and_operators_cannot_open_the_room(self):
        with patch("accounts.delegated.delegated_user", return_value=self.owner):
            bearer = self.client.get(
                self.authorize_url, HTTP_AUTHORIZATION="Bearer token", **self.headers
            )
        operator = self.client.get(
            self.authorize_url, HTTP_X_REMDO_COLLABORATION_OPERATOR="1", **self.headers
        )

        self.assertEqual([bearer.status_code, operator.status_code], [403, 403])

    def test_an_empty_workspace_loads_and_saves_without_writing_a_file(self):
        self.assertEqual(self.load(), {"version": None, "state": None, "tree": EMPTY})

        self.assertEqual(self.save(EMPTY, None).json(), {"version": None})

        self.assertIsNone(self.readme().blob_hash)
        self.assertEqual(store.history(self.workspace), [])
        self.assertEqual(
            self.load(),
            {
                "version": None,
                "state": base64.b64encode(b"state").decode(),
            },
        )

    def test_a_save_writes_the_trees_text_and_its_state_together(self):
        response = self.save(tree_of("- one\n- two\n"), None, b"saved")

        file = self.readme()
        self.assertEqual(file.content, b"- one\n- two\n")
        self.assertEqual(response.json(), {"version": file.blob_hash})
        self.assertEqual(
            [revision.author for revision in store.history(self.workspace)],
            [store.ident(self.owner)],
        )
        row = DocumentState.objects.get(workspace=self.workspace)
        self.assertEqual((bytes(row.state), row.version), (b"saved", file.blob_hash))

    def test_saves_while_typing_gather_in_the_open_head(self):
        version = self.save(tree_of("- one\n"), None).json()["version"]
        self.save(tree_of("- one\n- two\n"), version)

        [revision] = store.history(self.workspace)
        self.assertTrue(revision.open)
        self.assertEqual(
            store.files_at(self.workspace, revision.id), {"README.md": b"- one\n- two\n"}
        )

    def test_a_save_is_authored_by_its_editor_if_they_have_access_or_else_by_the_owner(self):
        saves = [
            ("- one\n", str(self.member.pk)),
            ("- one\n- two\n", None),
            ("- two\n", str(self.other.pk)),
        ]
        version = None
        for text, author in saves:
            version = self.save(tree_of(text), version, author=author).json()["version"]

        # Newest first: the owner's save seals the member's revision; the stranger's continues it.
        self.assertEqual(
            [revision.author for revision in store.history(self.workspace)],
            [store.ident(self.owner), store.ident(self.member)],
        )

    def test_a_loading_rooms_save_writes_no_file_even_when_its_tree_reads_differently(self):
        changed = store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"- a\n")})

        response = self.save(tree_of("- a, normalized\n"), self.readme().blob_hash, load=True)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.readme().content, b"- a\n")
        self.assertEqual(Workspace.objects.get(pk=self.workspace.pk).head, changed)

    def test_a_save_that_changes_no_text_updates_only_the_state(self):
        version = self.save(tree_of("- one\n"), None).json()["version"]

        self.save(tree_of("- one\n"), version, b"folded")

        self.assertEqual(len(store.history(self.workspace)), 1)
        self.assertEqual(
            bytes(DocumentState.objects.get(workspace=self.workspace).state), b"folded"
        )

    def test_a_tree_that_doesnt_read_back_as_its_file_takes_the_files_reading_at_the_next_load(
        self,
    ):
        version = self.save(UNLINKED, None).json()["version"]
        again = self.save(UNLINKED, version)
        loaded = self.load()
        self.save(loaded["tree"], version, load=True)

        self.assertEqual(self.readme().content, b"- see **this**\n")
        self.assertEqual(again.json(), {"version": version})
        self.assertEqual(loaded["version"], version)
        self.assertTrue(outline_tree.same(loaded["tree"], tree_of("- see **this**\n")))
        self.assertNotIn("tree", self.load())

    def test_a_tree_that_doesnt_read_back_takes_a_deleted_file_at_the_next_load(self):
        version = self.save(UNLINKED, None).json()["version"]
        store.commit(self.workspace, self.owner, "agent", {"README.md": (version, None)})

        loaded = self.load()

        self.assertIsNone(loaded["version"])
        self.assertTrue(outline_tree.same(loaded["tree"], tree_of("")))

    def test_a_save_that_reads_back_again_leaves_the_next_load_nothing_to_apply(self):
        version = self.save(UNLINKED, None).json()["version"]

        self.save(LINKED, version)

        self.assertNotIn("tree", self.load())

    def test_a_save_keeps_the_files_spelling_while_it_reads_the_same(self):
        changed = store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"* a\n")})
        loaded = self.load()

        self.save(loaded["tree"], loaded["version"])

        self.assertEqual(self.readme().content, b"* a\n")
        self.assertEqual(Workspace.objects.get(pk=self.workspace.pk).head, changed)

    def test_a_save_keeps_the_lines_of_notes_it_leaves_alone(self):
        store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"* a\n* b\n")})

        self.save(tree_of("- a\n- b, typed\n"), self.load()["version"])

        self.assertEqual(self.readme().content, b"* a\n- b, typed\n")

    def test_a_save_whose_kept_spelling_would_be_too_large_writes_the_canonical_text(self):
        store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"*   a\n*   b\n")})
        version = self.load()["version"]

        with patch("workspaces.internal.FILE_MAX_BYTES", 10):
            response = self.save(tree_of("- a2\n- b\n"), version)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.readme().content, b"- a2\n- b\n")

    def test_a_stale_save_writes_nothing_and_returns_the_current_file(self):
        version = self.save(tree_of("- one\n"), None, b"first").json()["version"]
        changed = store.commit(
            self.workspace, self.owner, "agent", {"README.md": (version, b"- agent\n")}
        )

        response = self.save(tree_of("- typed\n"), version, b"second")

        current = self.readme()
        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["version"], current.blob_hash)
        self.assertEqual(outline_tree.stripped(response.json()["tree"]), tree_of("- agent\n"))
        self.assertEqual(current.content, b"- agent\n")
        self.assertEqual(Workspace.objects.get(pk=self.workspace.pk).head, changed)
        self.assertEqual(bytes(DocumentState.objects.get(workspace=self.workspace).state), b"first")

    def test_a_save_retried_after_its_reply_was_lost_is_stale(self):
        version = self.save(tree_of("- one\n"), None).json()["version"]

        response = self.save(tree_of("- one\n- two\n"), None)

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["version"], version)
        self.assertEqual(self.readme().content, b"- one\n")

    def test_a_load_after_the_file_changed_keeps_the_cache_ids_of_the_notes_it_continues(self):
        saved = tree_of("- one\n- two\n")
        for note, cache_id in zip(saved["children"], ("c1", "c2"), strict=True):
            note["cacheId"] = cache_id
        version = self.save(saved, None).json()["version"]
        store.commit(
            self.workspace, self.owner, "agent", {"README.md": (version, b"- one\n- agent\n")}
        )

        loaded = self.load()

        self.assertEqual(outline_tree.stripped(loaded["tree"]), tree_of("- one\n- agent\n"))
        self.assertEqual([note["cacheId"] for note in loaded["tree"]["children"]], ["c1", "c2"])
        self.assertEqual(loaded["version"], self.readme().blob_hash)

    def test_loads_keep_the_cache_ids_they_give(self):
        store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"- a\n")})

        first, second = self.load(), self.load()

        self.assertEqual(first["tree"], second["tree"])
        self.assertEqual(DocumentState.objects.get(workspace=self.workspace).tree, first["tree"])

    def test_the_state_goes_with_its_workspace(self):
        version = self.save(tree_of("- one\n"), None).json()["version"]

        self.workspace.delete()

        self.assertFalse(DocumentState.objects.exists())
        self.assertFalse(GitObject.objects.filter(oid=version).exists())

    def test_saves_and_loads_that_cant_succeed_are_refused_and_reported(self):
        store.commit(self.workspace, self.owner, "agent", {"README.md": (None, b"- a\n")})
        version = self.readme().blob_hash
        with (
            override_settings(SENTRY_DSN="https://public@example.invalid/1"),
            patch("sentry_sdk.capture_message") as report,
            patch("workspaces.internal.FILE_MAX_BYTES", 8),
        ):
            too_large = self.save(tree_of("- longer than eight bytes\n"), version)
            malformed = self.save({"id": None}, version)
            malformed_version = self.save(tree_of("- a\n"), [version])
            malformed_author = self.save(tree_of("- b\n"), version, author=[str(self.owner.pk)])
            store.commit(self.workspace, self.owner, "agent", {"README.md": (version, b"\xff\n")})
            unreadable = self.client.get(self.content, **self.headers)

        codes = ("TOO_LARGE", "MALFORMED", "MALFORMED", "MALFORMED", "UNREADABLE")
        self.assertEqual(
            [
                (r.status_code, r.json())
                for r in (too_large, malformed, malformed_version, malformed_author, unreadable)
            ],
            [(422, {"code": code}) for code in codes],
        )
        self.assertEqual(
            [call.kwargs["tags"] for call in report.call_args_list],
            [{"workspace.refusal": code} for code in codes],
        )
        self.assertEqual(len(store.history(self.workspace)), 2)
        self.assertFalse(DocumentState.objects.exists())

    def test_a_failed_state_write_leaves_no_revision(self):
        with (
            patch.object(DocumentState.objects, "create", side_effect=DatabaseError),
            self.assertRaises(DatabaseError),
        ):
            self.save(tree_of("- one\n"), None)

        self.assertIsNone(self.readme().blob_hash)
        self.assertEqual(store.history(self.workspace), [])
