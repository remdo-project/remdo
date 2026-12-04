"""Read with a query (docs/specs/outliner/note-operations.md, under Read): the notes leading to
the first matches.

Parsing a large document costs hundreds of times what scanning its text does, so each document is
parsed only when its text could hold every token.
"""

import html
import re
import string

from notes.core import Refusal

from . import text_format

LIMIT = 5
CHILD_LIMIT = 2

# What Markdown spells beside the editor text without changing its letters: punctuation such as
# emphasis and escapes, whitespace, underline tags, and a date's label, which the reader replaces.
_IGNORED = str.maketrans("", "", string.punctuation + string.whitespace)
_UNDERLINE = re.compile(r"</?u>", re.IGNORECASE)
_DATE = re.compile(r"\[[^\]]*\]\(date:(\d{4})-(\d{2})-(\d{2})\)")


def tokenize(query):
    return query.lower().split()


def _letters(text):
    return text.lower().translate(_IGNORED)


def _date_labels(match):
    found = text_format._date(f"date:{match[1]}-{match[2]}-{match[3]}")
    return text_format._date_label(found) if found else match[0]


def could_match(content, tokens):
    """Whether a document's text could hold every token as its notes read: never false for a
    document whose notes match."""
    try:
        text = content.decode()
    except UnicodeDecodeError:
        return False
    # Text that only looks like markup, such as `&amp` or a code span's `<u>`, stays as written.
    spellings = (
        _letters(text),
        _letters(html.unescape(_DATE.sub(_date_labels, _UNDERLINE.sub("", text)))),
    )
    return all(any(_letters(token) in letters for letters in spellings) for token in tokens)


def matches(path, body, tokens):
    """The note search rule (docs/specs/outliner/search.md, Behavior 5), as the editor's
    matchesNoteQuery applies it: `path` ends with the note's own text."""
    entries = [entry.lower() for entry in path]
    own = entries[-1]
    body = body.lower() if body is not None else None
    if body is not None:
        entries.append(body)
    on_note = False
    for token in tokens:
        if not any(token in entry for entry in entries):
            return False
        on_note = on_note or token in own or (body is not None and token in body)
    return on_note


def read(root, query, exclude=None, limit=LIMIT, child_limit=CHILD_LIMIT):
    """`root`'s read node with its children pruned to those leading to its first `limit` matches,
    leaving out the workspace `exclude`, and whether more match."""
    search = _Search(tokenize(query), exclude, limit, child_limit)
    node = search.context(root) if search.tokens else None
    if node is None:
        node = _shown(root)
        node.update(children=[], **_count(root, root.children()))
    node["moreMatches"] = search.more
    return node


class _Search:
    def __init__(self, tokens, exclude, limit, child_limit):
        self.tokens = tokens
        self.exclude = exclude
        self.limit = limit
        self.child_limit = child_limit
        self.found = 0
        self.more = False

    def visit(self, note, above):
        """Its node when it or a note under it matches, else None; `above` holds the texts of the
        outline notes above it."""
        if self.more:
            return None
        if note.kind == "workspace":
            if note.ref() == self.exclude:
                return None
            found, more = self.found, self.more
            try:
                return self.context(note)
            except Refusal:
                # Deleted or saved while being read; the rest still answer.
                self.found, self.more = found, more
                return None
        if note.kind == "document":
            if note.path not in note.call.tree.files or not could_match(
                note.call.tree.content(note.path), self.tokens
            ):
                return None
            return self.context(note)
        if note.kind == "folder":
            return self.context(note)
        if note.kind != "outlineNote":
            return None
        texts = (*above, text_format.editor_text(note.note))
        if not matches(texts, _body(note.note), self.tokens):
            return self.context(note, texts)
        self.found += 1
        if self.found > self.limit:
            self.more = True
            return None
        return self.matched(note, texts)

    def context(self, note, texts=()):
        """A note shown only for the matches under it."""
        children = note.children()
        shown = [node for child in children if (node := self.visit(child, texts)) is not None]
        if not shown:
            return None
        node = _shown(note)
        node.update(children=shown, **_count(note, children))
        return node

    def matched(self, note, texts):
        """A match, with its bodies, its first outline children and those leading to matches."""
        children = note.children()
        shown, outline = [], 0
        for child in children:
            if child.kind == "body":
                shown.append(_shown(child))
                continue
            if (node := self.visit(child, texts)) is not None:
                shown.append(node)
            elif outline < self.child_limit:
                shown.append(child.read(0))
            outline += 1
        node = _shown(note)
        node.update(matched=True, children=shown, **_count(note, children))
        return node


def _shown(note):
    node = note.read(0)
    node.pop("hasChildren", None)
    return node


def _count(note, children):
    """How many outline children a note that can hold them has."""
    if note.kind not in ("document", "outlineNote"):
        return {}
    return {"outlineChildCount": sum(child.kind == "outlineNote" for child in children)}


def _body(note):
    """Its bodies' text joined by line breaks, as getNoteBodyText reads it; None without one."""
    bodies = [text_format.editor_text(child) for child in note.children if child.kind == "body"]
    return "\n".join(bodies) if bodies else None
