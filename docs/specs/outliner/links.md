# Links

RemDo-owned note links preserve stable note identity and remain distinct from
generic external links. In a workspace's document, a note link is a `note:`
link as the [text format](../../format.md) spells it, resolved as
[Note IDs](./note-ids.md#ids-in-workspaces) defines.

## Definitions

1. **Runtime editor state:** the in-memory Lexical node state used by editor
   behavior and rendering.
2. **Persisted JSON state:** the JSON document shape written to/read from
   long-lived storage boundaries, and built from Markdown fixtures.
3. **Clipboard payload:** transient copy/cut payload (`application/x-lexical-editor`)
   exchanged between editor contexts.
4. **Collaboration state:** shared runtime state (for example Yjs-backed) that
   must behave like runtime editor state while synced.
5. **`docId`:** the note-link field carrying the target document's canonical
   [document identity](../../architecture.md#document-identity).
6. **`noteId`:** the note-link field carrying the target note's [noteId](./note-ids.md#definitions).

## Core behavior

1. RemDo-owned links target stable note identity (`docId` + `noteId`), not the
   visible link text.
2. Generic URL links do not use RemDo note-link semantics; they use normal
   Lexical link behavior, including generic URL autolinking.
3. RemDo classification runs before generic link handling so RemDo-owned note
   refs keep note-link identity/clipboard behavior instead of degrading into
   plain URL links.
4. Links are created inline through `@`, an inline trigger character; its
   open/close/confirm lifecycle is the shared one in
   [Editor popups](./popups.md). The note-link spec defines only what differs.
5. The query is the text after `@` in the [pinned span](./popups.md#shared-editor-popup-contract), length minimum 0, so
   results may appear immediately. Whitespace is allowed in the query.
6. On insertion, note-link display text is copied once from the target note
   title and then stored locally; later target renames do not update it.
7. Note-link clicks use native `href` navigation semantics and route handling.
8. Pasting a RemDo-owned plain-text note URL inserts a
   note-link node. When the target is in the active document, inserted
   link text copies the target note title; otherwise it uses the pasted URL string.
9. Typing a URL — including a same-origin RemDo note URL — uses Lexical generic
   link behavior; the note-link upgrade applies only to paste.
10. A link keeps its target as written. An `http:` or `https:` address, or a
    target without a scheme, opens in a new tab; `mailto:`, `tel:` and `sms:`
    open in place; any other scheme, such as `javascript:` or `note:`, renders
    inert.
11. URLs that merely resemble RemDo note routes but are not classified by
    RemDo as owned note refs remain generic external links.
12. Clipboard payloads (copy/cut) must include explicit `docId` for every
   note link so cross-context paste has complete target identity.
13. Cross-document pastes preserve source-target link identity; note links
    are not retargeted to the destination document.
14. [Splitting](./insertion.md#default-behavior-caret-selection) inside a note
    link or generic link preserves the same target and link attributes on both
    fragments.

## Identity Representation Boundaries

1. Runtime editor state keeps note links fully qualified (`docId` + `noteId`).
2. Persisted JSON state must omit `docId` when a link targets the active
   document. This keeps document identity host-owned rather than embedded as
   canonical content state.
3. At persisted->runtime boundaries (load/import), hosts must rehydrate missing
   same-document link `docId` values from the active `documentId` before
   parsing/applying state into the editor runtime.
4. Cross-document links keep explicit `docId` values unchanged across save/load.
5. Note/document identity ownership rules remain defined in [Note IDs](./note-ids.md).

## Query and ranking

1. Search scope is the whole active document, including in a [subtree view](./zoom.md#visibility-and-editing-boundary).
2. Filtering uses the same path-token matching as document search (defined in [Search](./search.md#behavior)).
3. When present, the [focus note](./selection.md#selection-states) is excluded
   from results (self-links are out of scope).
4. Picker rows show the minimal ancestor context needed to disambiguate duplicate
   titles in the current result set.
5. If results are still visually identical after full ancestor context, they
   remain untied and are shown in [document order](./note-model.md#definitions).
6. No-match state is a single non-selectable `No results...` row.
7. Creating new notes from the picker is out of scope.

## Picker interaction

The `@` picker is the type-to-filter specialization of the shared
[Editor popups](./popups.md) contract, and its typed query is the pinned span's editable text.
Navigation, confirmation, and dismissal are the shared lifecycle; note-link specifics:

1. The initial active option is the first result in document order.
2. `Enter` or a primary-button click commits the active option; `Tab` does not
   commit — it closes the picker and falls through to indent.
3. On the no-match state (the `No results...` row, with no active option),
   `Enter` closes the picker and leaves the typed `@query` as ordinary text — it
   neither inserts a link nor a newline.
4. Confirming inserts a note-link node (`docId` + `noteId`) whose display text is
   the target note title, plus a trailing space.

## Future

- Backlinks as part of the note-link model.
- Cross-document discovery and insertion in the `@` picker.
- Fuzzy picker matching and frecency-aware ranking influenced by zoom context.
- Rename-aware display text, including title mirroring unless customized.
- Floating controls and overlays that never block pointer hit-testing for
  inline links.
- Cross-document link validation, previews, and authoring ergonomics beyond
  identity correctness.
