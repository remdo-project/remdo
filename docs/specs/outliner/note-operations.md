# Note operations

Note operations read and change the notes under an
[account root](./note-model.md#note-kinds) through one set of operations, following the
[unified operations principle](../../principles.md#consumer-apis). Editors,
agents and integrations use them alike.

## Operations

1. **Read** returns a note's text and, to a requested depth, its children, with
   each note's reference, kind and the operations it offers, and the version of
   every file read. An outline note also gives its marker as the outline shows
   it: its kind, its number among its siblings or its heading level, and
   whether it has a checkbox and is checked. A note at the depth limit reports
   whether it has children, except a document, so listing notebooks doesn't
   read their documents. When asked, it also returns a document's content,
   refused for any other note, and
   each outline note's name and runs and each body's blocks as the
   [outline tree](../../architecture.md#outline-tree) holds them.
   **Deterministic.**
2. **Insert** adds new notes under a parent: one outline note given its
   text on one line, which it reads as Set text does, or outline notes and
   bodies from a Markdown fragment, not both, or notebooks named by their
   text, which may come with their document's content. In a document, the
   position is first, last, or before or after a sibling, first coming after
   any bodies the parent starts with, which read as its own text. The new
   note, or the fragment's top-level notes, land by
   [placement](./list-types.md#placement); a body landing beside another body,
   or a fragment holding no note, is refused.
   **Deterministic.**
3. **Move** puts a note, with its children, under a new parent in the same
   notebook, at a position as for Insert, where it lands by placement. Given a
   later sibling, it moves the note through that sibling, and the notes between,
   together. Bodies that come to sit next to each other, where the notes leave
   or land, [join](./body.md#core-behavior); a moved body joining the one
   before it is returned as that body.
   **Deterministic.**
4. **Delete** removes a note. A note with children is removed only when the
   operation says so, along with its children. Bodies that come to sit next to
   each other join, as for Move. **Deterministic.**
5. **Set text** changes a note's [text](./note-model.md#note-kinds) to read as
   given: a body keeps it as given, and an outline note reads it as inline
   Markdown, so what would start a marker or checkbox at a line's start stays
   text, and keeps its checked state; text that would check or uncheck it is
   refused. **Deterministic.**
6. **Set list type** sets how a note's outline children are listed, as
   [type conversion](./list-types.md#type-conversion) defines.
   **Deterministic.**
7. **Set checked** checks or unchecks a note and its descendants, as
   [checked state](./list-types.md#checked-state) defines. **Deterministic.**
8. **Set content** changes a document's whole content.
   **Deterministic.**
9. **Ensure ID** returns a note's [ID](./note-ids.md#ids-in-notebooks),
   writing one into its document when the note has none. **Deterministic.**

Set text and Set content take the new value or exact replacements, not both,
applied in order, each matching exactly once in the value left by the previous one,
whitespace included. Replacements apply only to text. **Deterministic.**

## Read with a query

Read with a query finds outline notes, and notebooks by name, under the
account root, a notebook, a folder or a document; any other start is refused.
Its options, the number of matches and of a match's children and the notebook
left out, are refused without a query.

1. It goes through notebooks in the account root's order, a notebook's
   documents by path and a document's notes in
   [document order](./note-model.md#definitions), and stops at the requested
   number of matches, five unless asked and at most fifty. It can leave out one
   notebook the caller names. A query without tokens matches nothing.
   **Deterministic.**
2. An outline note matches by [search](./search.md#behavior)'s query matching,
   over each note's text and its bodies' text as the editor shows them, a date
   reading as its label in the form `5 Jan 2026`. A body is never a match.
   **Deterministic.**
3. A notebook matches when its name does, as a document's does in
   [Document scope](./search.md#document-scope). It is given marked, without
   its children unless they lead to an outline note's match, whether or not the
   matches before it reach the limit, and doesn't count toward it.
   **Deterministic.**
4. It returns the start with only the notes leading to matches, each as Read
   gives it with its runs and blocks. An outline note's match is marked and
   gives its bodies, its first outline children, two unless asked and at most
   ten, and any child leading to a further match, which counts toward the
   limit. Every other note given lists only children leading to matches. A
   matching outline note, and each outline note or document leading to one,
   gives how many outline children it has. The start says whether more notes
   match. Depth and content are refused.
   **Deterministic.**
5. A notebook deleted, or whose document changes, while it is read is left
   out of the outline notes' matches. **Deterministic.**

## Kinds

- **Account root:** Read, Insert.
- **Notebook:** Read, Delete, Set text.
- **Document:** Read, Insert, Set list type, Set content, Ensure ID.
- **Outline note:** Read, Insert, Move, Delete, Set text, Set list type, Set
  checked, Ensure ID.
- **Body:** Read, Move, Delete, Set text.

An operation a kind doesn't offer is refused, and kinds this list doesn't name
offer none. Deleting a notebook follows its
[access rules](../access/access-control.md#sources), states no expected
content, and deletes the notebook's history with it.

## Calls

1. A call is an ordered list of operations within one
   [source](./note-model.md#sources), applied all or none, with a
   notebook's file changes as one [commit](../notebooks/store.md#commits).
   Insert acts within its parent's source and every other operation within its
   target's, so a source the call creates is changed only by a later call. A
   later operation can name a note an earlier one created. **Deterministic.**
2. A call states the expected content of every file it changes, as the store
   requires. Operations on the notes of a notebook's document, Ensure ID on
   the document, and Set content given as replacements don't check it: they
   apply to the document as it is when the call runs, so changes since the
   caller's read stay except where an operation overwrites them.
   **Deterministic.**
3. An operation is refused when given a field it doesn't take, such as a
   content encoding without content, when its target path is taken, or when
   it would put a note somewhere the [text format](../../format.md) can't hold
   it, such as a heading under a list item. **Deterministic.**
4. An operation changes only the notes it names. Every other note keeps its
   text, parent and place among its siblings, and gains or loses children only
   as the operation inserts, moves or deletes them. Set text changes only its
   target's text, and is refused when the new text would
   also add or remove a note, or change any note's kind, parent, position or
   ID. Set content can change a document's outline, but an ID it removes must
   belong to a note an earlier Delete in the call removed. **Deterministic.**
5. A refused call names the failing operation and why, and returns the current
   versions of the files involved. A successful one returns each operation's
   result, the new references and the new versions. **Deterministic.**
6. A dry run returns a reviewable description of the change and changes
   nothing. **Deterministic.**
7. A call that changes nothing, such as Set text to the text a note already
   has, succeeds without a revision or changes. A refusal means the call
   couldn't apply, never that it had nothing to do. **Deterministic.**

## Future

- **Multi-file notebooks:** Insert, Move, Delete and Set text of folders,
  documents and plain files in a notebook, a folder's operations stating the
  version of its [listing](../notebooks/store.md#reads), Set content of
  plain files, and a cache row for each document, so its notes' cache-ID
  references hold across calls as the README's do.
- **Change review:** a note-level diff of an agent's changes, with per-hunk
  revert.

## References

- [AIP-163: Change validation](https://google.aip.dev/163) — dry runs.
- [JMAP core (RFC 8620)](https://www.rfc-editor.org/rfc/rfc8620)
- [WebDAV (RFC 4918)](https://www.rfc-editor.org/rfc/rfc4918)
- [Roam Research MCP tools](https://github.com/Roam-Research/roam-tools/blob/master/packages/core/src/tools.ts)
- [Anytype API v2 draft](https://github.com/anyproto/anytype-heart/blob/develop/core/api/APIV2.md)
