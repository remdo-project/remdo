"""The workspace source: its document, folders and plain files as notes, one class per kind.

A workspace holds one document, README.md, until multi-file workspaces return. A document's
outline notes and bodies are read in the text format, with the cache IDs of its current tree
(docs/architecture.md, under Notebook document state), and an operation on them changes that
tree, written as an edit of the file.
"""

import base64
import difflib
import re

from documents.notices import relay
from notes.core import Call, Refusal, with_children

from . import models, outline_tree, store, text_format
from .models import WORKSPACE_NAME_MAX_LENGTH

DOCUMENT_SUFFIX = ".md"
README = store.README
MISSING_WORKSPACE = "The notebook is not available. Read the account root for them."
PATH_CACHE_REF = re.compile(rf"(.+{re.escape(DOCUMENT_SUFFIX)})/({text_format.NOTE_ID.pattern})")


def decode(content):
    try:
        return {"content": content.decode(), "contentEncoding": "utf8"}
    except UnicodeDecodeError:
        return {"content": base64.b64encode(content).decode(), "contentEncoding": "base64"}


def parsed_document(content):
    """The text format's reading of a document's content; content that isn't UTF-8 reads empty."""
    try:
        return text_format.read(content.decode())
    except UnicodeDecodeError:
        return text_format.Document()


def _pairs(notes, nodes):
    """Each read note with its node in the document's current tree, which reads alike."""
    for note, node in zip(notes, nodes, strict=True):
        yield note, node
        yield from _pairs(note.children, node.get("children", []))


def _identified(parsed):
    """The notes of a parsed document that carry an ID; the document itself is first."""
    if parsed.id is not None:
        yield parsed

    def walk(notes):
        for note in notes:
            if note.id is not None:
                yield note
            yield from walk(note.children)

    yield from walk(parsed.children)


def ids_in(content):
    return [note.id for note in _identified(parsed_document(content))]


def _path(notes, cache_id):
    """The indexes leading to the note holding `cache_id` among `notes` and their children."""
    for index, note in enumerate(notes):
        if note["cacheId"] == cache_id:
            return [index]
        below = _path(note.get("children", []), cache_id)
        if below is not None:
            return [index, *below]
    return None


def _copied(tree, path):
    """A copy of `tree` sharing all but the notes along `path`, and the last of them."""
    copied = holder = dict(tree)
    for index in path:
        holder["children"] = list(holder["children"])
        holder["children"][index] = holder = dict(holder["children"][index])
    return copied, holder


def _note_at(tree, path):
    note = tree
    for index in path:
        note = note["children"][index]
    return note


def _outline_text(call, node, text, would_check):
    """Outline note `node`'s name and runs for `text`, refused with `would_check` when its
    strikethrough would check the note."""
    read = text_format.read_text(text)
    # Strikethrough over all of an unboxed note's text is its checked state, not text.
    if node["checkbox"] is None:
        checked = text_format.is_checked(node)
        if checked:
            read["runs"] = text_format.with_strike(read["runs"], True)
        if text_format.is_struck(read["runs"]) != checked:
            call.refuse(
                "INVALID_ARGUMENT",
                "text: with no text to strike through, it would uncheck the note; use Set checked."
                if checked
                else would_check,
            )
    return read


def _edited(tree, cache_id=None):
    """A copy of `tree` to change, sharing all but the path to its note holding `cache_id`, and
    that note's own copy; the document's when no cache ID is given."""
    return _copied(tree, _path(tree["children"], cache_id) if cache_id is not None else [])


def _detached(tree, cache_id, through=None):
    """A copy of `tree` without its note holding `cache_id` and the siblings after it through the
    one holding `through`, those notes, none when no later sibling holds `through`, and the cache
    ID of the note they leave, None for the document; a numbered list they started keeps its
    start, the last one given among the numbered notes they end with."""
    *above, at = _path(tree["children"], cache_id)
    copied, parent = _copied(tree, above)
    rest = parent["children"] = list(parent["children"])
    last = cache_id if through is None else through
    end = next((index + 1 for index, child in enumerate(rest) if child["cacheId"] == last), 0)
    nodes = rest[at:end]
    del rest[at:end]
    run = len(nodes)
    while run and _numbered(nodes[run - 1]):
        run -= 1
    start = next((_start(node) for node in reversed(nodes[run:]) if _start(node) is not None), None)
    if start is not None and at < len(rest) and _numbered(rest[at]) and _start(rest[at]) is None:
        rest[at] = _starting(rest[at], start)
    _unrestart(rest)
    return copied, nodes, parent["cacheId"] if above else None


def _marker_views(parsed):
    """Each outline note's marker view, by id(): a number without a start follows the sibling
    before it."""
    views = {}

    def walk(notes):
        previous = None
        for note in notes:
            if note.kind != "outline":
                previous = None
                continue
            kind, *value = note.marker
            number = None
            if kind == "number":
                number = value[0] if value[0] is not None else (previous or 0) + 1
            previous = number
            views[id(note)] = {
                "kind": kind,
                "number": number,
                "headingLevel": value[0] if kind == "heading" else None,
                "checkbox": note.checkbox is not None,
            }
            walk(note.children)

    walk(parsed.children)
    return views


def _numbered(note):
    return note["kind"] == "outline" and note["marker"]["kind"] == "number"


def _start(note):
    return note["marker"]["start"] if _numbered(note) else None


def _starting(note, start):
    return {**note, "marker": {**note["marker"], "start": start}}


def _landed(children, first, end):
    """`children` with the notes landed at [first, end) numbered as part of a numbered list they
    join, without a start of their own (docs/specs/outliner/list-types.md, under Placement)."""
    joined = first and _numbered(children[first - 1]) and _numbered(children[first])
    if joined:
        children[first] = _starting(children[first], None)
    run = end
    while run > first and _numbered(children[run - 1]):
        run -= 1
    if (
        run < end < len(children)
        and _start(children[end]) is not None
        and not (joined and run == first)
    ):
        children[run] = _starting(children[run], _start(children[end]))
        children[end] = _starting(children[end], None)
    _unrestart(children)
    return children


def _unrestart(children):
    """Drops each start of 1 heading a list among `children`, which the file reads as no start."""
    for at in range(len(children)):
        if _start(children[at]) == 1 and not (at and _numbered(children[at - 1])):
            children[at] = _starting(children[at], None)


def _is_heading(note):
    return note["kind"] == "outline" and note["marker"]["kind"] == "heading"


def _child_level(parent):
    """The level a heading takes under `parent`, a tree's document or note; None under a list
    item, which holds no heading."""
    if "kind" not in parent:
        return 1
    return parent["marker"]["level"] + 1 if _is_heading(parent) else None


