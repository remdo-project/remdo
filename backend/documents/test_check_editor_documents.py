import json
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from accounts.models import User
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase
from workspaces import text_format

from .management.commands import check_editor_documents
from .models import Document, DocumentContent

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/editor-export/cases.json"


def tree_of(text):
    return text_format.to_json(text_format.read(text))


def exported(tree, unhandled=None):
    return {"tree": tree, "unhandled": unhandled or {}, "dropped": {}}


class ExportedCaseTests(SimpleTestCase):
    """The trees Node's exporter reads from the shared stored states, as text."""

    def test_each_exported_tree_writes_as_its_text_and_reads_back(self):
        for case in json.loads(CASES.read_text(encoding="utf-8")):
            if "text" not in case:
                continue
            with self.subTest(case["name"]):
                self.assertEqual(check_editor_documents.as_text(case["tree"]), (case["text"], True))


class CheckEditorDocumentsTests(TestCase):
    """The check of editor documents, with the Node exporter's results stubbed."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")

    def setUp(self):
        # Accounts start with a document of their own.
        Document.objects.all().delete()

    def document(self):
        document = Document.objects.create(owner=self.owner, title="Notes")
        DocumentContent.objects.create(document=document, state=b"state")
        return document

    def run_check(self, exports):
        class Exporter:
            def __enter__(self):
                return self

            def __exit__(self, *exc_info):
                pass

            def export(self, document_id, state):
                return exports[document_id]

        stdout = StringIO()
        with patch.object(check_editor_documents, "NodeExporter", Exporter):
            try:
                call_command("check_editor_documents", stdout=stdout)
            finally:
                self.counts = json.loads(stdout.getvalue())

    def test_documents_that_export_whole_pass(self):
        whole = self.document()
        Document.objects.create(owner=self.owner, title="Empty")

        self.run_check({whole.id: exported(tree_of("- [x] a\n"))})

        self.assertEqual(self.counts["documents"], 2)
        self.assertEqual(self.counts["without content"], 1)
        self.assertEqual(self.counts["failed"], [])

    def test_a_document_that_doesnt_export_whole_fails_by_its_id(self):
        whole, linked = self.document(), self.document()

        with self.assertRaises(CommandError):
            self.run_check(
                {
                    whole.id: exported(tree_of("- a\n")),
                    linked.id: exported(tree_of("- b\n"), unhandled={"note links": 1}),
                }
            )

        self.assertEqual(self.counts["failed"], [linked.id])
        self.assertEqual(self.counts["unhandled"], {"note links": 1})

    def test_a_tree_that_doesnt_read_back_fails(self):
        document = self.document()
        unreadable = tree_of("- a\n")
        unreadable["children"][0]["runs"][0]["text"] = " a "

        with self.assertRaises(CommandError):
            self.run_check({document.id: exported(unreadable)})

        self.assertEqual(self.counts["failed"], [document.id])
