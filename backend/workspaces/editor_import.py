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
        raise ImportFailed(f"The exporter failed: {result.stderr.strip()}")
    trees = {}
    for line in result.stdout.splitlines():
        item = json.loads(line)
        if "error" in item:
            raise ImportFailed(f"Editor document {item['id']}: {item['error']}")
        trees[item["id"]] = item["tree"]
    if trees.keys() != states.keys():
        raise ImportFailed("The exporter didn't return every document.")
    return trees


@transaction.atomic
def import_documents(export=exported):
    """Make a workspace of each editor document, or raise ImportFailed, writing nothing."""
    documents = list(Document.objects.select_related("owner", "documentcontent"))
    if not documents:
        return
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
    grants = {}
    for grant in DocumentGrant.objects.all():
        grants.setdefault(grant.document_id, []).append(grant.user_id)
    for document in documents:
        workspace = Workspace.objects.create(
            id=document.pk,
            name=document.title if document.title.strip() else UNTITLED,
            owner=document.owner,
        )
        Workspace.objects.filter(pk=workspace.pk).update(created_at=document.created_at)
        WorkspaceMember.objects.bulk_create(
            WorkspaceMember(workspace=workspace, user_id=user_id)
            for user_id in grants.get(document.pk, [])
        )
        content = contents.get(document.pk)
        if content:
            store.commit(workspace, document.owner, IMPORT_MESSAGE, {store.README: (None, content)})


def _text(pk, tree):
    """The text of an exported tree, which must read back as the tree; none for an empty one."""
    if not tree["children"] and tree["id"] is None:
        return None
    text = text_format.write(text_format.from_json(tree))
    if not outline_tree.same(tree, text_format.to_json(text_format.read(text))):
        raise ImportFailed(f"Editor document {pk}: its text doesn't read back.")
    return text.encode()