def _leveled(note, level):
    """A heading at `level`, with the headings under it at the levels their places give."""
    note = {**note, "marker": {"kind": "heading", "level": level}}
    note["children"] = [
        _leveled(child, level + 1) if _is_heading(child) else child for child in note["children"]
    ]
    return note


def _restyled(note, marker, boxed):
    """An outline note with `marker`, a checkbox when `boxed`, and its checked state kept."""
    checked = text_format.is_checked(note)
    runs = note["runs"]
    if boxed:
        if checked and note["checkbox"] is None:
            runs = text_format.with_strike(runs, False)
    elif text_format.is_struck(runs) != checked:
        runs = text_format.with_strike(runs, checked)
    checkbox = ("checked" if checked else "open") if boxed else None
    return {**note, "marker": marker, "checkbox": checkbox, "runs": runs}


def _listed(note, list_type, level):
    """An outline note as a child of a list of `list_type` (docs/specs/outliner/list-types.md,
    under Type conversion)."""
    if list_type == "heading":
        return _leveled(_restyled(note, {"kind": "heading"}, False), level or 1)
    if list_type == "number":
        marker = note["marker"] if _numbered(note) else {"kind": "number", "start": None}
        return _restyled(note, marker, False)
    return _restyled(note, {"kind": "bullet"}, list_type == "check")


def _adopted(children, first, end, level):
    """`children` with the outline notes landing at [first, end) taking the marker and checkbox
    of the sibling before them, otherwise after them, and landing headings the level their place
    gives (docs/specs/outliner/list-types.md, under Placement)."""
    siblings = [*reversed(children[:first]), *children[end:]]
    source = next((child for child in siblings if child["kind"] == "outline"), None)
    for at in range(first, end):
        note = children[at]
        if note["kind"] != "outline":
            continue
        if source is None:
            if _is_heading(note):
                children[at] = _leveled(note, level or note["marker"]["level"])
        elif _is_heading(source):
            children[at] = _listed(note, "heading", level)
        else:
            marker = {"kind": "number", "start": None} if _numbered(source) else {"kind": "bullet"}
            children[at] = _restyled(note, marker, source["checkbox"] is not None)
    return children


def _drops_check(before, after):
    """Whether a checked tree note reads unchecked after a change that left it neither a checkbox
    nor text to strike through."""
    return (
        before["kind"] == "outline"
        and text_format.is_checked(before)
        and not text_format.is_checked(after)
    )


def _checked_as(note, checked):
    """A tree note and its descendants checked or unchecked, as far as the text format holds it."""
    if note["kind"] != "outline":
        return note
    note = {**note, "children": [_checked_as(child, checked) for child in note["children"]]}
    if note["checkbox"] is not None:
        note["checkbox"] = "checked" if checked else "open"
    elif text_format.is_struck(note["runs"]) != checked:
        note["runs"] = text_format.with_strike(note["runs"], checked)
    return note


class _Outline:
    """A document version's current tree, and its read notes paired with the tree's notes."""

    def __init__(self, version, tree):
        self.version = version
        self.tree = tree
        self.nodes = None
        self.notes = None
        self.markers = None

    def pair(self, parsed):
        if self.nodes is None:
            pairs = list(_pairs(parsed.children, self.tree["children"]))
            self.nodes = {id(note): node for note, node in pairs}
            self.notes = {node["cacheId"]: note for note, node in pairs}
            self.markers = _marker_views(parsed)
        return self


def _name(path):
    return path.rsplit("/", 1)[-1]


def _join(folder, name):
    return f"{folder}/{name}" if folder else name


def _parent(path):
    return path.rsplit("/", 1)[0] if "/" in path else ""


class Tree:
    """A workspace's files as a call changes them, before anything is committed."""

    def __init__(self, workspace):
        self.workspace = workspace
        self.initial = store.list_paths(workspace).files
        self.files = dict(self.initial)
        self.namespace = store.Namespace(self.initial)
        self.contents = {}
        self.readings = {}

    def kind(self, path):
        if path == "":
            return "notebook"
        if path in self.files:
            return "document" if path.endswith(DOCUMENT_SUFFIX) else "file"
        return "folder" if self.namespace.is_folder(path) else None

    def initial_version(self, folder):
        return store.listing_version(
            {path: hash_ for path, hash_ in self.initial.items() if store.under(path, folder)}
        )

    def load(self, paths):
        self.load_blobs(self.files[path] for path in paths)

    def load_blobs(self, hashes):
        missing = set(hashes) - self.contents.keys()
        if missing:
            self.contents.update(store.contents(self.workspace, missing))
        # A live document's save drops the content it replaces, so a version listed before
        # it can be gone by the time its content is read.
        if missing - self.contents.keys():
            raise Refusal(
                "FAILED_PRECONDITION", "A file changed while it was being read; read it again."
            )

    def content(self, path):
        return self.blob(self.files[path])

    def blob(self, hash_):
        self.load_blobs([hash_])
        return self.contents[hash_]

    def reading(self, path):
        """The text format's reading of a document; missing ones read empty."""
        hash_ = self.files.get(path)
        if hash_ is None:
            return text_format.Document()
        if hash_ not in self.readings:
            self.readings[hash_] = parsed_document(self.blob(hash_))
        return self.readings[hash_]

    def put(self, path, content, reading=None):
        hash_ = store.blob_hash(content)
        self.contents[hash_] = content
        if reading is not None:
            # Notes found earlier in the call stay keyed by the reading they came from.
            self.readings.setdefault(hash_, reading)
        if path not in self.files:
            self.namespace.add(path)
        self.files[path] = hash_

    def add(self, path, hash_):
        self.namespace.add(path)
        self.files[path] = hash_

    def remove(self, path):
        self.namespace.remove(path)
        return self.files.pop(path)

    def occupants(self, path):
        """The stored versions of what occupies `path`, ignoring case, by path."""
        return store.occupants(self.namespace, self.initial, path)

    def changes(self):
        """Each changed path's stored version and new content, None when deleted."""
        changed = [
            path
            for path in sorted(self.initial.keys() | self.files.keys())
            if self.initial.get(path) != self.files.get(path)
        ]
        self.load(path for path in changed if path in self.files)
        return {
            path: (self.initial.get(path), self.content(path) if path in self.files else None)
            for path in changed
        }


