"""Editor documents as workspaces, for the migration to the text format (docs/todo.md, under Text
format migration)."""

import base64
import json
import subprocess
from pathlib import Path

from django.db import transaction
from documents.models import Document, DocumentGrant

from . import outline_tree, store, text_format
from .models import WORKSPACE_NAME_MAX_LENGTH, Workspace, WorkspaceMember

# The repository, or the image's /app, which holds the exporter's bundle.
ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "editor-export.mjs"
UNTITLED = "Untitled"
IMPORT_MESSAGE = "Import from the editor"


class ImportFailed(Exception):
    pass


def exported(states):
    """The tree of each editor document's state, by document ID, from the exporter."""
    if BUNDLE.exists():
        command = ["node", str(BUNDLE)]
    else:
        command = ["node", "--import", "tsx", "src/headless/editor-export-main.ts"]
    lines = "".join(
        json.dumps({"id": id_, "state": base64.b64encode(state).decode()}) + "\n"
        for id_, state in states.items()
    )
    result = subprocess.run(
        command, input=lines, capture_output=True, text=True, cwd=ROOT, check=False
    )
    if result.returncode:
        raise ImportFailed(
            result.stderr.strip() or f"The exporter exited with {result.returncode}."
        )
    # Not splitlines(): JSON leaves U+2028, U+2029 and U+0085 in note text unescaped.
    output = result.stdout.removesuffix("\n").split("\n")
    return {item["id"]: item["tree"] for item in map(json.loads, output)}


@transaction.atomic
def import_documents(export=exported, member_model=WorkspaceMember):
    """Make a workspace of each editor document, or raise ImportFailed, writing nothing."""
    documents = list(
        Document.objects.select_related("owner", "documentcontent").only(
            # Migration 0010 runs this before later user columns exist.
            "title",
            "created_at",
            "owner__first_name",
            "owner__last_name",
            "documentcontent__state",
        )
    )
    states = {
        document.pk: bytes(document.documentcontent.state)
        for document in documents
        if hasattr(document, "documentcontent")
    }
    for document in documents:
        if len(document.title) > WORKSPACE_NAME_MAX_LENGTH:
            raise ImportFailed(f"Editor document {document.pk}: its title is too long.")
    trees = export(states) if states else {}
    contents = {pk: _text(pk, tree) for pk, tree in trees.items()}
    for document in documents:
        workspace = Workspace.objects.create(
            id=document.pk,
            name=document.title if document.title.strip() else UNTITLED,
            owner=document.owner,
        )
        Workspace.objects.filter(pk=workspace.pk).update(created_at=document.created_at)
        content = contents.get(document.pk)
        if content:
            store.commit(workspace, document.owner, IMPORT_MESSAGE, {store.README: (None, content)})
            # A note keeps its editor note ID as its cache ID, so its URL and the references
            # tools returned keep reaching it.
            outline_tree.keep(workspace, outline_tree.match(trees[document.pk]))
    member_model.objects.bulk_create(
        member_model(workspace_id=grant.document_id, user_id=grant.user_id)
        for grant in DocumentGrant.objects.all()
    )


def _text(pk, tree):
    """The text of an exported tree, which must read back as the tree."""
    text = text_format.write(text_format.from_json(tree))
    if not outline_tree.same(tree, text_format.to_json(text_format.read(text))):
        raise ImportFailed(f"Editor document {pk}: its text doesn't read back.")
    return text.encode()
