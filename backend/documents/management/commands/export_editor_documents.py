import base64
import json
import subprocess
from collections import Counter
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from workspaces import outline_tree, text_format

from documents.models import Document, DocumentContent, DocumentGrant

REPO = Path(__file__).resolve().parents[4]
EXPORTER = ["node", "--import", "tsx", "tools/export-editor-documents.ts"]


def export(states):
    """Each editor document's export, by document ID, from its Yjs state, by Node's exporter."""
    lines = "".join(
        json.dumps({"doc": doc, "state": base64.b64encode(state).decode()}) + "\n"
        for doc, state in states.items()
    )
    try:
        finished = subprocess.run(
            EXPORTER, cwd=REPO, input=lines, capture_output=True, text=True, check=True
        )
    except subprocess.CalledProcessError as error:
        raise CommandError(f"The exporter failed: {error.stderr}") from error
    exports = (json.loads(line) for line in finished.stdout.splitlines() if line)
    return {exported.pop("doc"): exported for exported in exports}


def _trackable(path):
    """Whether Git could track `path`, which then isn't somewhere users' notes may go."""
    if not path.is_relative_to(REPO):
        return False
    ignored = subprocess.run(["git", "check-ignore", "-q", str(path)], cwd=REPO, check=False)
    return ignored.returncode != 0


class Command(BaseCommand):
    help = (
        "Export every editor document as text-format Markdown, with a manifest for importing it "
        "as a workspace, and print counts only. Fails when a document doesn't export whole."
    )

    def add_arguments(self, parser):
        parser.add_argument("output", type=Path, help="A new directory Git can't track.")

    def handle(self, output, **options):
        output = output.resolve()
        if _trackable(output):
            raise CommandError(
                f"{output} is somewhere Git could track; export users' notes elsewhere."
            )
        if output.exists():
            raise CommandError(f"{output} already exists.")
        documents = Document.objects.order_by("created_at", "id").values(
            "id", "owner_id", "title", "created_at"
        )
        grants = {}
        for document_id, user_id in DocumentGrant.objects.values_list("document_id", "user_id"):
            grants.setdefault(document_id, []).append(user_id)
        states = {
            document_id: bytes(state)
            for document_id, state in DocumentContent.objects.values_list("document_id", "state")
        }
        exports = export(states)

        output.mkdir(parents=True)
        manifest = []
        unhandled, dropped, totals = Counter(), Counter(), Counter(documents=0)
        for document in documents:
            totals["documents"] += 1
            entry = {
                "id": document["id"],
                "owner": document["owner_id"],
                "title": document["title"],
                "created": document["created_at"].isoformat(),
                "grants": sorted(grants.get(document["id"], [])),
                "file": None,
            }
            exported = exports.get(document["id"])
            if exported is None:
                totals["without content"] += 1
            else:
                tree = exported["tree"]
                text = text_format.write(text_format.from_json(tree))
                reads_back = outline_tree.same(tree, text_format.to_json(text_format.read(text)))
                if not reads_back:
                    totals["not reading back as their tree"] += 1
                entry["file"] = f"{document['id']}.md"
                (output / entry["file"]).write_text(text, encoding="utf-8")
                entry.update(exported, readsBack=reads_back)
                unhandled.update(exported["unhandled"])
                dropped.update(exported["dropped"])
            manifest.append(entry)
        (output / "manifest.json").write_text(json.dumps({"documents": manifest}), encoding="utf-8")

        self.stdout.write(
            json.dumps({**totals, "unhandled": unhandled, "dropped": dropped}, indent=1)
        )
        if unhandled or totals["not reading back as their tree"]:
            raise CommandError("Some documents don't export whole; see the counts above.")
