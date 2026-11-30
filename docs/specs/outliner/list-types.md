# List types

[Editor notes](./note-model.md#note-kinds) support the outliner's markers,
checkboxes, their placement and conversion, and checked state, including target
resolution for checked-state changes.
[Selection states](./selection.md#selection-states) and [note ranges](./selection.md#note-ranges) are defined by Selection.

## Markers and checkboxes

Each [outline note](./note-model.md#note-kinds) has its own marker, as the
[text format](../../format.md) holds it.

- **Bullet:** shows a bullet.
- **Number:** shows its start when it has one, otherwise one more than the
  sibling before it when that sibling is numbered, otherwise 1.
- **Heading:** shows a bullet, with its text styled by its level.

Sibling notes other than headings read as one list type, and the top-level
notes as another:

- **Check list:** every one is a bullet with a checkbox; each shows its
  checkbox, open or checked.
- **Numbered list:** otherwise, when the first one is numbered.
- **Bulleted list:** otherwise.

A checked note in a numbered or bulleted list shows its text checked. The text
format writes a checked note with `[x]` and an open checkbox with `[ ]`; reading
it, siblings written as bullets that all carry one of them are a check list. A
note the document already holds keeps its own checkbox when written checked.

## Placement

A note lands where it is created, by `Enter`, a split, an append or a paste,
and where it moves under a new parent; reordering among the same siblings
changes nothing. In this section, siblings are outline notes other than
headings, and notes landing together are judged by the siblings that stay. A
landing outline note other than a heading takes:

- **Marker:** that of the sibling before it, otherwise after it, otherwise its
  parent's, without a start; under a heading or at the top level it is a
  bullet.
- **Checkbox:** an open one when its other siblings read as a check list, or,
  as a first child, when its parent's level does, its parent included.

A heading or body keeps its own kind wherever it lands, within what the
[text format](../../format.md) can hold.

## Type conversion

Setting a note's children to a list type acts on its children other than
headings; deeper notes keep theirs.

- **Check list:** each becomes a bullet with a checkbox.
- **Numbered or bulleted list:** each takes that marker, and its open checkbox
  goes; a number keeps its start.

Setting a list type that would change no child is a no-op.

## Checked state

A note is checked or unchecked, whatever its list type, and checking or
unchecking it changes only that. Checked state survives conversion, reload, and
collaboration. Bodies have no checked state.

Setting a note's checked state is recursive: the note and all of its
descendants take the same state.

A checked note reads as complete, whatever the state of its descendants. A
checked note whose descendants are not all checked additionally marks that its
subtree holds unfinished work, and every unchecked note under a checked one is
presented as unfinished work rather than as part of the completed note.

On a middle [split](./insertion.md#default-behavior-caret-selection), the
original leading note retains its checked state, the fresh trailing note starts
unchecked, and existing descendants retain their states.

### Toggling

Toggling sets a target's notes and all their descendants to one state:
unchecked when every one of them is already checked, otherwise checked.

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
