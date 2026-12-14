import math

from accounts.models import User
from django.test import TestCase
from notes import service as notes
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember
from workspaces.source import CANT_HOLD, open_call

from mcp_server import published
from mcp_server.errors import OperationError


class PublishedToolTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(email="published@example.test")

    def workspace(self, content=""):
        operation = {"op": "insert", "kind": "notebook", "text": "Doc", "content": content}
        return notes.call(self.user, [operation])["results"][0]["ref"]

    def read(self, document_id, note_id=None, depth=math.inf):
        return published.read_document(
            self.user, document_id, note_id, depth, lambda note_id: f"/n/{note_id}"
        )

    def file(self, document_id):
        return open_call(self.user, document_id).note_at("README.md").content.decode()

    def test_reads_each_notes_own_marker_and_body_linking_only_notes_with_ids(self):
        document_id = self.workspace(
            "- Trip\n  1. Passport\n  2. Tickets\n     - [x] Booked\n\n       Seat *14C*\n"
            "- named:: [Visa] \\\\\n"
        )
        [hotel] = published.append_children(self.user, document_id, None, [{"text": "Hotel"}])
        self.assertEqual(
            self.read(document_id),
            "- Trip\n"
            "  1. Passport\n"
            "  1. Tickets\n"
            "     - [x] Booked\n"
            "       > Seat *14C*\n"
            "- named:: \\[Visa\\] \\\\\n"
            f"- [Hotel](/n/{hotel})",
        )
        self.assertEqual(
            self.read(document_id, depth=2),
            "- Trip\n  1. Passport\n  1. Tickets *(1 child not shown)*\n"
            f"- named:: \\[Visa\\] \\\\\n- [Hotel](/n/{hotel})",
        )
        self.assertEqual(self.read(self.workspace("# Plan\n\n- Scope\n")), "- Plan\n  - Scope")

    def test_appends_in_the_parents_list_type_and_identifies_only_the_returned_notes(self):
        document_id = self.workspace("1. First\n")
        revisions = len(list(store.history(Workspace.objects.get(pk=document_id))))
        returned = published.append_children(
            self.user,
            document_id,
            None,
            [
                {"text": "  Second  ", "childListType": "check", "children": [{"text": "a\nb"}]},
                {"text": "Th\x00ird", "checked": True},
            ],
        )
        self.assertEqual(len(returned), 2)
        self.assertEqual(
            self.file(document_id),
            f"1. First\n2. Second\n    - id:: {returned[0]}\n    - [ ] a b\n"
            f"3. ~~Th\ufffdird~~\n    - id:: {returned[1]}\n",
        )
        self.assertEqual(
            len(list(store.history(Workspace.objects.get(pk=document_id)))), revisions + 1
        )

    def test_refuses_notes_nested_deeper_than_the_text_format_holds(self):
        document_id = self.workspace()
        for parents in (199, 999):
            note = {"text": "Leaf"}
            for _ in range(parents):
                note = {"text": "Parent", "children": [note]}
            with self.subTest(parents=parents), self.assertRaises(OperationError) as refused:
                published.append_children(self.user, document_id, None, [note])
            self.assertEqual(str(refused.exception), published.TOO_DEEP)
        self.assertEqual(self.file(document_id), "")

    def test_converts_list_children_only_when_they_change_and_refuses_a_note_without_any(self):
        document_id = self.workspace()
        [trip, visa] = published.append_children(
            self.user,
            document_id,
            None,
            [
                {
                    "text": "Trip",
                    "childListType": "check",
                    "children": [{"text": "Pass~port", "checked": True}, {"text": "Tickets"}],
                },
                {"text": "Visa"},
            ],
        )
        published.set_child_list_type(self.user, document_id, trip, "check")
        published.set_child_list_type(self.user, document_id, trip, "number")
        self.assertEqual(
            self.read(document_id, trip), f"- [Trip](/n/{trip})\n  1. ~~Pass\\~port~~\n  1. Tickets"
        )
        with self.assertRaises(OperationError) as refused:
            published.set_child_list_type(self.user, document_id, visa, "check")
        self.assertEqual(str(refused.exception), published.NO_CHILD_LIST)

    def test_renaming_to_the_current_title_succeeds_and_missing_notes_are_named(self):
        document_id = published.create_document(self.user, "Title")["id"]
        self.assertEqual(
            published.rename_document(self.user, document_id, "Title"),
            {"id": document_id, "title": "Title"},
        )
        with self.assertRaises(OperationError) as missing:
            self.read(document_id, "nosuchnote")
        self.assertEqual(str(missing.exception), published.note_missing("nosuchnote"))

    def test_appended_notes_take_the_marker_and_checkbox_of_the_sibling_before_them(self):
        for content, appended in [
            ("1. [ ] a\n2. [ ] b\n", "1. [ ] a\n2. [ ] b\n3. [ ] c\n"),
            ("- [ ] a\n- b\n", "- [ ] a\n- b\n- c\n"),
        ]:
            document_id = self.workspace(content)
            [note] = published.append_children(self.user, document_id, None, [{"text": "c"}])
            self.assertEqual(
                self.file(document_id), appended.replace("c\n", f"c\n    - id:: {note}\n")
            )

    def test_converting_to_numbers_keeps_each_numbers_start(self):
        document_id = self.workspace()
        [trip] = published.append_children(self.user, document_id, None, [{"text": "Trip"}])
        notes.call(
            self.user,
            [
                {
                    "op": "insert",
                    "parent": f"{document_id}_{trip}",
                    "markdown": "3. [ ] a\n4. [ ] b\n",
                }
            ],
        )
        published.set_child_list_type(self.user, document_id, trip, "number")
        self.assertEqual(self.file(document_id), f"- Trip\n    - id:: {trip}\n    3. a\n    4. b\n")

    def test_refuses_notes_the_format_would_read_differently(self):
        document_id = self.workspace()
        with self.assertRaises(OperationError) as refused:
            published.append_children(
                self.user,
                document_id,
                None,
                [{"text": "", "checked": True, "children": [{"text": ""}]}],
            )
        self.assertEqual(str(refused.exception), f"notes: {CANT_HOLD}")
        self.assertEqual(self.file(document_id), "")

    def test_a_refusal_of_the_inserted_markdown_names_the_tools_argument(self):
        with self.assertRaises(OperationError) as refused, published.refusals("notes"):
            raise notes.Refusal("INVALID_ARGUMENT", f"markdown: {CANT_HOLD}")
        self.assertEqual(str(refused.exception), f"notes: {CANT_HOLD}")

    def test_a_viewer_reads_a_document_and_every_change_is_refused(self):
        document_id = self.workspace("- Trip\n  - Visa\n")
        published.append_children(self.user, document_id, None, [{"text": "Hotel"}])
        before = self.file(document_id)
        viewer = User.objects.create_user(email="viewer@example.test")
        WorkspaceMember.objects.create(workspace_id=document_id, user=viewer, role="view")

        self.assertIn("Hotel", published.read_document(viewer, document_id, None, 1, str))
        for change in (
            lambda: published.append_children(viewer, document_id, None, [{"text": "x"}]),
            lambda: published.set_child_list_type(viewer, document_id, None, "check"),
            lambda: published.rename_document(viewer, document_id, "Mine"),
        ):
            with self.assertRaises(OperationError) as refusal:
                change()
            self.assertEqual(refusal.exception.code, "PERMISSION_DENIED")
        self.assertEqual(self.file(document_id), before)
        self.assertEqual(Workspace.objects.get(pk=document_id).name, "Doc")
