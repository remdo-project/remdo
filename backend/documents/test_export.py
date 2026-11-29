import json
import shutil
import tempfile
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from accounts.models import User
from django.core.management import CommandError, call_command
from django.test import TestCase

from .management.commands import export_editor_documents
from .models import Document, DocumentContent, DocumentGrant


def outline(text, **fields):
    return {
        "kind": "outline",
        "marker": {"kind": "bullet"},
        "checkbox": None,
        "name": None,
        "runs": [{"kind": "text", "text": text, "marks": []}],
        "id": None,
        "cacheId": f"c-{text}",
        "children": [],
        **fields,
    }


def exported(*notes, unhandled=None):
    return {
        "tree": {"id": None, "children": list(notes)},
        "folded": [],
        "unhandled": unhandled or {},
        "dropped": {},
    }


class ExportEditorDocumentsTests(TestCase):
    """The export of editor documents as text, with the Node exporter's results stubbed."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.reader = User.objects.create_user("reader@example.test")

    def setUp(self):
        directory = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, directory)
        self.output = Path(directory) / "export"
        # Accounts start with a document of their own.
        Document.objects.all().delete()

    def run_export(self, exports):
        class Exporter:
            def __enter__(self):
                return self

            def __exit__(self, *exc_info):
                pass

            def export(self, document_id, state):
                return exports[document_id]

        stdout = StringIO()
        with patch.object(export_editor_documents, "NodeExporter", Exporter):
            call_command("export_editor_documents", str(self.output), stdout=stdout)
        return json.loads(stdout.getvalue())

    def test_documents_export_as_text_with_a_manifest_for_their_workspaces(self):
        shared = Document.objects.create(owner=self.owner, title="Plan")
        DocumentContent.objects.create(document=shared, state=b"state")
        DocumentGrant.objects.create(document=shared, user=self.reader)
        empty = Document.objects.create(owner=self.owner, title="Empty")

        counts = self.run_export({shared.id: exported(outline("a", checkbox="checked"))})

        manifest = json.loads((self.output / "manifest.json").read_text())["documents"]
        self.assertEqual(
            [(entry["id"], entry["owner"], entry["title"], entry["grants"]) for entry in manifest],
            [
                (shared.id, self.owner.pk, "Plan", [self.reader.pk]),
                (empty.id, self.owner.pk, "Empty", []),
            ],
        )
        tree = json.loads((self.output / manifest[0]["tree"]).read_text())["tree"]
        self.assertEqual(tree["children"][0]["cacheId"], "c-a")
        self.assertTrue(manifest[0]["readsBack"])
        self.assertIsNone(manifest[1]["text"])
        self.assertEqual((self.output / manifest[0]["text"]).read_text(), "- [x] a\n")
        self.assertEqual(counts["documents"], 2)
        self.assertEqual(counts["without content"], 1)

    def test_a_document_that_doesnt_export_whole_fails_the_export(self):
        document = Document.objects.create(owner=self.owner, title="Odd")
        DocumentContent.objects.create(document=document, state=b"state")

        with self.assertRaises(CommandError):
            self.run_export({document.id: exported(outline("a"), unhandled={"note links": 1})})

    def test_a_tree_that_doesnt_read_back_fails_the_export(self):
        document = Document.objects.create(owner=self.owner, title="Odd")
        DocumentContent.objects.create(document=document, state=b"state")
        unreadable = outline("a", runs=[{"kind": "text", "text": " a ", "marks": []}])

        with self.assertRaises(CommandError):
            self.run_export({document.id: exported(unreadable)})

    def test_the_export_goes_only_where_git_cant_track_it(self):
        tracked = export_editor_documents.REPO / "docs" / "export"

        with self.assertRaises(CommandError):
            call_command("export_editor_documents", str(tracked), stdout=StringIO())

        self.assertFalse(tracked.exists())

    def test_the_export_goes_only_into_a_new_directory(self):
        with self.assertRaises(CommandError):
            call_command("export_editor_documents", str(self.output.parent), stdout=StringIO())
