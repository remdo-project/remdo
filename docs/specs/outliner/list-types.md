# List types

[Outline notes](./note-model.md#note-kinds) support the outliner's markers,
checkboxes, their placement and conversion, and checked state, including target
resolution for checked-state changes.
[Selection states](./selection.md#selection-states) and [note ranges](./selection.md#note-ranges) are defined by Selection.

## Markers and checkboxes

Each [outline note](./note-model.md#note-kinds) has its own marker and
optional checkbox, as the [text format](../../format.md) holds them.

- **Bullet:** shows a bullet.
- **Number:** shows its start when it has one, otherwise one more than the
  sibling before it when that sibling is numbered, otherwise 1.
- **Heading:** shows a bullet, with its text styled by its level. A heading's
  level is one more than its parent heading's, or 1 under a document.
- **Checkbox:** shows after the marker, checked when the note is.

Sibling outline notes read as one list type, and the top-level notes as
another:

- **Check list:** every one is a bullet with a checkbox.
- **Headings:** otherwise, when the first one is a heading.
- **Numbered list:** otherwise, when the first one is numbered.
- **Bulleted list:** otherwise.

A file can give siblings markers that read as no one list type, or headings
other levels; they read as written.

## Placement

A note lands where it is created, by `Enter`, a split, an append, a paste or
an [insert](./note-operations.md#operations), and where it moves under a new
parent; reordering among the same siblings changes nothing. In this section,
siblings are outline notes, and notes landing together are judged by the
siblings that stay. A landing outline note takes the marker and checkbox of
the sibling before it, otherwise after it, without a number's start; with no
sibling it keeps its own. A landing heading, and each heading under it, takes
the level its place gives.

A body keeps its kind wherever it lands. A landing the
[text format](../../format.md) can't hold, such as a heading under a list item,
is refused.

## Type conversion

Setting a note's children to a list type acts on its outline children;
deeper notes keep theirs, apart from the levels of headings under a child that
becomes a heading.

- **Check list:** each becomes a bullet with a checkbox.
- **Headings:** each becomes a heading at the level its place gives, without a
  checkbox.
- **Numbered or bulleted list:** each takes that marker without a checkbox; a
  number keeps its start.

Setting a list type that would change no child changes nothing. A conversion
the text format can't hold, such as headings with headings under them becoming
list items, is refused.

## Checked state

A note is checked or unchecked, whatever its list type. Setting checked state
changes only completion, apart from the viewer's [fold on completion](#toggling).
Checked state survives conversion, reload, and
collaboration, as far as the [text format](../../format.md#note-model) holds
it; an operation that would leave a checked note with neither a checkbox nor
text to strike through is refused. Bodies have no checked state.

Setting a note's checked state is recursive: the note and all of its
descendants take the same state. A target whose change is refused keeps its
state while the other targets change.

A checked note reads as complete, whatever the state of its descendants. A
checked note whose descendants are not all checked additionally marks that its
subtree holds unfinished work, and every unchecked note under a checked one is
presented as unfinished work rather than as part of the completed note.

On a middle [split](./insertion.md#default-behavior-caret-selection), the
original leading note retains its checked state, the fresh trailing note starts
unchecked, and existing descendants retain their states.

### Toggling

Toggling checks the targets' notes and all their descendants, and unchecks
them instead when checking would change none of them, as when every one is
already checked. When a viewer completes a target's subtree, the same edit
[folds](./folding.md#core-behavior) that target if it is foldable. Unchecking preserves the fold layout.

[A caret or inline text selection](./selection.md#selection-states) in an [outline selection region](./selection.md#selection-states) targets the editor
note owning the region; [Body](./body.md#selection-and-structural-targeting) owns the mapping from a
body selection region to its editor note. A note's checkbox targets the
clicked note while that note is outside any
[structural selection](./selection.md#selection-states). A structural selection
— including a checkbox click on a note inside it — targets its
[selected note range](./selection.md#note-ranges). Other surfaces — the [note
menu](./menu.md), [desktop editing toolbar](./desktop-toolbar.md), and [mobile action toolbar](./mobile-toolbar.md) — supply
their own targets, as their contracts define.

### Keyboard command

`Cmd+Enter` on macOS and `Ctrl+Enter` on Windows and Linux toggle checked state
for the current target.
