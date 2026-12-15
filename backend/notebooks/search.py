"""Read with a query (docs/specs/outliner/note-operations.md, under Read): the notes leading to
the first matches.

Parsing a large document costs hundreds of times what scanning its text does, so each document is
parsed only when its text could hold every token.
"""

from notes.core import Refusal

from . import text_format

LIMIT = 5
CHILD_LIMIT = 2
STARTS = ("account", "notebook", "folder", "document")


def tokenize(query):
    return query.lower().split()


def matches(path, body, tokens):
    """The note search rule (docs/specs/outliner/search.md, Behavior 5), as the editor's
    matchesNoteQuery applies it: `path` ends with the note's own text."""
    own = [text.lower() for text in (path[-1], body) if text is not None]
    entries = [text.lower() for text in path[:-1]] + own
    return all(any(token in entry for entry in entries) for token in tokens) and any(
        token in entry for token in tokens for entry in own
    )


def read(root, query, exclude, limit, child_limit):
    """`root`'s read node with its children pruned to those leading to its first `limit` matches,
    leaving out the notebook `exclude`, and whether more match."""
    if root.kind not in STARTS:
        raise Refusal(
            "INVALID_ARGUMENT",
            "query: a Read with a query starts at the account root, a notebook, a folder or a "
            "document.",
        )
    search = _Search(tokenize(query), exclude, limit, child_limit)
    excluded = root.kind != "account" and root.call.ref("") == exclude
    node = search.context(root) if search.tokens and not excluded else None
    if node is None:
        node = _shown(root)
        node["children"] = []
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
        if note.kind == "notebook":
            if note.ref() == self.exclude:
                return None
            named = all(token in note.text.lower() for token in self.tokens)
            found = self.found
            node = None
            if not self.more:
                try:
                    node = self.context(note)
                except Refusal:
                    # Deleted or saved while being read; the rest still answer.
                    self.found, self.more = found, False
            if named:
                node = node or _shown(note)
                node["matched"] = True
            return node
        if self.more:
            return None
        if note.kind == "document":
            if not text_format.could_contain(note.content, self.tokens):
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
    if note.kind not in ("document", "outlineNote"):
        return {}
    return {"outlineChildCount": sum(child.kind == "outlineNote" for child in children)}


def _body(note):
    """Its bodies' text joined by line breaks, as getNoteBodyText reads it; None without one."""
    bodies = [text_format.editor_text(child) for child in note.children if child.kind == "body"]
    return "\n".join(bodies) if bodies else None
