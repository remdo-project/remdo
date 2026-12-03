# Note operations

Note operations read and change the notes under an
[account root](./note-model.md#note-kinds) through one set of operations, following the
[unified operations principle](../../principles.md#consumer-apis). Editors,
agents and integrations use them alike.

## Operations

1. **Read** returns a note's text and, to a requested depth, its children, with
   each note's reference, kind and the operations it offers, and the version of
   every file read. A note at the depth limit reports whether it has children,
   except a document, so listing workspaces doesn't read their documents.
   When asked, it also returns a document's content.
   **Deterministic.**
2. **Insert** adds new notes under a parent: outline notes and bodies
   from a Markdown fragment nested as deep as needed, or workspaces, which may
   come with their document's content. In a document, the position is first,
   last, or before or after a sibling.
   **Deterministic.**
3. **Move** puts a note, with its children, under a new parent in the same
   workspace, at a position as for Insert. **Deterministic.**
4. **Delete** removes a note. A note with children is removed only when the
   operation says so, along with its children. **Deterministic.**
5. **Set text** changes a note's [text](./note-model.md#note-kinds) to read as
   given: a body keeps it as given, and an outline note takes the text format's
   [canonical spelling](../../format.md#canonical-spelling). **Deterministic.**
6. **Set content** changes a document's whole content.
   **Deterministic.**
7. **Ensure ID** returns a note's [ID](./note-ids.md#ids-in-workspaces),
   writing one into its document when the note has none. **Deterministic.**

Set text and Set content take the new value, or exact replacements applied in
order, each matching exactly once in the value left by the previous one,
whitespace included. Replacements apply only to text. **Deterministic.**

## Kinds

- **Account root:** Read, Insert.
- **Workspace:** Read, Delete, Set text.
- **Document:** Read, Insert, Set content, Ensure ID.
- **Outline note:** Read, Insert, Move, Delete, Set text, Ensure ID.
- **Body:** Read, Move, Delete, Set text.

An operation a kind doesn't offer is refused, and kinds this list doesn't name
offer none. Deleting a workspace follows its
[access rules](../access/access-control.md#sources), states no expected
content, and deletes the workspace's history with it.

## Calls

1. A call is an ordered list of operations within one
   [source](./note-model.md#sources), applied all or none, with a
   workspace's file changes as one [commit](../workspaces/store.md#commits).
   Insert acts within its parent's source and every other operation within its
   target's, so a source the call creates is changed only by a later call. A
   later operation can name a note an earlier one created. **Deterministic.**
2. A call states the expected content of every file it changes, as the store
   requires. Set text and Ensure ID on a note of a workspace's document may
   instead state an earlier version of the document that a Read of its notes,
   or a call changing it, returned in the last 7 days: the operation then
   applies to the document as it is when the note itself, apart from its
   children, reads as it did in that version, and is otherwise refused.
   **Deterministic.**
3. An operation is refused when its target path is taken, or when it would put
   a note somewhere the [text format](../../format.md) can't hold it, such as a
   heading under a deeper heading. **Deterministic.**
4. An operation changes only the notes it names. Every other note keeps its
   text, parent and place among its siblings, and gains or loses children only
   as the operation inserts, moves or deletes them. Set text changes only its
   target's text, and is refused when the new text would
   also add or remove a note, or change any note's kind, parent, position or
   ID. Set content can change a document's outline, but an ID it removes must
   belong to a note an earlier Delete in the call removed. **Deterministic.**
5. A refused call names the failing operation and why, and returns the current
   versions of the files involved. A successful one returns each operation's
   result, the new references and the new versions. **Deterministic.**
6. A dry run returns a reviewable description of the change and changes
   nothing. **Deterministic.**
7. A call that changes nothing succeeds without a revision. Insert, Set text
   and Set content that would change nothing are refused. **Deterministic.**

## Future

- **Multi-file workspaces:** Insert, Move, Delete and Set text of folders,
  documents and plain files in a workspace, a folder's operations stating the
  version of its [listing](../workspaces/store.md#reads), Set content of
  plain files, and a cache row for each document, so its notes' temporary
  references hold across calls as the README's do.
- **Change review:** a note-level diff of an agent's changes, with per-hunk
  revert.

## References

- [JMAP core (RFC 8620)](https://www.rfc-editor.org/rfc/rfc8620)
- [WebDAV (RFC 4918)](https://www.rfc-editor.org/rfc/rfc4918)
- [Roam Research MCP tools](https://github.com/Roam-Research/roam-tools/blob/master/packages/core/src/tools.ts)
- [Anytype API v2 draft](https://github.com/anyproto/anytype-heart/blob/develop/core/api/APIV2.md)