class Expectations:
    """The versions a call's caller read, and which of them the call relies on."""

    def __init__(self, tree, versions, ref):
        """`versions` maps each path the caller read to its version; `ref` names a path."""
        self.tree = tree
        self.ref = ref
        # A null version records a file read as missing, such as a README not yet saved.
        self.files = {path: v for path, v in versions.items() if path in tree.initial or v is None}
        self.folders = {path: v for path, v in versions.items() if path not in self.files}
        self.first_use = {}
        self.folder_first_use = {}
        self.first_write = {}

    def check(self, note, index):
        """Check the caller read what an operation on `note` changes, as it is now."""
        # A folder's listing version, not its files' versions, catches a file added under it.
        if note.listing and any(store.under(file, note.path) for file in self.tree.initial):
            self._check_listing(note.path, True, index)
        for file in note.files():
            if file in self.first_use:
                continue
            if file in self.files:
                current = self.tree.initial.get(file)
                if self.files[file] != current:
                    raise Refusal(
                        "FAILED_PRECONDITION",
                        f"{file!r} changed since it was read.",
                        index,
                        {self.ref(file): current},
                    )
                self.first_use.setdefault(file, index)
                continue
            self._check_listing(file, False, index)

    def _check_listing(self, path, listing, index):
        folder = max(
            (
                folder
                for folder in self.folders
                if store.under(path, folder) or (listing and folder == path)
            ),
            key=len,
            default=None,
        )
        if folder is None:
            raise Refusal(
                "INVALID_ARGUMENT",
                f"State the version of {path!r}, or of a folder holding it, as read.",
                index,
            )
        current = self.tree.initial_version(folder)
        if self.folders[folder] != current:
            raise Refusal(
                "FAILED_PRECONDITION",
                f"The files under {folder!r} changed since they were read.",
                index,
                {self.ref(folder): current},
            )
        self.folder_first_use.setdefault(folder, index)
        for initial in self.tree.initial:
            if store.under(initial, folder):
                self.first_use.setdefault(initial, index)

    def wrote(self, path, index):
        """Record a file an operation writes, which it may have changed without a version."""
        self.first_write.setdefault(path, index)

    def used_folders(self):
        """The listing version of each folder the call relied on, for the store to recheck."""
        return {folder: self.tree.initial_version(folder) for folder in self.folder_first_use}

    def produced(self, path, index):
        """Record a path the call creates, which later operations may change freely."""
        self.first_use.setdefault(path, index)

    def absent_folder(self, folder, index):
        """Require `folder` to hold nothing when the call commits, as when the call read it."""
        self.folder_first_use.setdefault(folder, index)

    def stale(self, error):
        """The refusal for a file or folder the store found stale at commit."""
        first_use = self.folder_first_use if error.folder else self.first_use
        return Refusal(
            "FAILED_PRECONDITION",
            str(error),
            first_use.get(error.path, self.first_write.get(error.path)),
            {self.ref(error.path): error.current},
        )


class Note:
    """A note of a workspace: its reference, kind, text, children and operations."""

    kind = None
    operations = ("read",)
    listing = False
    registry = {}

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        if cls.__dict__.get("kind"):
            Note.registry.setdefault(cls.kind, cls)

    def __init__(self, call, path):
        self.call = call
        self.tree = call.tree
        self.path = path

    @property
    def text(self):
        return _name(self.path)

    def ref(self):
        return self.call.ref(self.path)

    def read_ref(self, depth, content):
        return self.ref()

    def read(self, depth, content=False):
        return {
            "ref": self.read_ref(depth, content),
            "kind": self.kind,
            "text": self.text,
            "operations": list(self.call.offered(self)),
            "version": self.version(),
        }


class Container(Note):
    """A workspace or folder: it holds the files under its path, listed by name."""

    held = ("document", "file")

    @property
    def holds(self):
        return {kind: Note.registry[kind] for kind in self.held}

    def version(self):
        return self.tree.initial_version(self.path)

    def files(self):
        return sorted(file for file in self.tree.files if store.under(file, self.path))

    def children(self):
        start = len(self.path) + 1 if self.path else 0
        names = {_join(self.path, file[start:].partition("/")[0]) for file in self.files()}
        return [self.call.note_at(name) for name in sorted(names)]

    def read(self, depth, content=False):
        return with_children(super().read(depth), self.children(), depth)

    def insert(self, operation):
        new = self.call.new_kind(self, operation.get("kind"))
        self.call.unordered(self, operation)
        path = self.call.path(
            _join(self.path, new.name_for(self.call, self.call.name_of(operation))), "text"
        )
        content = self.call.content(operation)
        new.check_new(self.call, content)
        self.call.place(path)
        self.call.put(path, content)
        return {"ref": self.call.ref(path), "kind": new.kind}


class Workspace(Container):
    kind = "notebook"

    @property
    def operations(self):
        if self.call.single_file:
            operations = ("read", "delete", "setText")
        else:
            operations = ("read", "insert", "delete", "setText")
        # An owner's app that can only view still finds delete, so the commit refuses it as capped.
        if self.call.user.pk != self.call.workspace.owner_id:
            return tuple(op for op in operations if op != "delete")
        return operations

    @classmethod
    def name_for(cls, call, text):
        call.encoded(text, "text")
        if "\x00" in text:
            call.refuse("INVALID_ARGUMENT", "text: a notebook name can't hold a NUL character.")
        if not text.strip() or len(text) > WORKSPACE_NAME_MAX_LENGTH:
            call.refuse(
                "INVALID_ARGUMENT",
                f"text: a notebook name has 1 to {WORKSPACE_NAME_MAX_LENGTH} characters.",
            )
        return text

    @property
    def text(self):
        return self.call.name

    def children(self):
        if self.call.single_file:
            return [self.call.note_at(README)]
        return super().children()

    def set_text(self, operation):
        self.call.name = self.name_for(self.call, self.call.replaced(self.text, operation, "text"))
        return {"ref": self.call.ref("")}

    def delete(self, operation):
        if not operation.get("withChildren"):
            self.call.refuse(
                "INVALID_ARGUMENT", "A notebook holds its document; set withChildren to delete it."
            )
        self.call.deleted = True
        return {"ref": self.call.ref("")}


class Movable(Note):
    """A folder, document or file: it moves, is renamed, and is deleted with its files."""

    @classmethod
    def name_for(cls, call, text):
        if not text or "/" in text:
            call.refuse("INVALID_ARGUMENT", "text: a name is non-empty and has no '/'.")
        return text

    def move(self, operation):
        parent = self.call.note(operation["parent"], "parent")
        if not isinstance(parent, Container):
            self.call.refuse("INVALID_ARGUMENT", "parent: only a notebook or folder holds notes.")
        self.call.unordered(parent, operation)
        if parent.path == self.path or (parent.path and store.under(parent.path, self.path)):
            self.call.refuse("INVALID_ARGUMENT", "parent: a folder can't move into itself.")
        new_path = _join(parent.path, _name(self.path))
        if new_path != self.path:
            self.relocate(new_path, "parent")
        return {"ref": self.call.ref(new_path)}

    def set_text(self, operation):
        text = self.call.replaced(self.text, operation, "text")
        new_path = self.call.path(_join(_parent(self.path), self.name_for(self.call, text)), "text")
        if new_path != self.path:
            self.relocate(new_path, "text")
        return {"ref": self.call.ref(new_path)}

    def delete(self, operation):
        self.call.check(self)
        if self.has_children() and not operation.get("withChildren"):
            self.call.refuse(
                "INVALID_ARGUMENT",
                f"{self.path!r} has children; set withChildren to delete them too.",
            )
        for file in self.files():
            self.tree.remove(file)
        return {"ref": self.call.ref(self.path)}

    def relocate(self, new_path, field):
        self.call.check(self)
        moving = self.files()
        hashes = {old: self.tree.remove(old) for old in moving}
        if self.listing:
            self.call.place_folder(new_path)
        for old in moving:
            new = self.call.path(new_path + old[len(self.path) :], field)
            self.call.place(new)
            self.tree.add(new, hashes[old])


