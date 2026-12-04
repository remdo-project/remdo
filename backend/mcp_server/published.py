"""ChatGPT's published document tools, acting on workspaces: a document is a workspace's README."""

import re

from django.db import transaction
from documents.errors import UNAVAILABLE, OperationError
from notes import service as notes
from workspaces import text_format
from workspaces.models import Workspace
from workspaces.source import README, Document, open_call

from .errors import DOCUMENT_NOT_FOUND

NO_CHILD_LIST = "Only a note with children has a child list."
TOO_DEEP = "notes: RemDo can't hold notes nested this deeply."
LONE_SURROGATE = re.compile("[\ud800-\udfff]")
LIST_MARKERS = {
    "bullet": (("bullet",), None),
    "number": (("number", None), None),
    "check": (("bullet",), "open"),
}


def note_missing(note_id):
    return f'Note "{note_id}" is not available. Read the document for its current notes.'


def opened(user, document_id, note_id=None):
    """The document a documentId names, or the note a noteAddress names."""
    try:
        call = open_call(user, document_id)
    except notes.Refusal as error:
        raise OperationError("NOT_FOUND", DOCUMENT_NOT_FOUND) from error
    if not note_id:
        return call.note_at(README)
    try:
        return call.note(f"{document_id}_{note_id}")
    except notes.Refusal as error:
        raise OperationError("NOT_FOUND", note_missing(note_id)) from error


def changed(user, operations):
    try:
        return notes.call(user, operations)
    except notes.Refusal as error:
        # A workspace deleted since it was opened.
        message = DOCUMENT_NOT_FOUND if error.code == "NOT_FOUND" else str(error)
        raise OperationError(error.code, message) from error
    except notes.NothingWritten as error:
        raise OperationError("UNAVAILABLE", UNAVAILABLE) from error


def list_documents(user):
    workspaces = Workspace.objects.accessible_to(user).order_by("created_at", "id")
    return [{"id": id, "title": name} for id, name in workspaces.values_list("id", "name")]


def create_document(user, title):
    [created] = changed(user, [{"op": "insert", "kind": "workspace", "text": title}])["results"]
    return {"id": created["ref"], "title": title}


def rename_document(user, document_id, title):
    workspace = Workspace.objects.accessible_to(user).filter(pk=document_id).first()
    if workspace is None:
        raise OperationError("NOT_FOUND", DOCUMENT_NOT_FOUND)
    if workspace.name != title:
        changed(user, [{"op": "setText", "target": document_id, "text": title}])
    return {"id": document_id, "title": title}


def outline_notes(note):
    return [child for child in note.children() if child.kind != "body"]


def plain(runs):
    return "".join(
        plain(run.runs) if run.runs else " " if run.kind == "break" else run.text for run in runs
    )


def read_document(user, document_id, note_id, depth, note_url):
    """The document, or one note and its descendants, as a nested Markdown list linking each
    note with an ID; a note on the last of `depth` levels says how many children it hides."""
    note = opened(user, document_id, note_id)
    lines = []

    def render(notes, level, indent):
        for note in notes:
            if note.kind == "body":
                lines.extend(
                    f"{indent}>{f' {line}' if line else ''}" for line in note.text.split("\n")
                )
                continue
            parsed = note.note
            marker = "1." if parsed.marker[0] == "number" else "-"
            checkbox = {"checked": " [x]", "open": " [ ]"}.get(parsed.checkbox, "")
            label = plain(parsed.runs)
            if parsed.name is not None:
                label = f"{parsed.name}:: {label}"
            label = label.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
            own_id = note.document.own_id(parsed)
            if own_id is not None:
                label = f"[{label}]({note_url(own_id)})"
            children = note.children()
            hidden = len(outline_notes(note)) if level >= depth else 0
            suffix = (
                f" *({hidden} {'child' if hidden == 1 else 'children'} not shown)*"
                if hidden
                else ""
            )
            lines.append(f"{indent}{marker}{checkbox} {label}{suffix}")
            child_indent = indent + " " * (len(marker) + 1)
            if level < depth:
                render(children, level + 1, child_indent)
            else:
                render([child for child in children if child.kind == "body"], level, child_indent)

    render(note.children() if isinstance(note, Document) else [note], 1, "")
    return "\n".join(lines)


def list_type(notes):
    first = next((note.note for note in notes if note.note.marker[0] != "heading"), None)
    if first is None:
        return "bullet"
    if first.checkbox is not None:
        return "check"
    return "number" if first.marker[0] == "number" else "bullet"


def line_text(text):
    # A Markdown line holds no surrounding whitespace, and collaboration replaced lone surrogates.
    return LONE_SURROGATE.sub("�", " ".join(text.splitlines())).strip()


def fragment(notes, kind):
    """The text format notes for the tool's new notes in a list of `kind`."""
    written = []
    for note in notes:
        marker, checkbox = LIST_MARKERS[kind]
        written.append(
            text_format.Note(
                "outline",
                marker=marker,
                checkbox="checked" if note.get("checked") else checkbox,
                runs=[text_format.Run("text", line_text(note["text"]))],
                children=fragment(note.get("children", []), note.get("childListType", kind)),
            )
        )
    return written


def texts(notes, level=0):
    """Each note's level and plain text, in document order."""
    for note in notes:
        yield level, plain(note.runs)
        yield from texts(note.children, level + 1)


def append_children(user, document_id, note_id, new_notes):
    """Append the notes, giving each top-level one an ID, and return those IDs."""
    with transaction.atomic():
        parent = opened(user, document_id, note_id)
        parent_ref = f"{document_id}_{note_id}" if note_id else f"{document_id}/{README}"
        written = fragment(new_notes, list_type(outline_notes(parent)))
        text = text_format.write(text_format.Document(children=written))
        reading = text_format.read(text).children
        if list(texts(reading)) != list(texts(written)):
            raise OperationError("INVALID_ARGUMENT", TOO_DEEP)
        [inserted] = changed(user, [{"op": "insert", "parent": parent_ref, "text": text}])[
            "results"
        ]
        refs, at = [], 0
        for note in reading:
            refs.append(inserted["refs"][at])
            at += len(list(texts([note])))
        identified = changed(user, [{"op": "ensureId", "target": ref} for ref in refs])
        return [result["id"] for result in identified["results"]]


def set_child_list_type(user, document_id, note_id, kind):
    note = opened(user, document_id, note_id)
    children = outline_notes(note)
    if not children:
        raise OperationError("INVALID_ARGUMENT", NO_CHILD_LIST)
    marker, checkbox = LIST_MARKERS[kind]
    operations = []
    for child in children:
        parsed = child.note
        if parsed.marker[0] == "heading":
            continue
        wanted = (marker[0], parsed.checkbox or checkbox if kind == "check" else None)
        if (parsed.marker[0], parsed.checkbox) == wanted:
            continue
        line = text_format.Note(
            "outline", marker=marker, checkbox=wanted[1], name=parsed.name, runs=parsed.runs
        )
        text = text_format.write(text_format.Document(children=[line])).removesuffix("\n")
        operations.append({"op": "setText", "target": child.ref(), "text": text})
    if operations:
        changed(user, operations)
