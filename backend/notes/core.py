"""What every note source shares: references, refusals, and how a call runs."""

import base64

from django.db import DatabaseError, transaction

ACCOUNT_ROOT = "me"
UNAVAILABLE = "RemDo is unavailable. Try again later."
LIST_TYPES = ("bullet", "number", "check", "heading")
OPERATIONS = {
    "insert": (
        "insert",
        (),
        ("parent", "kind", "text", "markdown", "content", "contentEncoding", "position", "sibling"),
    ),
    "move": ("move", ("target", "parent"), ("position", "sibling", "through")),
    "delete": ("delete", ("target",), ("withChildren",)),
    "setText": ("set_text", ("target",), ("text", "replacements")),
    "setListType": ("set_list_type", ("target", "listType"), ()),
    "setChecked": ("set_checked", ("target", "checked"), ()),
    "setContent": ("set_content", ("target",), ("content", "contentEncoding", "replacements")),
    "ensureId": ("ensure_id", ("target",), ()),
}


class NothingWritten(Exception):
    """A database failure that left nothing written, so the caller may simply retry."""


class Refusal(Exception):
    def __init__(self, code, message, index=None, versions=None):
        super().__init__(message)
        self.code = code
        self.index = index
        self.versions = versions or {}


def parse_ref(ref):
    """Split a reference into its notebook ID, path and note ID; the account root has none.

    Raises ValueError for a string that isn't a reference.
    """
    if not isinstance(ref, str) or not ref:
        raise ValueError("a reference is a non-empty string.")
    if ref == ACCOUNT_ROOT:
        return None, "", None
    notebook, slash, path = ref.partition("/")
    if slash:
        if not notebook or not path:
            raise ValueError(f"{ref!r} isn't a reference.")
        return notebook, path, None
    notebook, underscore, note_id = ref.partition("_")
    if not notebook or (underscore and not note_id):
        raise ValueError(f"{ref!r} isn't a reference.")
    return notebook, "", note_id or None


def _a(kind):
    return f"an {kind}" if kind[0] in "aeiou" else f"a {kind}"


def with_children(node, children, depth):
    """Add a container's children to its read node, or whether it has any at the depth limit."""
    if depth > 0:
        node["children"] = [child.read(depth - 1) for child in children]
    else:
        node["hasChildren"] = bool(children)
    return node


class Call:
    """One call: its operations applied in order to the notes of one source.

    Each source kind subclasses it to find its notes and save what they changed.
    """

    def __init__(self, user, read_runs=False):
        self.user = user
        self.index = None
        self.read_runs = read_runs

    def note(self, ref, field):
        raise NotImplementedError

    def commit(self, operations, dry_run):
        """Save what the operations changed; return its description and any revision."""
        raise NotImplementedError

    def audience(self):
        """The IDs of the users whose sessions reread their notes after the call changes them."""
        raise NotImplementedError

    def run(self, operations, dry_run):
        committing = False
        try:
            with transaction.atomic():
                results = []
                for self.index, operation in enumerate(operations):
                    results.append(self.apply(operation))
                self.index = None
                changes, revision = self.commit(operations, dry_run)
                if dry_run:
                    transaction.set_rollback(True)
                committing = True
        except DatabaseError as error:
            # Only a failure while committing can leave the outcome unknown.
            if committing:
                raise
            raise NothingWritten from error
        return {
            "results": results,
            "changes": changes,
            "revision": None if dry_run else revision,
            "dryRun": dry_run,
        }

    def apply(self, operation):
        op = operation["op"]
        method, required, optional = OPERATIONS[op]
        missing = [field for field in required if field not in operation]
        if missing:
            self.refuse("INVALID_ARGUMENT", f"{op} needs {', '.join(missing)}.")
        for field in operation:
            if field not in {"op", *required, *optional}:
                self.refuse("INVALID_ARGUMENT", f"{field}: {op} doesn't take it.")
        if "contentEncoding" in operation and "content" not in operation:
            self.refuse("INVALID_ARGUMENT", "contentEncoding: only content takes it.")
        if op == "insert" and operation.get("kind") == "notebook" and "markdown" in operation:
            self.refuse(
                "INVALID_ARGUMENT",
                "markdown: a new notebook takes its document's Markdown as content.",
            )
        if op == "insert" and ("text" in operation) == ("markdown" in operation):
            given = "not both" if "text" in operation else "one of them"
            self.refuse("INVALID_ARGUMENT", f"Give text or markdown, {given}.")
        if "replacements" in operation:
            for field in ("text", "content"):
                if field in operation:
                    self.refuse("INVALID_ARGUMENT", f"Give {field} or replacements, not both.")
        field = "parent" if op == "insert" else "target"
        note = self.note(operation.get(field), field)
        if op not in note.operations:
            message = f"{field}: {_a(note.kind)} doesn't offer {op}"
            offering = [child for child in note.children() if op in child.operations]
            if len(offering) == 1:
                message += f"; its {offering[0].kind}, {offering[0].ref()}, does"
            self.refuse("INVALID_ARGUMENT", f"{message}.")
        return getattr(note, method)(operation)

    def refuse(self, code, message, versions=None):
        raise Refusal(code, message, self.index, versions)

    def parsed(self, ref, field):
        try:
            return parse_ref(ACCOUNT_ROOT if ref is None else ref)
        except ValueError as error:
            self.refuse("INVALID_ARGUMENT", f"{field}: {error}")

    def new_kind(self, parent, kind):
        new = parent.holds.get(kind)
        if new is None:
            held = " and ".join(f"{name}s" for name in parent.holds)
            self.refuse("INVALID_ARGUMENT", f"kind: {_a(parent.kind)} holds {held}.")
        return new

    def name_of(self, operation):
        """The name a new notebook, folder or file takes from its text."""
        if "markdown" in operation:
            self.refuse("INVALID_ARGUMENT", "markdown: only a document's notes take it.")
        return operation["text"]

    def unordered(self, parent, operation):
        """Refuse a position among `parent`'s children, which it lists by name."""
        for field in ("position", "sibling", "through"):
            if field in operation:
                self.refuse(
                    "INVALID_ARGUMENT", f"{field}: {_a(parent.kind)} lists its children by name."
                )

    def content(self, operation):
        if "content" not in operation:
            return b""
        value = operation["content"]
        if operation.get("contentEncoding") == "base64":
            try:
                return base64.b64decode(value, validate=True)
            except ValueError:
                self.refuse("INVALID_ARGUMENT", "content is not valid base64.")
        return self.encoded(value, "content")

    def encoded(self, text, field):
        try:
            return text.encode()
        except UnicodeEncodeError:
            self.refuse("INVALID_ARGUMENT", f"{field}: the text isn't valid Unicode.")

    def replaced(self, value, operation, field):
        if "replacements" not in operation:
            new = operation.get(field)
            if new is None:
                self.refuse("INVALID_ARGUMENT", f"Give {field} or replacements.")
            return new
        for number, replacement in enumerate(operation["replacements"]):
            count = value.count(replacement["old"]) if replacement["old"] else 0
            if count != 1:
                self.refuse(
                    "INVALID_ARGUMENT",
                    f"replacements.{number}: the old text matches {count} times, not once.",
                )
            value = value.replace(replacement["old"], replacement["new"])
        return value
