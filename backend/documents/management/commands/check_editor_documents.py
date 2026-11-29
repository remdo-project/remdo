import base64
import json
import subprocess
from collections import Counter
from contextlib import suppress
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from workspaces import outline_tree, text_format

from documents.models import Document

REPO = Path(__file__).resolve().parents[4]


class NodeExporter:
    """Node's exporter (tools/export-editor-documents.ts), one document at a time."""

    def __enter__(self):
        self.process = subprocess.Popen(
            ["node", "--import", "tsx", "tools/export-editor-documents.ts"],
            cwd=REPO,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )
        return self

    def export(self, document_id, state):
        line = {"doc": document_id, "state": base64.b64encode(state).decode()}
        try:
            self.process.stdin.write(json.dumps(line) + "\n")
            self.process.stdin.flush()
        except BrokenPipeError:
            exported = ""
        else:
            exported = self.process.stdout.readline()
        if not exported:
            raise CommandError(f"The exporter stopped at {document_id}; see its errors above.")
        exported = json.loads(exported)
        if exported["doc"] != document_id:
            raise CommandError(f"The exporter answered {exported['doc']} for {document_id}.")
        return exported

    def __exit__(self, *exc_info):
        with suppress(BrokenPipeError):
            self.process.stdin.close()
        self.process.wait()


def as_text(tree):
    """`tree` as text-format Markdown, and whether that text reads back as `tree`."""
    text = text_format.write(text_format.from_json(tree))
    return text, outline_tree.same(tree, text_format.to_json(text_format.read(text)))


class Command(BaseCommand):
    help = (
        "Check that every editor document exports whole as text-format Markdown, printing "
        "counts and the IDs of the documents that don't."
    )

    def handle(self, **options):
        unhandled, dropped, totals = Counter(), Counter(), Counter()
        failed = []
        documents = Document.objects.order_by("created_at", "id").values_list(
            "id", "documentcontent__state"
        )
        with NodeExporter() as exporter:
            for document_id, state in documents.iterator():
                totals["documents"] += 1
                if state is None:
                    totals["without content"] += 1
                    continue
                exported = exporter.export(document_id, bytes(state))
                _, reads_back = as_text(exported["tree"])
                if not reads_back:
                    totals["not reading back as their tree"] += 1
                if exported["unhandled"] or not reads_back:
                    failed.append(document_id)
                unhandled.update(exported["unhandled"])
                dropped.update(exported["dropped"])

        self.stdout.write(
            json.dumps(
                {**totals, "unhandled": unhandled, "dropped": dropped, "failed": failed}, indent=1
            )
        )
        if failed:
            raise CommandError("Some documents don't export whole; see the counts above.")
