# Note model

RemDo models notes independently of editors and storage, with shared structure,
owned data, kinds, and structural terms. Editors and storage are adapters that
preserve this model.

## Notes

A **note** exposes content to adapters and participates in ordered containment
structure.

- **Structure** is the note's parent, its position among that parent's
  children, and how its children are listed.
- **Content** is the payload a note exposes to adapters; the model treats it as
  opaque data.
- **Props** are additional attributes that do not affect structure.

## Invariants

Adapters preserve these guarantees whenever they create, import, or export notes:

- Addressability is kind-specific. An editor note or a [body](./body.md) carries a unique
  [`noteId`](./note-ids.md) within its tree. A [document](#note-kinds)'s
  [`docId`](../../architecture.md#document-identity) is its notebook's ID, apart
  from the [ID](./note-ids.md#ids-in-notebooks) the document itself may hold.
- A contained note has exactly one canonical parent, independent of the route
  used to reach it. Its parent lists it among its children.
- A parent read identifies the current parent, or returns null for a known
  structural root. Reparenting a note does not retarget a previously returned
  parent reference.
- A document open in the editor always contains at least one editor note. An operation
  that would remove the final editor note leaves an empty editor note instead.
- A parent owns its contained children's order, so changing sibling order does
  not mutate the child notes.
- Content does not alter a note's structural position.

## Definitions

- **Account root:** the [source](#sources) owned by one account and backed by its
  account record, listing the sources the account can access.
- **Document order:** the depth-first, pre-order traversal of editor notes in
  the structural tree.
- **Previous note / next note:** adjacent editor notes in document order. View
  filters such as [zoom](./zoom.md) and [folding](./folding.md) can hide notes without changing that order.
- **Content text:** a note's own text. An editor note's content text contains no
  hard line breaks.
- **Empty note:** an editor note whose content text is empty after trimming
  whitespace. Its body is separate and does not affect this state.
- **Empty leaf note:** an empty note with no children.
- **Document root note:** the document itself. Its content text is the document
  name. In the editor, it is not directly selectable and has a Content
  collection note as its child, which owns the top-level editor notes.
- **Subtree:** a note and all its descendants. Structural moves preserve
  subtrees as indivisible units.
- **Note path:** the ordered chain of editor notes from a top-level note through
  a note's ancestors to the note itself. The document root and collection notes
  are not part of a note path.

## Collections

A collection is a note kind that lists ordered notes through the shared
`getChildren()` read and resolves a listed note by identity through `getById()`,
returning null when it is known absent. A collection can compute its children
without changing their parents. The collection determines listing order.
Unavailable contents produce the
[unavailable-note error](./editor-session.md#state-and-observation) rather than an empty list.

Listing a note does not imply ownership or support for insertion, reordering, or
deletion. Structural operations follow containment; recursive navigation handles
repeated notes and cycles. The visited route belongs to caller state and need
not follow canonical ancestry.

## Sources

A **source** is a note whose [subtree](#definitions), down to the next source,
follows its own [authorization policy](../access/access-control.md#sources),
independently of where its data is stored. A server hosts each source, and an
adapter implements its kind.

- Sources nest. The [account root](#definitions) is the top source of an
  account's tree.
- Account roots and [notebooks](#note-kinds) are sources.
- A [call](./note-operations.md#calls) stays within one source, and a note's
  [reference](./note-ids.md#ids-in-notebooks) takes the form its source's kind
  defines.

## Note kinds

Every note has a kind. Kinds share structure, content, and props but differ in
the capabilities they expose, including whether they are addressable, can own
children, or can be [selected structurally](./selection.md). Each kind's owner
defines its additional capabilities.

An account's root, its [notebooks](../notebooks/store.md) and their documents
form a tree of notes of the kinds below, which share the
[note operations](./note-operations.md). A kind's text is the
[content](#notes) it shows, which only
[Set text](./note-operations.md#operations) changes; other operations change
its [structure](#notes) and [props](#notes), such as being checked. A
document's file spells all three in Markdown.

- **Account root:** the signed-in account's [account root](#definitions). Its
  children include the account's notebooks, ordered by name. Its text is the
  account's email address.
- **Notebook:** the [source](#sources) of every note in it. Its one child is
  its document, `README.md`, which reads as an empty document while the file is
  missing; the first change creates it. Its text is its name, independent of
  the file's.
- **Document:** a `.md` file read as an outline in the
  [RemDo text format](../../format.md). Its children are its bodies and
  outline notes. Its text is its file name without `.md`.
- **Outline note:** a heading or list item of a document. Its children are its
  bodies and outline notes. Its text is its name and inline text, without its
  marker, its checkbox or the strikethrough that
  [checks](./list-types.md#checked-state) it, in the text format's
  [canonical spelling](../../format.md#canonical-spelling).
- **Body:** other Markdown in a document. It has no children. Its text is its
  Markdown in canonical spelling: its paragraphs without soft line wraps, and
  the Markdown between them as written.

Changing a note's text never changes its kind or structure.

A reference is a string that Read returns for every note and callers pass back
unchanged; [Note IDs](./note-ids.md#ids-in-notebooks) spells its forms. An
ID reference survives renames and moves; a path reference names whatever is at
that path. Read returns a note's ID reference when it has an ID.
**Deterministic.**

## Future

- **Multi-file notebooks:** folders, plain files and several documents in one
  notebook, listed as the notebook's children by name, with a listing in
  place of a missing `README.md`. Renaming a file rewrites the links to it, and
  a check reports broken links. Documents then no longer share their
  notebook's [docId](../../architecture.md#document-identity).
