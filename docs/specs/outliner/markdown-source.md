# Markdown source

The Markdown source pane shows a workspace's document as its file in the
[RemDo text format](../../format.md), beside the outline, and keeps the two in
step both ways. Every note, [bodies](./body.md) included, stays fully editable
in the outline without it.

## Opening

1. A workspace document's [location header](./location-header.md#actions) has
   an icon-only **Markdown source** toggle that opens and closes the pane. The
   pane sits beside the outline, or below it on narrow screens. Editor
   documents have no pane.
2. The pane holds the whole document. [Zooming](./zoom.md) into a note hides
   it until the view returns to the document, and
   [Search Mode](./search.md#definitions) hides it with the outline.
3. Until the source editor is ready, the pane says so; if it fails to load,
   the pane says so and asks for a page reload.
4. Closing the pane applies source typed since the last apply, unless that
   apply is refused or fails.

## Following the outline

1. After a pause in outline edits, the pane shows the outline
   [written](../../architecture.md#outline-tree) as an edit of the text it
   shows. **Deterministic.**
2. Source typed since the last apply stays in the pane until it applies; an
   outline edit doesn't overwrite it, and the pane shows it after the apply.
3. While the written text doesn't read back as the outline, as with a note
   nested past the depth the format reads, the pane is read-only and says so.
   A note's text the format spells its own way, such as a trailing space,
   reads back as that note's. **Deterministic.**
4. If the file can't be loaded, the pane says so, and the next pause in
   outline edits retries.

## Editing the source

1. After a pause in typing, the outline takes the notes the source reads as,
   and the document's room saves them to the file. **Deterministic.**
2. A note the edited source continues, as [Track](../../architecture.md#outline-tree)
   defines, remains the same outline note rather than being recreated, so it
   keeps its fold state. **Deterministic.**
3. Applying the source merges it with outline changes others made since the
   pane last followed the outline, as two editors' concurrent edits merge, so
   their edits, moves, inserts and deletes are kept. **Deterministic.**
4. An edit that removes a written [note ID](./note-ids.md) isn't applied: the
   pane names the ID and waits until the ID is restored in the source or the
   note is deleted in the outline. **Deterministic.**
5. The caret stays in the source while the outline changes.
6. Undo in the pane undoes source edits, and the outline follows; the pane's
   updates from the outline aren't undo steps.
7. If the source can't be read or a request fails, the outline is unchanged
   and the pane's status shows the failure until the next apply succeeds; the
   next pause in typing retries.

## Display

The source shows line numbers and Markdown syntax highlighting, wraps long
lines, and indents by four spaces.
