# Location header

The location header identifies the current destination above its contents. It is
present on [Home](./home.md) and in every document view, separately from ancestor
[breadcrumb navigation](./zoom.md#breadcrumbs).

## Content

The header presents the current location as the page heading. Its content and
editing depend on the location:

- Home displays the read-only heading **Home**.
- A [document root](./note-model.md#definitions) displays its own text as the document name and offers
  [inline rename](#document-rename) when the user can rename it.
  A notebook's document takes its [notebook's](./note-model.md#note-kinds)
  text as its name, and Rename changes the notebook's text.
- A zoomed [editor note](./note-model.md#note-kinds) displays its own rich content as an editable heading. It
  supports the same inline content as any editor note, including
  [inline formatting](./inline-formatting.md) and [note links](./links.md). Edits apply in place through ordinary document
  editing, without a separate draft or submit step.

Editable content and heading semantics remain separately exposed to assistive technology.

## Actions

A document view's header has a [quick action menu](./menu.md) button. Home actions follow [Home](./home.md#document-actions).

A notebook's document view adds the icon-only [Markdown source](./markdown-source.md#opening) toggle.

A notebook's document toolbar adds an icon-only **Share** control after status
and the [keyboard reference](./keyboard-reference.md) when present. It opens the
notebook's [sharing surface](../access/access-control.md#notebook-sharing) at every zoom level. Closing restores
focus to its invoking control, or the current location heading when the
control is gone.

The Share icon uses outlined connections for private notebooks and filled,
accented connections when other people have access. Its tooltip and accessible
name distinguish **Private**, **Shared by you** with a count of the owner and
members, that anyone with the link can view, or both, and **Shared with you**
with editing access. The location heading carries no sharing badge.

## Document rename

Rename follows [Sources](../access/access-control.md#sources) and changes only the document name.

- **In the document.** A click or tap places the caret at that point in the
  single-line title. Keyboard activation selects the whole name.
  Hover shows a text cursor, keyboard focus underlines the title, and editing
  uses the ordinary text caret and selection without a field outline in
  standard colors.
  Clicking away or pressing `Tab` saves and preserves the chosen focus and
  caret. `Enter` saves and `Escape` discards the draft, returning focus to the
  invoking control. During input-method composition, these keys belong to the
  input method. An invalid or failed inline edit also offers **Discard**.
- **On Home.** **Rename…** opens a dialog with the current name selected.
  **Rename** or `Enter` submits. **Cancel**, `Escape`, or dismissal discards the
  draft unless submission is pending. Closing follows the
  [menu's focus restoration](./menu.md#behavior) and preserves the browsing position.
- **Draft and validation.** Edits stay local until submission. Remote changes
  leave the draft intact. Submission trims leading and trailing whitespace,
  preserves interior whitespace, and rejects an empty result with an inline
  error. Names need not be unique. Finishing with the opening name closes
  without a write.
- **Commit.** The server that owns the document accepts one complete name per
  submission. While pending, editing and repeat submission are blocked. Failure
  retains the draft and offers an explicit retry. An unavailable server does
  not queue the rename. Concurrent renames resolve to the last server-accepted
  name. Users with access see it in document views and lists after
  synchronization.

## Structural boundary

The header is visually distinct from editor-note rows and is not one of them.
It cannot be folded, indented, outdented, reordered, structurally deleted, or
selected structurally, and structural commands do not target it. Selection
extension cannot cross from the header, its owned body, or the child outline
into either of the other two; it stops at that boundary. Within the child
outline, [whole-note snapping](./selection.md#whole-note-snapping) applies.

## Editor-note editing

In a zoomed editor note's editable heading, `Enter` creates an empty first child
and moves the caret into it. `Backspace` at the start is a no-op.

An owned [body](./body.md) appears between the header and its children and follows the
body contract for creation, focus, and navigation.
