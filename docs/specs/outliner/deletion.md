# Deletion

`Backspace` (Mac "Delete") and forward `Delete` act on text or notes according
to the caret and selection. Selection semantics are defined in
[Selection](./selection.md); when a merged note has a [body](./body.md), body resolution follows [Note merge](./body.md#note-merge).

## Caret and inline text selections

1. Inline text selection: `Backspace`/`Delete` remove only the highlighted characters.

2. Backspace at start of note (caret at column 0):
    1. If the note is the first note in [document order](./note-model.md#definitions):
       when it has no children, no content text, no body text and is not the
       document's only note, and the document's
       [title](./location-header.md#document-rename) is editable, delete it and
       move the caret to the end of the title, which comes before it. Otherwise
       **no-op**; caret stays put.
    2. Otherwise: use the [previous note](./note-model.md#definitions) in document order.
        1. If either note has no children and its
           [content text](./note-model.md#definitions) has length 0: delete it;
           caret lands at the boundary of the surviving note (end of the previous
           note when deleting the current note, start of the current note when
           deleting the previous note). No surrounding text is altered.
        2. Otherwise: delete the current note and append its text to the end of
           the previous note (spacing rule). Caret lands in the previous note at
           the start of the appended text, after any space the spacing rule
           inserts. If the current note has children, reparent them to the
           surviving note:
            1. If the previous note is the parent of the current note, the current
               note's children take the current note's position in that child list.
            2. Otherwise, append the current note's children as the last children
               of the previous note.
            Fold-state resolution for reparented children is defined by
            [Folding](./folding.md#core-behavior).
3. Forward `Delete` at end of note (caret at final character):
    1. If the current note has no children and its content text has length 0,
       delete it; focus follows the
       [structural-selection focus order](#structural-selection) below.
    2. Otherwise, use the [next note](./note-model.md#definitions) in document
       order. If no next note exists, forward `Delete` is a no-op.
    3. If both the current note and the next note have children: forward `Delete`
       is a **no-op**.
    4. Otherwise, apply the Backspace-at-start rules to the next note.
4. Middle of a note: `Backspace`/`Delete` behave like a plain text editor.

## Zoom boundary behavior (caret selection)

In a [subtree view](./zoom.md#visibility-and-editing-boundary), caret deletion
from the outline children keeps merges inside the [zoom boundary](./zoom.md#definitions):

1. Forward `Delete` at the end of a child is a no-op when the next note in
   document order is outside the zoom boundary.
2. For all other notes inside the zoom boundary, caret deletion uses the default
   rules above.

## Structural selection

1. Pressing `Backspace` or `Delete` removes the selected notes and all of their
   descendants.
2. Focus after deletion prioritizes: next sibling start → previous sibling end
   → parent end.
3. Undo/redo restores text and structure.

## Spacing rule for merges

1. When concatenating two notes' [content text](./note-model.md#definitions), insert exactly one space **iff**:
    1. the left text is non-empty and does not already end with whitespace; and
    2. the right text is non-empty and does not already start with whitespace.
2. Otherwise concatenate as-is to preserve intentional spacing or punctuation.

## Recovery

Deletion has no trash or soft-delete layer; undo and redo provide recovery.

## Future

- A brief affordance on collapsed parents when a no-op occurs, so users
  understand why nothing happened.
