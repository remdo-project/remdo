import json
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from accounts.models import User
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase

from .management.commands import check_editor_documents
from .models import Document, DocumentContent

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/editor-export/cases.json"


def outline(text, **fields):
    return {
        "kind": "outline",
        "marker": {"kind": "bullet"},
        "checkbox": None,
        "name": None,
        "runs": [{"kind": "text", "text": text, "marks": []}],
        "id": None,
        "cacheId": None,
        "children": [],
        **fields,
    }


def exported(*notes, unhandled=None):
    return {
        "tree": {"id": None, "children": list(notes)},
        "unhandled": unhandled or {},
        "dropped": {},
    }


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

        self.run_check({whole.id: exported(outline("a", checkbox="checked"))})

        self.assertEqual(self.counts["documents"], 2)
        self.assertEqual(self.counts["without content"], 1)
        self.assertEqual(self.counts["failed"], [])

    def test_a_document_that_doesnt_export_whole_fails_by_its_id(self):
        whole, linked = self.document(), self.document()

        with self.assertRaises(CommandError):
            self.run_check(
                {whole.id: exported(outline("a")), linked.id: exported(unhandled={"note links": 1})}
            )

        self.assertEqual(self.counts["failed"], [linked.id])
        self.assertEqual(self.counts["unhandled"], {"note links": 1})

    def test_a_tree_that_doesnt_read_back_fails(self):
        document = self.document()
        unreadable = outline("a", runs=[{"kind": "text", "text": " a ", "marks": []}])

        with self.assertRaises(CommandError):
            self.run_check({document.id: exported(unreadable)})

        self.assertEqual(self.counts["failed"], [document.id])
