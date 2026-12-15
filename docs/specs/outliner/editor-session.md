# Editor session

An editor session is the adapter-neutral contract between consumers and
one [document](./note-model.md#note-kinds) open in the editor. It exposes the
notes the account reaches, [search](./search.md), action capabilities, and
semantic operations. The application host owns its
lifetime and exposes it only while the committed document is usable. Each
operation's behavioral owner retains its semantics. A disposed editor session
does not revive when a document is reopened; consumers use the host's current
editor session.

[SDK design](../../dev/sdk.md) owns contributor guidance and external design references.

## Notes

An editor session reads and changes the open document's notes through the
[note operations](./note-operations.md), by the
[references](./note-model.md#note-kinds) Read gives.

- **Open document:** the document and its notes, by their paths or
  `<notebook>_<id>` forms, are read and changed as the editor shows them,
  unsaved edits included, so a Read of them gives no version and a call stating
  expected versions is refused. A note the document lacks, another notebook's
  included, is refused as not found. A call applies as one local update, so
  undo never removes part of it, and resolves once reads reflect its change,
  which implies neither collaboration nor persistence. **Deterministic.**
- **Saved file:** a Read asking for content or with a query, and Set content and
  Ensure ID, need the notebook's file. The host saves the open document's
  edits, then the server's notes API serves them; when it can't save them, such
  as while collaboration is disconnected, they're refused as unavailable at
  once. A dry run of Ensure ID, or of Set content given content, applies to the
  document as the editor shows it and saves nothing; only replacements need the
  file's own spelling. **Deterministic.** Their changes reach the editor through
  collaboration, so a reference Ensure ID gives may be refused as not found
  until then.

While the document is unavailable, the open document refuses as unavailable.
While the editor is read-only, its notes offer only Read and calls are refused
as denied. A refused call changes nothing. A note handle's call also says
whether it changed anything.

An outline note's handle reads its [Backlinks](./backlinks.md) collection and the referring
notes from one document snapshot. Depth starts at the collection and defaults
to one. Deeper reads follow the referring notes' own children.

## Observation

A document subscription notifies when the document's notes, its availability,
or its editability may have changed; a selection change alone does not notify
it. A capability subscription notifies when action capabilities may have
changed. Notifications signal that state should be reread; reads and current
capabilities need no subscription.

Capability reads report current semantic eligibility for focus, selection,
or history. An ineligible action, missing target, or
unavailable document returns false; unexpected read failures propagate. A
capability result neither establishes target existence nor guarantees that a
later operation takes effect.

Each subscription is independent, can be released repeatedly, and may remain
active through unavailability or a failed read to observe recovery.
Notifications include changes in availability and read failures, even when
capability values remain false. Listeners may safely invoke editor-session
operations.

## Operations and ownership

The editor session also reaches the open document without a reference: the
document itself, and its notes by their IDs. Such a note's handle also folds it,
zooms the view to it, and toggles its checked state. None is a note operation,
so a call can't hold them, and only the open document's Read gives fold state.
The handle also says whether the viewer offers to fold the note, by the rule
[Folding](./folding.md) gives the focused note, so every surface offers it
alike.

- Setting a note's fold state applies whatever the view shows, per
  [Folding](./folding.md). It succeeds without change for a note without
  children or already so, and is refused as denied while the editor is
  read-only.
- Zoom shows the note's subtree, per [Zoom](./zoom.md), also while read-only.
- Toggling checks or unchecks the note's subtree as
  [toggling](./list-types.md#toggling) does at the moment it applies, and is
  refused as denied while the editor is read-only.
- All three refuse any other note: an ID the document lacks as not found, the
  document or a body as invalid.

Zooming out, folding the view to a level, and the focus, selection and history
operations are synchronous and no-op when ineligible.

Changing the document name leaves editor content unchanged.

A host without a viewer exposes the same editor session. Its focus, selection,
and history are empty and its view is the whole document, so their capability
reads return false and their synchronous operations no-op.

Adapters own framework and storage mechanics. Consumer surfaces own which
operations they offer and how they present and interact with them.
Editor bindings resolve row or selection context to stable note identity before
passing it to consumers.
