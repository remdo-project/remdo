from urllib.parse import quote

from accounts.models import User
from django.test import TestCase
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember
from workspaces.source import NOTE_KINDS

from .serializers import NOTE_SHAPES
from .service import AccountRoot


class NotesApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.client.force_login(self.user)

    def read(self, ref, **query):
        return self.client.get(f"/api/notes/{quote(ref, safe='')}", query)

    def call(self, operations, expected=None):
        return self.client.post(
            "/api/notes",
            {"operations": operations, "expected": expected or {}},
            content_type="application/json",
        )

    def test_each_note_read_returns_has_its_kinds_published_shape(self):
        self.assertEqual(set(NOTE_SHAPES), {AccountRoot.kind, *NOTE_KINDS})
        workspace = Workspace.objects.create(name="Plan", owner=self.user)
        content = b"- [x] a\n\n    > body\n1. b\n"
        store.commit(workspace, self.user, "", {"README.md": (None, content)})

        def walk(note):
            yield note
            for child in note.get("children", []):
                yield from walk(child)

        notes = [
            *walk(self.read("me", depth=5, runs=True).json()),
            self.read(f"{workspace.pk}/README.md", content=True).json(),
        ]

        notes += walk(self.read("me", query="a", runs=True).json())

        for note in notes:
            with self.subTest(note["kind"]):
                shape = NOTE_SHAPES[note["kind"]](data=note)
                self.assertTrue(shape.is_valid(), shape.errors)
                self.assertLessEqual(set(note), set(shape.fields))
        kinds = {"account", "notebook", "document", "outlineNote", "body"}
        self.assertEqual({note["kind"] for note in notes}, kinds)

    def test_only_signed_in_users_reach_notes(self):
        self.client.logout()

        self.assertEqual(self.read("me").status_code, 403)
        self.assertEqual(
            self.call([{"op": "insert", "kind": "notebook", "text": "x"}]).status_code, 403
        )

    def test_the_app_creates_reads_saves_and_deletes_a_workspace(self):
        created = self.call([{"op": "insert", "parent": "me", "kind": "notebook", "text": "Trip"}])
        self.assertEqual(created.status_code, 200, created.json())
        [result] = created.json()["results"]
        readme = f"{result['ref']}/README.md"

        root = self.read("me", depth=2).json()
        [workspace] = [child for child in root["children"] if child["ref"] == result["ref"]]
        self.assertEqual(workspace["text"], "Trip")
        [document] = workspace["children"]
        self.assertEqual((document["ref"], document["version"]), (readme, None))

        saved = self.call(
            [{"op": "setContent", "target": readme, "content": "- a\n"}], {readme: None}
        )
        self.assertEqual(saved.status_code, 200, saved.json())
        self.assertEqual(self.read(readme, content="true").json()["content"], "- a\n")

        deleted = self.call([{"op": "delete", "target": result["ref"], "withChildren": True}])
        self.assertEqual(deleted.status_code, 200, deleted.json())
        self.assertFalse(Workspace.objects.filter(pk=result["ref"]).exists())

    def test_a_documents_notes_read_through_their_references(self):
        workspace = Workspace.objects.create(name="Trip", owner=self.user)
        content = b"- pack\n    - id:: k3x9\n    - socks\n"
        store.commit(workspace, self.user, "", {"README.md": (None, content)})

        listed = self.read(f"{workspace.pk}/README.md", depth=2).json()
        [pack] = listed["children"]
        [socks] = pack["children"]

        self.assertEqual((pack["ref"], pack["kind"]), (f"{workspace.pk}_k3x9", "outlineNote"))
        for ref, text in ((pack["ref"], "pack"), (socks["ref"], "socks")):
            with self.subTest(ref=ref):
                self.assertEqual(self.read(ref, depth=0).json()["text"], text)

    def test_list_type_and_checked_state_change_through_their_operations(self):
        workspace = Workspace.objects.create(name="Trip", owner=self.user)
        store.commit(workspace, self.user, "", {"README.md": (None, b"- pack\n")})
        readme = f"{workspace.pk}/README.md"
        [pack] = self.read(readme).json()["children"]

        listed = self.call([{"op": "setListType", "target": readme, "listType": "check"}])
        unchecked = self.call([{"op": "setChecked", "target": pack["ref"], "checked": False}])
        checked = self.call([{"op": "setChecked", "target": pack["ref"], "checked": True}])
        unknown = self.call([{"op": "setListType", "target": readme, "listType": "table"}])

        self.assertEqual(listed.status_code, 200, listed.json())
        self.assertEqual((unchecked.status_code, unchecked.json()["changes"]), (200, []))
        self.assertEqual(checked.status_code, 200, checked.json())
        self.assertEqual(unknown.status_code, 400)
        self.assertEqual(store.read(workspace, "README.md").content, b"- [x] pack\n")

    def test_refusals_carry_their_code_operation_and_current_versions(self):
        workspace = Workspace.objects.create(name="Trip", owner=self.user)
        store.commit(workspace, self.user, "", {"README.md": (None, b"- theirs\n")})
        readme = f"{workspace.pk}/README.md"

        stale = self.call(
            [{"op": "setContent", "target": readme, "content": "- mine\n"}], {readme: None}
        )
        missing = self.read(f"{workspace.pk}/missing.md")
        malformed = self.call([{"op": "setContent"}])

        current = store.read(workspace, "README.md").blob_hash
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(
            {key: stale.json()[key] for key in ("code", "index", "versions")},
            {"code": "FAILED_PRECONDITION", "index": 0, "versions": {readme: current}},
        )
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(malformed.status_code, 400)

    def test_a_viewer_reads_a_notebook_and_every_change_is_refused(self):
        owner = User.objects.create_user("sharer@example.test")
        workspace = Workspace.objects.create(name="Shared", owner=owner)
        store.commit(workspace, owner, "", {"README.md": (None, b"- a\n")})
        WorkspaceMember.objects.create(workspace=workspace, user=self.user, role="view")
        readme = f"{workspace.pk}/README.md"
        version = store.read(workspace, "README.md").blob_hash

        read = self.read(workspace.pk, depth=3)
        note = read.json()["children"][0]["children"][0]["ref"]
        changes = [
            {"op": "setText", "target": workspace.pk, "text": "Mine"},
            {"op": "setContent", "target": readme, "content": "- b\n"},
            {"op": "ensureId", "target": readme},
            {"op": "insert", "parent": note, "position": "last", "text": "b"},
            {"op": "setChecked", "target": note, "checked": True},
        ]
        refused = [self.call([change], {readme: version}) for change in changes]

        self.assertEqual(read.status_code, 200)

        def offered(node):
            yield node["operations"]
            for child in node.get("children", []):
                yield from offered(child)

        self.assertEqual(set(map(tuple, offered(read.json()))), {("read",)})
        for change, response in zip(changes, refused, strict=True):
            with self.subTest(change["op"]):
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.json()["code"], "PERMISSION_DENIED")
        self.assertEqual(Workspace.objects.get(pk=workspace.pk).name, "Shared")
        self.assertEqual(store.read(workspace, "README.md").blob_hash, version)
