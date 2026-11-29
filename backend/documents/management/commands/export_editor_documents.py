import base64
import json
import subprocess
from collections import Counter, defaultdict
from contextlib import suppress
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from workspaces import outline_tree, text_format

from documents.models import Document, DocumentGrant

REPO = Path(__file__).resolve().parents[4]


class NodeExporter:
    """Node's exporter (tools/export-editor-documents.ts), one document at a time, which runs only
    from a checkout of the repository."""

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


def _trackable(path):
    """Whether a Git repository could track `path`, which then isn't somewhere users' notes go."""
    existing = next(parent for parent in (path, *path.parents) if parent.exists())
    if not any((parent / ".git").exists() for parent in (existing, *existing.parents)):
        return False
    checked = subprocess.run(
        ["git", "-C", str(existing), "check-ignore", "-q", str(path)],
        capture_output=True,
        check=False,
    )
    # Only 0 says the repository ignores the path; git refusing the repository also exits non-zero.
    return checked.returncode != 0


class Command(BaseCommand):
    help = (
        "Export every editor document as text-format Markdown, with its tree and a manifest for "
        "importing it as a workspace, and print counts only. Fails when a document doesn't "
        "export whole."
    )

    def add_arguments(self, parser):
        parser.add_argument("output", type=Path, help="A new directory Git can't track.")

    def handle(self, output, **options):
        output = output.resolve()
        if output.exists():
            raise CommandError(f"{output} already exists.")
        if _trackable(output):
            raise CommandError(
                f"{output} is somewhere Git could track; export users' notes elsewhere."
            )
        grants = defaultdict(list)
        for document_id, user_id in DocumentGrant.objects.order_by("user_id").values_list(
            "document_id", "user_id"
        ):
            grants[document_id].append(user_id)
        documents = Document.objects.order_by("created_at", "id").values(
            "id", "owner_id", "title", "created_at", "documentcontent__state"
        )

        output.mkdir(parents=True)
        manifest = []
        unhandled, dropped, totals = Counter(), Counter(), Counter()
        with NodeExporter() as exporter:
            for document in documents.iterator():
                entry = {
                    "id": document["id"],
                    "owner": document["owner_id"],
                    "title": document["title"],
                    "created": document["created_at"].isoformat(),
                    "grants": grants[document["id"]],
                    "text": None,
                }
                manifest.append(entry)
                state = document["documentcontent__state"]
                if state is None:
                    totals["without content"] += 1
                    continue
                exported = exporter.export(document["id"], bytes(state))
                tree = exported["tree"]
                text = text_format.write(text_format.from_json(tree))
                reads_back = outline_tree.same(tree, text_format.to_json(text_format.read(text)))
                if not reads_back:
                    totals["not reading back as their tree"] += 1
                entry.update(
                    text=f"{document['id']}.md",
                    tree=f"{document['id']}.json",
                    readsBack=reads_back,
                    unhandled=exported["unhandled"],
                    dropped=exported["dropped"],
                )
                (output / entry["text"]).write_text(text, encoding="utf-8")
                (output / entry["tree"]).write_text(
                    json.dumps({"tree": tree, "folded": exported["folded"]}), encoding="utf-8"
                )
                unhandled.update(exported["unhandled"])
                dropped.update(exported["dropped"])
        (output / "manifest.json").write_text(json.dumps({"documents": manifest}), encoding="utf-8")

        totals["documents"] = len(manifest)
        self.stdout.write(
            json.dumps({**totals, "unhandled": unhandled, "dropped": dropped}, indent=1)
        )
        if unhandled or totals["not reading back as their tree"]:
            raise CommandError("Some documents don't export whole; see the counts above.")