class Folder(Movable, Container):
    kind = "folder"
    operations = ("read", "insert", "move", "delete", "setText")
    listing = True

    def has_children(self):
        return True


class File(Movable):
    kind = "file"
    operations = ("read", "move", "delete", "setText", "setContent")

    @classmethod
    def name_for(cls, call, text):
        name = super().name_for(call, text)
        if name.endswith(DOCUMENT_SUFFIX):
            call.refuse("INVALID_ARGUMENT", "text: a file named *.md would be a document.")
        return name

    @classmethod
    def check_new(cls, call, content):
        pass

    @property
    def content(self):
        return self.tree.content(self.path)

    def version(self):
        return self.tree.files[self.path]

    def files(self):
        return [self.path]

    def has_children(self):
        return False

    def read(self, depth, content=False):
        node = super().read(depth)
        node["hasChildren"] = False
        if content:
            node.update(decode(self.content))
        return node

    def set_content(self, operation):
        if "replacements" not in operation:
            self.call.check(self)
        current = self.content
        if "replacements" in operation:
            try:
                text = current.decode()
            except UnicodeDecodeError:
                self.call.refuse("INVALID_ARGUMENT", "Replacements apply only to text.")
            content = self.call.encoded(self.call.replaced(text, operation, "content"), "content")
        elif "content" in operation:
            content = self.call.content(operation)
        else:
            self.call.refuse("INVALID_ARGUMENT", "Give content or replacements.")
        if content != current:
            self.check_content(current, content)
            self.call.put(self.path, content)
        return {"ref": self.call.ref(self.path)}

    def check_content(self, current, content):
        pass


