"""The collaboration hub's loads and saves of a workspace's document (docs/architecture.md)."""

import base64
import json

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.http import require_GET, require_http_methods

from . import outline_tree, store, text_format
from .models import (
    CAN_VIEW,
    FILE_MAX_BYTES,
    LINK_KEY_HEADER,
    DocumentState,
    Workspace,
    opened_by_link,
)
from .source import README

SAVE_MESSAGE = "Edit in the editor"


@require_GET
def authorize(request, workspace_id):
    """Owners' and members' browser sessions open the room, read-only to viewers, and so does the
    notebook's link, read-only, for anyone holding it; integrations use note operations."""
    workspace = get_object_or_404(Workspace, pk=workspace_id)
    if request.headers.get("Origin") not in settings.CSRF_TRUSTED_ORIGINS:
        return HttpResponse(status=403)
    user = request.user
    if user.is_authenticated:
        accessible = Workspace.objects.accessible_to(user).filter(pk=workspace.pk)
        role = accessible.values_list("role", flat=True).first()
        if role is not None:
            return JsonResponse({"userId": str(user.pk), "canEdit": role != CAN_VIEW})
    if opened_by_link(workspace.pk, request.headers.get(LINK_KEY_HEADER, "")):
        return JsonResponse({"canEdit": False, "viaLink": True})
    return HttpResponse(status=403)


@require_http_methods(["GET", "PUT"])
def content(request, workspace_id):
    workspace = get_object_or_404(Workspace, pk=workspace_id)
    if request.method == "PUT" and request.content_type != "application/json":
        return HttpResponse(status=415)
    try:
        return _load(workspace) if request.method == "GET" else _save(request, workspace)
    except UnicodeDecodeError:
        return _refuse("UNREADABLE")


def tree_of(content):
    return text_format.to_json(text_format.read(content.decode()))


# Saves compare against the file's reading every few seconds, and a file version never changes,
# so each version's reading is parsed once: a save records the reading of what it writes.
READINGS_KEPT = 16
_readings = {}


def _reading(workspace, blob_hash):
    if (workspace.pk, blob_hash) not in _readings:
        _remember(workspace, blob_hash, tree_of(_file(workspace, blob_hash)))
    return _readings[workspace.pk, blob_hash]


def _file(workspace, blob_hash):
    return store.contents(workspace, [blob_hash])[blob_hash] if blob_hash else b""


def _remember(workspace, blob_hash, reading):
    _readings[workspace.pk, blob_hash] = reading
    while len(_readings) > READINGS_KEPT:
        del _readings[next(iter(_readings))]


def _refuse(reason):
    if settings.SENTRY_DSN:
        import sentry_sdk

        sentry_sdk.capture_message(
            "Workspace room refused",
            level="warning",
            tags={"workspace.refusal": reason},
            fingerprint=["workspace-room-refused", reason],
        )
    return JsonResponse({"code": reason}, status=422)


@transaction.atomic
def _load(workspace):
    """The room's state, with the file's tree when the state doesn't hold the current file."""
    locked = Workspace.objects.select_for_update().get(pk=workspace.pk)
    version = store.version(locked, README)
    row = DocumentState.objects.filter(workspace=locked).first()
    body = {
        "version": version,
        "state": base64.b64encode(bytes(row.state)).decode() if row else None,
    }
    if row is None or row.version != version:
        body["tree"] = outline_tree.kept(locked, _reading(locked, version), version)
    return JsonResponse(body)


def _save(request, workspace):
    """Write the room's text as an edit of its file, and its state to its row, together."""
    try:
        data = json.loads(request.read())
        state = base64.b64decode(data["state"])
        canonical = text_format.write(text_format.from_json(data["tree"]))
        base = data["version"]
        author = data.get("author")
        if not isinstance(base, str | None) or not isinstance(author, str | None):
            raise TypeError
    except KeyError, TypeError, ValueError, AttributeError:
        return _refuse("MALFORMED")
    if len(canonical.encode()) > FILE_MAX_BYTES:
        return _refuse("TOO_LARGE")
    loading = data.get("load") is True
    return _write(workspace, base, state, data["tree"], canonical, loading, author)


@transaction.atomic
def _write(workspace, base, state, tree, canonical, loading, author):
    """Save the room's `tree`, whose text is `canonical`, as an edit by the user ID `author`."""
    # A save that reads as the file leaves it alone, and opening a room writes no file even when
    # applying the file doesn't read back the same.
    known = _readings.get((workspace.pk, base))
    reads_as_base = known is not None and outline_tree.same(tree, known)
    keeps_file = loading or reads_as_base
    if not keeps_file:
        document = text_format.read(canonical)
        reading = text_format.to_json(document)
    locked = Workspace.objects.select_for_update().get(pk=workspace.pk)
    version = store.version(locked, README)
    # A save whose reply was lost is stale on its retry, and the room's merge of its own state
    # changes nothing.
    if version != base:
        current = outline_tree.kept(locked, _reading(locked, version), version)
        return JsonResponse({"version": version, "tree": current}, status=409)
    if not keeps_file and reading != _reading(locked, version):
        source = _file(locked, version).decode()
        content = text_format.edit(document, source, text_format.read(source), canonical)
        content = content[0].encode()
        if len(content) > FILE_MAX_BYTES:
            # Kept spellings can be longer than the canonical text, which fits.
            content = canonical.encode()
        audience = locked.audience()
        author_id = {str(user_id): user_id for user_id in audience}.get(author, locked.owner_id)
        store.commit(
            locked,
            get_user_model().objects.get(pk=author_id),
            SAVE_MESSAGE,
            {README: (version, content)},
            continuing=True,
        )
        _readings.pop((locked.pk, version), None)
        version = store.blob_hash(content)
        _remember(locked, version, reading)
    current = tree if reads_as_base else outline_tree.current(tree, _reading(locked, version))
    # A room's tree that doesn't read back as the file it saved, as when an edit leaves a verbatim
    # note nothing kept as written, takes the file's reading at the room's next load: applied
    # while the note is being typed in, the reading would change it under the caret.
    fields = {
        "state": state,
        "version": version if loading or current is tree else "",
        "tree": current,
    }
    if not DocumentState.objects.filter(workspace=locked).update(**fields):
        DocumentState.objects.create(workspace=locked, **fields)
    return JsonResponse({"version": version})
