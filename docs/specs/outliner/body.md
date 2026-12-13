# Note body

A **body** is an optional rich-text region owned by an
[editor note](./note-model.md#note-kinds) and displayed below its [content text](./note-model.md#definitions). It has its own content, selection,
navigation, lifecycle, and merge behavior.

## Core behavior

1. **Add gesture.** `Shift+Enter` on a note adds a body below that note's content
   and moves the caret into it. If the note already has a body, the gesture moves
   the caret to the end of the existing body instead of adding another, so typing
   continues that body rather than fusing onto its front. The
   gesture applies to a [caret or inline text selection](./selection.md#selection-states) in the note's
   content and leaves that content text unchanged.
2. **Ownership.** A body belongs to one note, which may hold several, each
   shown in its place among the note's children; the add gesture continues the
   first. Bodies that come to sit next to each other join into the first: each
   later text follows as a new paragraph, and an empty body adds nothing. A
   document's front matter stays a body of its own.
   Bodies travel with their note through indent/outdent, reorder, structural
   delete, and [clipboard](./clipboard.md) copy/cut/paste; a body sitting
   between notes that indent, outdent or reorder stays with its own note. A middle
   [split](./insertion.md#default-behavior-caret-selection) transfers them
   to the fresh note holding the trailing text.
3. **Visually distinct.** A body renders set apart from the note's content. If
   its owning note is [checked](./list-types.md#checked-state), the body text is crossed out with the note.
4. **Visibility follows the note.** A body is displayed exactly when its owning
   note is displayed. [Folding](./folding.md) a note hides its descendants, so a
   descendant's body hides with it, while the folded note keeps its own body.
   A body outside the current [zoom boundary](./zoom.md#definitions) is hidden
   with its note. A body is never independently collapsed.
5. **Inline content.** A body's paragraphs support the same inline content as
   note content — [inline formatting](./inline-formatting.md) and `@` note
   links (see [Links](./links.md)). The Markdown between its paragraphs, such
   as tables and code fences, is source shown as written, which inline
   formatting does not apply to.

## Selection and structural targeting

For [selection](./selection.md), a note's content and its body are distinct [selection regions](./selection.md#selection-states):

- An inline text selection lives within exactly one selection region — one
  note's content, or one body.
- A selection spanning a note's content and its own body is structural, limited
  to that single note (a note is never selected structurally without its body).
  When the body belongs to the current view location, selection extension
  follows [Location header](./location-header.md#structural-boundary) instead.
- Any selection crossing two notes — including one with an endpoint inside a
  body — is structural and snaps to whole notes (see [Selection](./selection.md)).
- The ladder never selects a body's text by itself.

For commands that act on a note, a caret or inline text selection inside a body
targets its owning editor note. For example,
[indent](./indentation.md#indent) targets the whole note, not the body text alone.

## Clipboard

- Pasting into a body edits that body without structurally replacing its owning
  note.
- A single copied or cut note contributes its rich inline label content; its
  body and sub-notes are not inserted.
- Multiple copied or cut notes contribute their line-separated plain-text
  clipboard representation.
- Note structure is never inserted into a body.

## Navigation

Within a body, keys behave as follows:

1. **Arrows are one-way.** Caret arrow navigation never enters a body from
   outside: it is transparent to vertical movement, which lands exactly where it
   would if the body were not there (the next or previous note in
   [document order](./note-model.md#definitions)). But once the caret is inside
   a body, any arrow that crosses a boundary leaves it. The only ways into a
   body are the add/focus gesture and clicking. In a document holding no note,
   `ArrowDown` on the last line of its last body adds an empty first note and
   moves the caret into it.
2. **`Enter` inserts a line break.** Inside a body, `Enter` adds a newline (the
   body is multi-line), rather than creating a note as it does in note content.
3. **`Cmd/Ctrl+A` is local.** Inside a body it selects that body's text only and
   never advances the [selection ladder](./selection.md#the-selection-ladder).
4. **`Esc` leaves the body.** Inside a body it returns the caret to the end of
   the owning note's content — the deliberate way out, since arrows only leave
   across a boundary. `Shift+Enter` does the same, so the add gesture's key
   moves between a note and its body. A pending [structural selection](./selection.md#selection-states)
   collapses first.

## Lifecycle

1. **Created empty.** `Shift+Enter` commits the body immediately; an empty body
   is kept.
2. **Deleted when empty.** `Backspace` or `Delete` on an empty body removes it
   and returns the caret to its note. Emptying a body's last character only
   empties it — the next `Backspace`/`Delete` removes it.
3. **Select-all delete.** Selecting all of a body's text and pressing
   `Delete`/`Backspace` removes the body in one step.
4. **Undo restores it.** Undoing a body deletion restores the body and its text
   as a single step.

`Backspace` at the start of a non-empty body is a no-op.

## Note merge

When two notes merge into one (see [Deletion](./deletion.md) for when a
`Backspace`/`Delete` joins notes), their bodies resolve by count:

1. **Neither has a body.** The notes merge as usual.
2. **Exactly one has bodies.** The merge proceeds and the surviving note ends up
   with those bodies.
3. **Both have bodies.** The merge proceeds and the surviving note's first body
   joins all their texts in document order, as bodies that meet join. A merge
   never silently discards body text, and undo restores both notes and their
   bodies as a single step.