class Document(File):
    """A `.md` file read in the RemDo text format; its text is its name without `.md`."""

    kind = "document"

    @property
    def operations(self):
        if self.call.single_file:
            return ("read", "insert", "setListType", "setContent", "ensureId")
        return (*super().operations, "insert", "setListType", "ensureId")

    @classmethod
    def name_for(cls, call, text):
        return Movable.name_for(call, text) + DOCUMENT_SUFFIX

    @classmethod
    def check_text(cls, call, content):
        try:
            content.decode()
        except UnicodeDecodeError:
            call.refuse("INVALID_ARGUMENT", "content: a document is UTF-8 text.")

    @classmethod
    def check_new(cls, call, content):
        cls.check_text(call, content)
        if ids_in(content):
            call.refuse("INVALID_ARGUMENT", "content: a new document can't carry IDs.")

    @property
    def text(self):
        return _name(self.path)[: -len(DOCUMENT_SUFFIX)]

    def has_children(self):
        return bool(self.parsed.children)

    @property
    def parsed(self):
        return self.tree.reading(self.path)

    def children(self):
        return [TextNote(self, note) for note in self.parsed.children]

    def read(self, depth, content=False):
        node = Note.read(self, depth, content)
        if depth > 0:
            node["children"] = [child.read(depth - 1) for child in self.children()]
        if content:
            node.update(decode(self.content))
        return node

    def ref(self):
        """Its ID reference when it has an ID of its own, which needs it read."""
        note_id = self.own_id(self.parsed)
        return self.call.id_ref(note_id) if note_id is not None else super().ref()

    def read_ref(self, depth, content):
        # At the depth limit it says nothing about children, and keeps its path reference, so
        # listing workspaces doesn't parse their documents.
        return self.ref() if depth > 0 or content else Note.ref(self)

    @property
    def outline(self):
        """Its current tree, with its notes' cache IDs."""
        return self.call.outline(self.path).tree

    def node_of(self, note):
        return self.call.outline(self.path).pair(self.parsed).nodes[id(note)]

    def marker_view(self, note):
        """How an outline note's marker shows, as $noteMarkerViews in
        src/client/editor/features/list-types/note-marker.ts gives it among its outline siblings."""
        return self.call.outline(self.path).pair(self.parsed).markers[id(note)]

    def cache_ref(self, cache_id):
        """A note's reference by its cache ID, which names its document while that document's
        cache IDs last only the call."""
        return self.call.ref(f"{self.path}/{cache_id}")

    def identified(self):
        """Its notes that carry an ID, with their IDs, the document itself included."""
        return [
            (note.id, self if note is self.parsed else TextNote(self, note))
            for note in _identified(self.parsed)
        ]

    def insert(self, operation):
        return self.insert_under(None, operation)

    def insert_under(self, cache_id, operation):
        """Insert under the note holding `cache_id`, or the document when it is None, an
        outline note with the operation's text, or the notes of its Markdown fragment."""
        for field in ("kind", "content"):
            if field in operation:
                self.call.refuse(
                    "INVALID_ARGUMENT", f"{field}: notes in a document take theirs from their text."
                )
        if "markdown" in operation:
            tree, new_ids, bodies = self.inserted(
                cache_id, operation["markdown"], "markdown", operation
            )
            self.change(tree, "INVALID_ARGUMENT", f"markdown: {CANT_HOLD}", bodies)
            return {"refs": [self.cache_ref(new_id) for new_id in new_ids]}
        text = operation["text"]
        if any(brk in text for brk in "\r\n"):
            self.call.refuse(
                "INVALID_ARGUMENT",
                "text: it holds one note's text, on one line; give notes as markdown.",
            )
        self.call.encoded(text, "text")
        # The note lands empty first, so it takes its marker and checkbox as any inserted note does.
        tree, [new_id], _ = self.inserted(cache_id, "-\n", "text", operation)
        node = _note_at(tree, _path(tree["children"], new_id))
        node.update(
            _outline_text(
                self.call,
                node,
                text,
                "text: all of it struck through would insert the note checked; insert it, then "
                "use Set checked.",
            )
        )
        self.change(tree, "INVALID_ARGUMENT", f"text: {CANT_HOLD}")
        return {"ref": self.cache_ref(new_id)}

    def inserted(self, cache_id, markdown, field, operation):
        """The tree with the notes of `markdown` under the note holding `cache_id`, or the
        document when it is None, as `operation` places them; those notes' cache IDs in order; and
        their bodies with the lines they keep."""
        self.call.encoded(markdown, field)
        fragment = text_format.read(markdown)
        if not fragment.children:
            self.call.refuse("INVALID_ARGUMENT", f"{field}: it holds no note.")
        if any(_identified(fragment)):
            self.call.refuse("INVALID_ARGUMENT", f"{field}: an inserted note can't carry an ID.")
        nodes = text_format.to_json(fragment)["children"]
        tree, parent = _edited(self.outline, cache_id)
        live = {note["cacheId"] for note in outline_tree.in_order(tree["children"])}
        for node in outline_tree.in_order(nodes):
            while (new := models.workspace_id()) in live:
                pass
            live.add(new)
            node["cacheId"] = new
        parent["children"] = self.placed(parent, nodes, operation)
        bodies = [
            (node, note.source)
            for note, node in _pairs(fragment.children, nodes)
            if note.kind == "body"
        ]
        return tree, [node["cacheId"] for node in outline_tree.in_order(nodes)], bodies

    def placed(self, parent, nodes, operation, landing=True):
        """`parent`'s children with `nodes` at the operation's position among them, landing
        there unless they come from among those children."""
        children = parent["children"]
        position = operation.get("position", "last")
        sibling = operation.get("sibling")
        if (sibling is None) != (position in ("first", "last")):
            self.call.refuse(
                "INVALID_ARGUMENT", "sibling: give one for position before or after, and only then."
            )
        if position in ("first", "last"):
            # A note's leading bodies read as its own text, so its first child comes after them.
            at = len(children)
            if position == "first":
                at = next((i for i, child in enumerate(children) if child["kind"] != "body"), at)
        else:
            note = self.call.note(sibling, "sibling")
            cache_id = (
                note.cache_id if isinstance(note, TextNote) and note.path == self.path else None
            )
            at = next(
                (at for at, child in enumerate(children) if child["cacheId"] == cache_id), None
            )
            if at is None:
                self.call.refuse("INVALID_ARGUMENT", "sibling: it isn't another child of parent.")
            at += position == "after"
        placed = [*children[:at], *nodes, *children[at:]]
        if landing:
            placed = _adopted(placed, at, at + len(nodes), _child_level(parent))
            if any(map(_drops_check, nodes, placed[at : at + len(nodes)])):
                self.call.refuse("INVALID_ARGUMENT", f"parent: {NO_STRIKE}")
        return _landed(placed, at, at + len(nodes))

    def bodies_joined(self, tree, cache_id, joined_into):
        """`tree` with the bodies sitting next to each other under the note holding `cache_id`, or
        the document, joined into the first, each later one's text following as a new paragraph
        (docs/specs/outliner/body.md, under Core behavior), each joined body's cache ID mapped in
        `joined_into` to the one it joined; and the joined bodies with their lines."""
        held = tree if cache_id is None else _note_at(tree, _path(tree["children"], cache_id))
        merged = {}

        def source(node):
            if id(node) in merged:
                return merged[id(node)]
            return self.note_with_cache_id(node["cacheId"]).note.source

        def joins(previous, note, index):
            return (
                previous is not None
                and previous["kind"] == note["kind"] == "body"
                and not (
                    index == 1
                    and cache_id is None
                    and text_format.is_front_matter(source(previous))
                )
            )

        children = []
        for note in held["children"]:
            first = children[-1] if children else None
            if not joins(first, note, len(children)):
                children.append(note)
                continue
            parts = [part for part in (source(first), source(note)) if part]
            lines = [line for at, part in enumerate(parts) for line in ([""] if at else []) + part]
            joined_into[note["cacheId"]] = first["cacheId"]
            children[-1] = {**first, "blocks": text_format.blocks_json(lines)}
            merged[id(children[-1])] = lines
        if len(children) == len(held["children"]):
            return tree, []
        tree, held = _edited(tree, cache_id)
        held["children"] = children
        return tree, [(node, merged[id(node)]) for node in children if id(node) in merged]

    def note_with_cache_id(self, cache_id):
        if cache_id == self.parsed.id:
            return self
        note = self.call.outline(self.path).pair(self.parsed).notes.get(cache_id)
        return None if note is None else TextNote(self, note)

    def set_list_type(self, operation):
        return self.set_list_type_under(None, self.ref(), operation["listType"])

    def set_list_type_under(self, cache_id, ref, list_type):
        self.list_children(cache_id, list_type)
        return {"ref": ref}

    def list_children(self, cache_id, list_type, headings=True):
        """Whether listing the outline children of the note with `cache_id`, or of the document,
        as `list_type` changed any; headings stay unless `headings`, for set_child_list_type."""
        tree, parent = _edited(self.outline, cache_id)
        level = _child_level(parent)
        held = (
            self.parsed
            if cache_id is None
            else self.call.outline(self.path).pair(self.parsed).notes[cache_id]
        )
        children = [
            _listed(child, list_type, level)
            if child["kind"] == "outline" and (headings or not _is_heading(child))
            else child
            for child in parent["children"]
        ]
        if children == parent["children"]:
            return False
        if any(map(_drops_check, parent["children"], children)):
            self.call.refuse("INVALID_ARGUMENT", f"listType: {NO_STRIKE}")
        parent["children"] = children
        # A body read under a list item loses its quoting, so moved across that line by a heading
        # becoming a list item, or one becoming a heading, it keeps its lines only when given them.
        bodies = [
            (node, note.source)
            for note, node in _pairs(held.children, children)
            if note.kind == "body"
        ]
        self.change(tree, "INVALID_ARGUMENT", f"listType: {CANT_HOLD}", bodies)
        return True

    def check_content(self, current, content):
        self.check_text(self.call, content)
        if sorted(ids_in(content)) != sorted(ids_in(current)):
            self.call.refuse("INVALID_ARGUMENT", "content: Set content can't add or remove IDs.")

    def ensure_id(self, operation):
        note_id = self.own_id(self.parsed)
        if note_id is None:
            note_id = self.call.new_id()
            tree, _ = _edited(self.outline)
            tree["id"] = note_id
            self.change(tree, "FAILED_PRECONDITION", NO_ID_PLACE)
        return {"ref": self.call.id_ref(note_id), "id": note_id}

    def identify(self, cache_ids):
        """Give the notes holding `cache_ids`, none with an ID of its own, IDs in one change."""
        tree, _ = _edited(self.outline)
        ids = []
        for cache_id in cache_ids:
            tree, node = _edited(tree, cache_id)
            note_id = cache_id if not self.call.holders(cache_id) else self.call.new_id()
            node["id"] = node["cacheId"] = note_id
            ids.append(note_id)
        self.change(tree, "FAILED_PRECONDITION", NO_ID_PLACE)
        return ids

    def own_id(self, owner):
        """The ID of the document or one of its notes, unless it has none or shares it."""
        if owner.id is not None and len(self.call.holders(owner.id)) == 1:
            return owner.id
        return None

    def change(self, tree, code, reason, bodies=()):
        """Write `tree`, its current tree with an operation's change, as an edit of its file,
        refusing with `code` and `reason` when the text written wouldn't read as the tree.
        `bodies`, nodes of `tree` with their lines, are written as those lines."""
        try:
            source = self.content.decode()
        except UnicodeDecodeError:
            self.call.refuse("INVALID_ARGUMENT", "The document isn't UTF-8 text.")
        target = text_format.from_json(outline_tree.stripped(tree))
        if bodies:
            order = {
                id(each): at for at, each in enumerate(outline_tree.in_order(tree["children"]))
            }
            notes = list(text_format.in_document_order(target.children))
            for node, lines in bodies:
                notes[order[id(node)]].source = lines
        content, written = text_format.edit(target, source, self.parsed)
        if not outline_tree.same(tree, text_format.to_json(written)):
            self.call.refuse(code, reason)
        self.call.put(self.path, content.encode(), written, tree)


