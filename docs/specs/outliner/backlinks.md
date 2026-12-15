# Backlinks

The [Backlinks collection](./note-model.md#collections) lists the outline notes that [link to its owner](./links.md).
The collection and its entries are read-only in this view.

## Membership

Backlinks cover only the [open document](./editor-session.md#notes), including unsaved edits,
[folded subtrees](./folding.md) and notes outside the [zoom boundary](./zoom.md#definitions).

List each referring note once in [document order](./note-model.md#definitions). A `note:` link or URL in
the note’s text or any of its [bodies](./body.md) counts when it resolves to the
owner’s [note identity](./note-ids.md#ids-in-notebooks), regardless of the label.

## In the outline

Hide empty collections. A nonempty collection follows the
[visibility rules for the owner’s direct children](./folding.md#core-behavior).
Show **Backlinks** and the number of referring notes at child depth, after
any leading body and before the first outline child.

The collection starts collapsed. Its [fold toggle](./folding.md#definitions) works by pointer or keyboard.
Expanding one collection collapses the previous one in the same outline view.
Expansion is local to the viewer and independent of saved folds.

The collection cannot be a [zoom target](./zoom.md#definitions) and does not make a leaf foldable.
The editing caret and [structural selection](./selection.md#selection-states) skip it and its entries.

Each entry shows the referring note’s [path](./note-model.md#definitions) and the passages that link to
the owner. Opening a passage goes to the matching text or body in that note.
If the link has gone, refresh the collection. Returning restores the expanded
collection and focus to the entry if still available.
