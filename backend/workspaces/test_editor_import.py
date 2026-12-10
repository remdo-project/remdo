from datetime import UTC, datetime

from accounts.models import User
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TestCase, TransactionTestCase
from documents.models import Document, DocumentContent, DocumentGrant
from notes import service as notes

from . import outline_tree, store, text_format
from .editor_import import IMPORT_MESSAGE, ImportFailed, import_documents
from .models import WORKSPACE_NAME_MAX_LENGTH, DocumentState, Workspace


def export(states):
    """The exporter's trees, from states that tests store as the documents' text."""
    return {
        pk: text_format.to_json(text_format.read(state.decode())) for pk, state in states.items()
    }


class EditorImportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.member = User.objects.create_user("member@example.test")

    def document(self, title, content=None):
        document = Document.objects.create(owner=self.owner, title=title)
        if content is not None:
            DocumentContent.objects.create(document=document, state=content.encode())
        return document

    def test_make_a_workspace_of_each_document_with_its_text_owner_and_grantees(self):
        created = datetime(2026, 1, 2, tzinfo=UTC)
        document = self.document("Plans", "- a\n    - b\n")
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

    def test_keep_a_notes_editor_id_so_its_reference_still_reaches_it(self):
        document = self.document("Plans", "- a\n    - b\n\n  body\n")

        def exporting(states):
            trees = export(states)
            a = trees[document.pk]["children"][0]
            a["cacheId"] = a["children"][0]["cacheId"] = "n1"
            return trees

        import_documents(exporting)

        self.assertEqual(notes.read(self.owner, f"{document.pk}_n1")["text"], "a")
        tree = DocumentState.objects.get(workspace_id=document.pk).tree
        cache_ids = [note["cacheId"] for note in outline_tree.in_order(tree["children"])]
        self.assertNotIn(None, cache_ids)
        self.assertEqual(len(set(cache_ids)), len(cache_ids))

    def test_name_a_blank_title_and_leave_an_empty_document_without_a_revision(self):
        never_opened = self.document("  ")
        emptied = self.document("Emptied", "")

        import_documents(export)

        self.assertEqual(Workspace.objects.get(pk=never_opened.pk).name, "Untitled")
        for document in (never_opened, emptied):
            workspace = Workspace.objects.get(pk=document.pk)
            self.assertIsNone(workspace.head)

    def test_fail_writing_nothing_when_a_document_doesnt_export(self):
        self.document("Fine", "- a\n")
        broken = self.document("Broken", "- b\n")

        def failing(states):
            raise ImportFailed(f"Editor document {broken.pk}: it holds something unsupported.")

        with self.assertRaisesMessage(ImportFailed, broken.pk):
            import_documents(failing)
        self.assertFalse(Workspace.objects.filter(pk__in=Document.objects.values("pk")).exists())

    def test_fail_writing_nothing_when_a_title_is_longer_than_a_workspace_name(self):
        self.document("Fine", "- a\n")
        long = self.document("x" * (WORKSPACE_NAME_MAX_LENGTH + 1))

        with self.assertRaisesMessage(ImportFailed, long.pk):
            import_documents(export)
        self.assertFalse(Workspace.objects.filter(pk__in=Document.objects.values("pk")).exists())


class EditorImportMigrationTests(TransactionTestCase):
    # Main's schema before the text format.
    before = [
        ("accounts", "0004_verify_existing_email_addresses"),
        ("documents", "0003_documentcontent"),
        ("workspaces", "0004_open_head_and_document_state"),
    ]

    def tearDown(self):
        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

    def test_import_documents_while_upgrading_main(self):
        executor = MigrationExecutor(connection)
        executor.migrate(self.before)
        apps = executor.loader.project_state(self.before).apps
        owner = apps.get_model("accounts", "User").objects.create(email="owner@example.test")
        member = apps.get_model("accounts", "User").objects.create(email="member@example.test")
        document = apps.get_model("documents", "Document").objects.create(
            owner=owner, title="Plans"
        )
        apps.get_model("documents", "DocumentGrant").objects.create(document=document, user=member)

        executor = MigrationExecutor(connection)
        executor.migrate(executor.loader.graph.leaf_nodes())

        workspace = Workspace.objects.get(pk=document.pk)
        self.assertEqual((workspace.name, workspace.owner_id), ("Plans", owner.pk))
        self.assertEqual(list(workspace.members.values_list("user", flat=True)), [member.pk])