class Readme(Document):
    """A workspace's one document, which reads as empty until its first save creates it."""

    @property
    def content(self):
        return self.tree.content(self.path) if self.path in self.tree.files else b""

    def version(self):
        return self.tree.files.get(self.path)

    def cache_ref(self, cache_id):
        return self.call.id_ref(cache_id)


class TextNote(Note):
    """An outline note or body of a document, as the text format reads it."""

    kinds = ("outlineNote", "body")

    def __init__(self, document, note):
        super().__init__(document.call, document.path)
        self.document = document
        self.note = note
        self.kind = self.kinds[0] if note.kind == "outline" else self.kinds[1]

    @property
    def operations(self):
        if self.kind == "body":
            return ("read", "move", "delete", "setText")
        return (
            "read",
            "insert",
            "move",
            "delete",
            "setText",
            "setListType",
            "setChecked",
            "ensureId",
        )

    @property
    def cache_id(self):
        return self.document.node_of(self.note)["cacheId"]

    def version(self):
        return self.document.version()

    def files(self):
        return [self.path]

    @property
    def text(self):
        return text_format.text_of(self.note)

    def ref(self):
        note_id = self.document.own_id(self.note)
        if note_id is not None:
            return self.call.id_ref(note_id)
        return self.document.cache_ref(self.cache_id)

    def children(self):
        return [TextNote(self.document, child) for child in self.note.children]

    def read(self, depth, content=False):
        node = super().read(depth)
        if self.kind == "outlineNote":
            node["marker"] = self.document.marker_view(self.note)
            node["checked"] = text_format.is_checked(self.document.node_of(self.note))
        if self.call.read_runs:
            fields = ("blocks",) if self.kind == "body" else ("name", "runs")
            tree = self.document.node_of(self.note)
            node.update({field: tree[field] for field in fields})
        return with_children(node, self.children(), depth)

    def set_text(self, operation):
        text = self.call.replaced(self.text, operation, "text")
        self.call.encoded(text, "text")
        ref = self.ref()
        tree, node = _edited(self.document.outline, self.cache_id)
        before = dict(node)
        lines = None
        if self.kind == "body":
            lines = text_format.lines_of(text) if text else []
            # A body keeps its text as given, which its lines must spell exactly.
            if "\n".join(lines) != text:
                self.call.refuse("INVALID_ARGUMENT", "text: it wouldn't read back as given.")
            node["blocks"] = text_format.blocks_json(lines)
        else:
            node.update(
                _outline_text(
                    self.call,
                    node,
                    text,
                    "text: all of it struck through would check the note; use Set checked.",
                )
            )
        if node == before:
            return {"ref": ref}
        self.document.change(
            tree, "INVALID_ARGUMENT", f"text: {CHANGES_OTHERS}", [(node, lines)] if lines else ()
        )
        return {"ref": ref}

    def insert(self, operation):
        return self.document.insert_under(self.cache_id, operation)

    def set_list_type(self, operation):
        return self.document.set_list_type_under(self.cache_id, self.ref(), operation["listType"])

    def set_checked(self, operation):
        ref = self.ref()
        tree, node = _edited(self.document.outline, self.cache_id)
        changed = _checked_as(node, operation["checked"])
        if any(
            each["kind"] == "outline" and text_format.is_checked(each) != operation["checked"]
            for each in outline_tree.in_order([changed])
        ):
            self.call.refuse("INVALID_ARGUMENT", f"checked: {NO_STRIKE}")
        if changed == node:
            return {"ref": ref}
        node.update(changed)
        self.document.change(tree, "INVALID_ARGUMENT", f"checked: {CANT_HOLD}")
        return {"ref": ref}

    def move(self, operation):
        parent = self.call.note(operation["parent"], "parent")
        if parent.path != self.path or not (
            isinstance(parent, Document)
            or (isinstance(parent, TextNote) and parent.kind == "outlineNote")
        ):
            self.call.refuse(
                "INVALID_ARGUMENT",
                "parent: a note moves under its document or one of the document's outline notes.",
            )
        new_parent = parent.cache_id if isinstance(parent, TextNote) else None
        ref = self.ref()
        held = parent.note if isinstance(parent, TextNote) else parent.parsed
        at = next((at for at, child in enumerate(held.children) if child is self.note), None)
        through = None
        if "through" in operation:
            last = self.call.note(operation["through"], "through")
            if not isinstance(last, TextNote) or last.path != self.path:
                self.call.refuse("INVALID_ARGUMENT", THROUGH)
            through = last.cache_id
        cache_id = self.cache_id
        tree, nodes, old_parent = _detached(self.document.outline, cache_id, through)
        if not nodes:
            self.call.refuse("INVALID_ARGUMENT", THROUGH)
        if new_parent in {note["cacheId"] for note in outline_tree.in_order(nodes)}:
            self.call.refuse("INVALID_ARGUMENT", "parent: a note can't move under itself.")
        tree, new = _edited(tree, new_parent)
        new["children"] = self.document.placed(new, nodes, operation, at is None)
        # Detaching reads a restart after the notes as its list's start, so a move that keeps
        # them in place changes nothing.
        if at is not None and new["children"][at]["cacheId"] == cache_id:
            return {"ref": ref}
        joined_into = {}
        tree, landed = self.document.bodies_joined(tree, new_parent, joined_into)
        tree, left = self.document.bodies_joined(tree, old_parent, joined_into)
        moved = [self.document.note_with_cache_id(node["cacheId"]).note for node in nodes]
        # A body read under a list item loses its quoting, so moved across that line it keeps
        # its lines only when given them.
        joined = {*joined_into, *joined_into.values()}
        bodies = [
            (each, note.source)
            for note, each in _pairs(moved, nodes)
            if note.kind == "body" and each["cacheId"] not in joined
        ]
        self.document.change(
            tree, "INVALID_ARGUMENT", f"parent: {CANT_HOLD}", [*bodies, *landed, *left]
        )
        if cache_id in joined_into:
            return {"ref": self.document.cache_ref(joined_into[cache_id])}
        return {"ref": ref}

    def delete(self, operation):
        if self.note.children and not operation.get("withChildren"):
            self.call.refuse(
                "INVALID_ARGUMENT", "target: it has children; set withChildren to delete them too."
            )
        ref = self.ref()
        tree, _, parent = _detached(self.document.outline, self.cache_id)
        tree, joined = self.document.bodies_joined(tree, parent, {})
        self.document.change(tree, "INVALID_ARGUMENT", f"target: {CANT_HOLD}", joined)
        return {"ref": ref}

    def ensure_id(self, operation):
        note_id = self.document.own_id(self.note)
        if note_id is None:
            [note_id] = self.document.identify([self.cache_id])
        return {"ref": self.call.id_ref(note_id), "id": note_id}


