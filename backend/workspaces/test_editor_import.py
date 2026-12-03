import json
from datetime import UTC, datetime

from accounts.models import User
from django.test import TestCase
from documents.models import Document, DocumentContent, DocumentGrant

from . import store
from .editor_import import IMPORT_MESSAGE, ImportFailed, import_documents
from .models import Workspace


def note(text, children=()):
    return {
        "kind": "outline",
        "marker": {"kind": "bullet"},
        "checkbox": None,
        "name": None,
        "runs": [{"kind": "text", "text": text, "marks": []}],
        "id": None,
        "cacheId": None,
        "children": list(children),
    }


def tree(*children):
    return {"id": None, "children": list(children)}


def export(states):
    """The exporter's trees, from states that tests store as the trees' JSON."""
    return {pk: json.loads(state) for pk, state in states.items()}


class EditorImportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.member = User.objects.create_user("member@example.test")

    def document(self, title, content=None):
        document = Document.objects.create(owner=self.owner, title=title)
        if content is not None:
            DocumentContent.objects.create(document=document, state=json.dumps(content).encode())
        return document

    def test_make_a_workspace_of_each_document_with_its_text_owner_and_grantees(self):
        created = datetime(2026, 1, 2, tzinfo=UTC)
        document = self.document("Plans", tree(note("a", [note("b")])))
        Document.objects.filter(pk=document.pk).update(created_at=created)
        DocumentGrant.objects.create(document=document, user=self.member)

        import_documents(export)

        workspace = Workspace.objects.get(pk=document.pk)
        self.assertEqual(
            (workspace.name, workspace.owner, workspace.created_at),
            ("Plans", self.owner, created),
        )
        self.assertEqual(list(workspace.members.values_list("user", flat=True)), [self.member.pk])
        self.assertEqual(store.read(workspace, store.README).content, b"- a\n    - b\n")
        [revision] = store.history(workspace)
        commit = store._object(workspace, revision.id)
        self.assertEqual(
            (revision.author, revision.open, commit.message.decode()),
            (store.ident(self.owner), False, IMPORT_MESSAGE),
        )

    def test_name_a_blank_title_and_leave_an_empty_document_without_a_revision(self):
        never_opened = self.document("  ")
        emptied = self.document("Emptied", tree())

        import_documents(export)

        self.assertEqual(Workspace.objects.get(pk=never_opened.pk).name, "Untitled")
        for document in (never_opened, emptied):
            workspace = Workspace.objects.get(pk=document.pk)
            self.assertIsNone(workspace.head)

    def test_fail_writing_nothing_when_a_document_doesnt_export(self):
        self.document("Fine", tree(note("a")))
        broken = self.document("Broken", tree(note("b")))

        def failing(states):
            raise ImportFailed(f"Editor document {broken.pk}: it holds something unsupported.")

        with self.assertRaisesMessage(ImportFailed, broken.pk):
            import_documents(failing)
        self.assertFalse(Workspace.objects.exists())

    def test_fail_writing_nothing_when_a_title_is_longer_than_a_workspace_name(self):
        self.document("Fine", tree(note("a")))
        long = self.document("x" * 201)

        with self.assertRaisesMessage(ImportFailed, long.pk):
            import_documents(export)
        self.assertFalse(Workspace.objects.exists())
