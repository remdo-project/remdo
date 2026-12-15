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
the owner. If the only matching passage is a single link labeled with the
owner’s current title, show one clickable path. Use the referring note’s
path for a body link and its parent’s path when the link fills the title.
Keep the passage if the path is empty, ends in an untitled note or, for a
body link, ends in the owner’s title.

Opening a passage zooms to the referring note. Opening a clickable path
zooms to its last note. In both cases, focus the original link.
If the link has gone, refresh the collection. Returning restores the expanded
collection and focus to the entry if still available.