NO_ID_PLACE = "target: its text has no place for an ID."
THROUGH = "through: it isn't target or a later sibling of it."
CANT_HOLD = (
    "the text format can't hold the notes that way, such as a heading under a list item, or two "
    "bodies side by side."
)
NO_STRIKE = (
    "a note here would have neither a checkbox nor text to strike through, so it can't read as "
    "checked."
)
CHANGES_OTHERS = (
    "it would also add, remove or move notes, or change their kinds, texts or IDs; Set text "
    "changes only this note's own text."
)

NOTE_KINDS = [*Note.registry, *TextNote.kinds]

APPS_CAN_VIEW = (
    "Your apps can view this notebook, not change it. You can let them edit it on RemDo's "
    "Apps and tokens page or in the notebook's Share…."
)
APPS_CANT_CREATE = (
    "Your apps can create notebooks only while they can edit all notebooks. You can let them "
    "on RemDo's Apps and tokens page."
)


def workspace_notes(user, read_runs=False):
    """The workspaces the user owns or is a member of, as notes by name, for the account root."""
    workspaces = models.Workspace.objects.accessible_to(user).order_by("name", "id")
    return [
        WorkspaceCall(user, workspace, read_runs=read_runs).note_at("") for workspace in workspaces
    ]


def has_workspaces(user):
    return models.Workspace.objects.accessible_to(user).exists()


def open_call(user, workspace_id, expected=None, read_runs=False):
    """A call on a workspace the user owns or is a member of; others are refused as missing."""
    workspace = models.Workspace.objects.accessible_to(user).filter(pk=workspace_id).first()
    if workspace is None:
        raise Refusal("NOT_FOUND", MISSING_WORKSPACE)
    return WorkspaceCall(user, workspace, expected, read_runs)


def create_workspace(call, name, content):
    """Create a workspace for the call's user, with a call on it that writes any README content.

    The caller commits that call with its own, so the README's revision is part of its result.
    """
    if call.user.apps_limited:
        call.refuse("PERMISSION_DENIED", APPS_CANT_CREATE)
    workspace = models.Workspace.objects.create(name=name, owner=call.user)
    workspace.role = models.OWNER
    if not content:
        return workspace.pk, None
    files = WorkspaceCall(call.user, workspace)
    files.index = call.index
    Document.check_new(files, content)
    files.put(README, content)
    return workspace.pk, files


class WorkspaceCall(Call):
    """A call on the notes of one workspace, applied to a tree of its files."""

    # Multi-file workspaces are future work (docs/specs/outliner/note-model.md); until then their
    # tests turn this off to keep the folder and plain-file kinds working.
    single_file = True

    def __init__(self, user, workspace, expected=None, read_runs=False):
        super().__init__(user, read_runs)
        self.workspace = workspace
        self.viewing = workspace.role == models.CAN_VIEW
        self.tree = Tree(workspace)
        self.name = workspace.name
        self.deleted = False
        self.deleted_audience = set()
        self._holders = {}
        self._holders_of = None
        self.outlines = {}
        self.expectations = Expectations(self.tree, self.expected_paths(expected or {}), self.ref)

    def offered(self, note):
        return ("read",) if self.viewing else note.operations

    def apply(self, operation):
        if self.deleted:
            self.refuse("INVALID_ARGUMENT", "The notebook was deleted earlier in this call.")
        return super().apply(operation)

    def expected_paths(self, expected):
        """The path of each file the caller states a version of, a document perhaps by its ID."""
        paths = {}
        for ref, version in expected.items():
            workspace_id, path, note_id = self.parsed(ref, "expected")
            if workspace_id != self.workspace.pk:
                continue
            if not note_id:
                paths[self.path(path, "expected")] = version
                continue
            found = self.holders(note_id)
            if len(found) == 1 and isinstance(found[0], Document):
                paths[found[0].path] = version
            elif not found and self.single_file:
                # An ID that no longer resolves was the document's, changed since it was read.
                paths.setdefault(README, version)
        return paths

    def note(self, ref, field="target"):
        """The note a reference names; a cache-ID reference resolves in the document as it is."""
        _, path, note_id = self.parsed(ref, field)
        if note_id:
            return self.note_with_id(note_id, field)
        document, cache_id = self.cached(path)
        if document is not None:
            note = document.note_with_cache_id(cache_id)
            if note is None:
                self.refuse(
                    "NOT_FOUND", f"{field}: no note holds {path!r} now; read the document again."
                )
            return note
        path = self.path(path, field)
        if not self.is_readme(path) and self.tree.kind(path) is None:
            self.refuse("NOT_FOUND", f"{field}: no note at {path!r}.")
        return self.note_at(path)

    def cached(self, path):
        """The document and cache ID a note's reference by document path names, if it is one."""
        match = PATH_CACHE_REF.fullmatch(path)
        if not match:
            return None, None
        document_path, cache_id = match.groups()
        if self.is_readme(document_path) or self.tree.kind(document_path) != "document":
            return None, None
        return self.note_at(document_path), cache_id

    def outline(self, path):
        """A document's current tree, as the call's earlier operations left it. The README's
        builds on its cache row's tree, which then keeps the cache IDs this gives."""
        version = self.tree.files.get(path)
        outline = self.outlines.get(path)
        if outline is None or outline.version != version:
            reading = text_format.to_json(self.tree.reading(path))
            if outline is not None:
                tree = outline_tree.current(outline.tree, reading)
            elif self.is_readme(path):
                try:
                    tree = outline_tree.kept(self.workspace, reading, version)
                except models.Workspace.DoesNotExist as error:
                    raise Refusal("NOT_FOUND", MISSING_WORKSPACE) from error
            else:
                tree = outline_tree.match(reading)
            outline = self.outlines[path] = _Outline(version, tree)
        return outline

    def holders(self, note_id):
        """The notes of the workspace that carry an ID, the documents themselves included."""
        if self.single_file:
            documents = [README]
        else:
            documents = [p for p in self.tree.files if self.tree.kind(p) == "document"]
        # Earlier operations of the call may have changed, moved or removed documents.
        versions = [(path, self.tree.files.get(path)) for path in documents]
        if versions != self._holders_of:
            self.tree.load(path for path in documents if path in self.tree.files)
            self._holders = {}
            for path in documents:
                for found, note in self.note_at(path).identified():
                    self._holders.setdefault(found, []).append(note)
            self._holders_of = versions
        return self._holders.get(note_id, [])

    def note_with_id(self, note_id, field):
        """The note whose ID no other note shares, or else the README note holding it as its cache
        ID, which for a shared ID is the first to give it (docs/specs/outliner/note-ids.md)."""
        found = self.holders(note_id)
        if len(found) == 1:
            return found[0]
        cached = self.note_with_cache_id(note_id)
        if cached is None:
            reason = "more than one note has" if found else "no note has"
            self.refuse("NOT_FOUND", f"{field}: {reason} ID {note_id!r}.")
        return cached

    def note_with_cache_id(self, cache_id):
        return self.note_at(README).note_with_cache_id(cache_id) if self.single_file else None

    def id_ref(self, note_id):
        return f"{self.workspace.pk}_{note_id}"

    def new_id(self):
        # A written ID claims its value from a cache ID holding it, which would move that note's
        # references to the new one.
        while True:
            note_id = models.workspace_id()
            if not self.holders(note_id) and self.note_with_cache_id(note_id) is None:
                return note_id

    def note_at(self, path):
        if self.is_readme(path):
            return Readme(self, path)
        return Note.registry[self.tree.kind(path)](self, path)

    def is_readme(self, path):
        return self.single_file and path == README

    def commit(self, operations, dry_run):
        # Every change commits here, including those made without applying an operation.
        if self.viewing:
            own_role = getattr(self.workspace, "own_role", self.workspace.role)
            raise Refusal(
                "PERMISSION_DENIED",
                APPS_CAN_VIEW
                if own_role != models.CAN_VIEW
                else "You can view this notebook, not change it.",
            )
        if self.deleted:
            # The store's commit lock, so a concurrent save can't add history the deletion misses.
            locked = (
                models.Workspace.objects.select_for_update().filter(pk=self.workspace.pk).first()
            )
            if locked is not None:
                # Taken first: deleting the workspace deletes its members.
                self.deleted_audience = locked.audience()
                locked.delete()
            return [{"ref": self.ref(""), "change": "deleted"}], None
        described = []
        if self.name != self.workspace.name:
            if not models.Workspace.objects.filter(pk=self.workspace.pk).update(name=self.name):
                raise Refusal("NOT_FOUND", MISSING_WORKSPACE)
            described.append({"ref": self.ref(""), "change": "renamed", "text": self.name})
        changes = self.tree.changes()
        if self.is_readme(README) and README in changes and self.tree.files.get(README) is not None:
            outline_tree.keep(self.workspace, self.outline(README).tree)
        revision = None
        if changes:
            try:
                revision = store.commit(
                    self.workspace,
                    self.user,
                    _message(operations),
                    changes,
                    folders=self.expectations.used_folders(),
                )
            except store.StaleFile as error:
                raise self.expectations.stale(error) from error
            # Deleted by a concurrent call since this one opened it.
            except models.Workspace.DoesNotExist as error:
                raise Refusal("NOT_FOUND", MISSING_WORKSPACE) from error
            # Every path was checked against the tree, so a conflict here is a concurrent change.
            except store.PathTaken as error:
                raise Refusal(
                    "FAILED_PRECONDITION",
                    f"Can't place {error.path!r}: {error}",
                    self.expectations.first_use.get(error.path),
                    {self.ref(path): version for path, version in error.occupants.items()},
                ) from error
            if README in changes:
                relay(f"/internal/notebooks/{self.workspace.pk}/changed", {})
        if dry_run:
            self.tree.load_blobs(
                before for before, content in changes.values() if before and content is not None
            )
        described += [
            _describe(self, path, before, content, dry_run)
            for path, (before, content) in changes.items()
        ]
        return described, revision

    def audience(self):
        return self.deleted_audience if self.deleted else self.workspace.audience()

    def ref(self, path):
        return f"{self.workspace.pk}/{path}" if path else self.workspace.pk

    def check(self, note):
        self.expectations.check(note, self.index)

    def path(self, path, field):
        try:
            return store.normalize_folder(path)
        except store.InvalidPath as error:
            self.refuse("INVALID_ARGUMENT", f"{field}: {error}")

    def place(self, path):
        self.refuse_taken(path, self.tree.namespace.conflict(path))
        self.expectations.produced(path, self.index)

    def place_folder(self, path):
        existing = self.tree.namespace.folder(path)
        if existing:
            self.refuse_taken(path, f"folder {existing!r} already exists.")
        self.expectations.absent_folder(path, self.index)

    def refuse_taken(self, path, reason):
        if reason:
            occupants = self.tree.occupants(path)
            self.refuse(
                "FAILED_PRECONDITION",
                f"Can't place {path!r}: {reason}",
                {self.ref(occupant): version for occupant, version in occupants.items()},
            )

    def put(self, path, content, reading=None, tree=None):
        try:
            self.tree.put(path, content, reading)
        except store.InvalidContent as error:
            self.refuse("INVALID_ARGUMENT", f"content: {error}")
        self.expectations.wrote(path, self.index)
        if tree is not None:
            self.outlines[path] = _Outline(self.tree.files[path], tree)


def _describe(call, path, before, content, dry_run):
    tree = call.tree
    after = tree.files.get(path)
    description = {
        "ref": call.ref(path),
        "change": "added" if before is None else "deleted" if after is None else "changed",
        "version": after,
    }
    if dry_run and before is not None and content is not None:
        old = tree.blob(before)
        try:
            description["diff"] = "".join(
                difflib.unified_diff(
                    old.decode().splitlines(keepends=True),
                    content.decode().splitlines(keepends=True),
                    path,
                    path,
                )
            )
        except UnicodeDecodeError:
            pass
    return description


def _message(operations):
    return ", ".join(operation["op"] for operation in operations)
