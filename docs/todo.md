# RemDo TODO

This ledger is RemDo's entry point for [tracked follow-up](documentation.md#target-behavior) and holds
cross-cutting temporary state.

Record code-local work in [tracked comments](../CONTRIBUTING.md#code-comments), long-horizon work in the owning
specification's [`Future`](documentation.md#future) section, and near-term work here or in a temporary
migration ledger linked from here. These locations and unresolved entries in
the [legacy backlog](legacy-backlog.md) form the tracking record. Record each item once.

Run `pnpm run todo:list` when selecting maintenance work or auditing follow-up;
inspect its candidate `TODO` and `FIXME` comments under the tracked-comment
convention.

Suppress review findings as already tracked only when the tracking record
covers the reported gap. Group related backlog items under short topic
headings; remove rejected or obsolete items and empty sections.

## Backlog

### Cross-server linking redesign

Redesign cross-server document access after the Django migration. Local
sharing stays supported. Decide source discovery/registration, independent
identities, consent scope, refresh/relink/unlink, private-instance
reachability, failure reporting, and cache isolation together. Preserve the
[multi-origin direction](principles.md#multi-origin-direction) without
committing to the previous OAuth topology.

Evaluate representing a connected server as a [note kind](specs/outliner/note-model.md#note-kinds) whose children expose
its documents. Coordinate that interaction model with [cross-source discovery](#cross-source-discovery).

The withdrawn Node backend, source adapters, projections, linking
implementation, and specification remain available in Git history as reference.
Their future redesign does not require maintaining an operational legacy
implementation.

### Cross-source discovery

- **Cross-document search.** Extend [discovery](principles.md#interaction-and-discovery) beyond one active document,
  including documents on connected servers. Settle query coverage, freshness,
  access changes, and unavailable sources before choosing direct document
  loading or a derived search index. Coordinate the UI, [note-link picker](specs/outliner/links.md#future), and
  [MCP](#claude-mcp-save-a-conversation-to-remdo) through shared SDK operations. Notebooks
  come first: Home and a notebook's document view list other notebooks' notes
  through [Read with a query](specs/outliner/note-operations.md#read-with-a-query). A notebook's view lists other
  notebooks' names and notes only with its own note results, so they stay
  hidden while its document can't be searched; list them alone then. Later, if
  wanted: recent notebooks for an empty query, fuzzy name matching, and
  searching other notebooks cached offline.
- **Unopened documents.** Settle host-owned acquisition of non-current documents,
  content retention, and offline availability under the [editor-session read boundary](specs/outliner/editor-session.md#state-and-observation).
  Reassess document-specific kinds
  against the [app metadata](architecture.md#app-metadata) and [offline inventory](architecture.md#future). The retired
  projection-backed implementation remains historical evidence. Once decided,
  align the [note model](specs/outliner/note-model.md), architecture, and links owners.
- **Notebook note search gaps.** [Read with a query](specs/outliner/note-operations.md#read-with-a-query)
  reads a date as its label in the form `5 Jan 2026`, where a document's own
  [search](specs/outliner/search.md#behavior) reads the label in the reader's
  locale, so a query on a date can match differently in each. A notebook
  whose document changes while it is read is left out of the matches without
  saying so. A match in a multi-file notebook's other documents shows no
  document or folder in its crumbs, since only a notebook's README opens in
  the app. Each keystroke sends a read; an aborted one still scans on the
  server.
- **Overlapping server inventories.** When server discovery can expose one
  document through several servers, decide how its canonical server parent is
  selected and how aggregate membership reports duplicate, partial, or
  unavailable coverage. Preserve the [single-parent and membership distinction](specs/outliner/note-model.md#invariants),
  global document identity, and each server's authorization boundary; the
  [account root](specs/outliner/note-model.md#note-kinds) does not establish a federation or authentication protocol.
- **External sources.** Test the [adapter direction](principles.md#multi-origin-direction) against calendar entries and
  email: find, address, link, and use their context while their content remains
  in its original source. Use concrete examples to settle identity, navigation,
  availability, and kind-specific capabilities before generalizing the SDK;
  connecting a source need not convert its content into an editable RemDo
  document. One shape to check with a read-only spike: each source kind's
  adapter offers read, list, search, subscribe and invoke, shaped like MCP
  resources and tools, and a source's fields are read-only named children.
  A calendar spike fit the note contract with no new availability state: an
  unreachable source is unavailable and a removed event is known absent. It
  stood alone as its own root, so a real connector still settles identity,
  navigation, and placement under the [account root](specs/outliner/note-model.md#note-kinds), whose children
  are notebooks.

### Document exposure

Design the mechanism for [exposing data through another source](specs/access/access-control.md#sources): a proxy
note in shared document B showing part of private document A, an aggregate over
A's notes, or a public profile built as an ordinary public document. Research on
2026-10-30 found that only source-authorized designs deliver this; references
checked against the viewer's own access, as in Notion and Confluence, cannot.
[BigQuery authorized views](https://docs.cloud.google.com/bigquery/docs/authorized-views) are the closest precedent.

- **Direction.** The exposing source's owner creates an exposure record, stored
  in the document registry and scoped to a note or subtree of it for one
  receiving source. Any source can expose data, including an account root. A
  proxy note stores only the record's identity.
- **Reads.** Each read checks the viewer against the receiving document and
  rechecks the record, including that its grantor still owns the exposing
  source. The server resolves a read-only projection from the record; no path
  accepts a client-supplied exposing note. Proxied content never enters the
  receiving document's Yjs state, where it would outlive revocation.
- **Derived data.** MCP, search, and aggregates read through the record and only
  over its scope. Titles, parents, counts, backlinks, and search hits of
  unexposed notes stay hidden. Revocation stops future reads, not existing
  copies, and the specification states this.
- **Open.** Proxy note design, live versus pinned content, audience choice per
  proxy, consent when the two documents have different owners, identities for
  exposed notes, moves out of the scope, whether a read reports that it resolved
  through the record rather than the viewer's own access, and
  [public audiences](specs/access/access-control.md#future).

### Sharing invitations

Research inviting an address that has no account on this server: sharing
records a pending invitation, the response no longer reveals whether the
address has an account, and an account that later signs in with that verified
address claims it. Google Docs visitor sharing, Notion guest invites, and
Outline invitations work this way. Hiding the account's existence there gains
privacy only if [email sign-in](specs/access/access-control.md#authenticated-app-access)
stops revealing it too. Until then, [notebook sharing](specs/access/access-control.md#notebook-sharing)
rejects such addresses and rate limits additions.

### Text format migration

Goal: every user's notes are documents in the [RemDo text format](format.md), kept in
[notebooks](specs/notebooks/store.md) with their history. People edit them live in the editor, and agents
and integrations change them as text through [note operations](specs/outliner/note-operations.md). Moving existing
editor documents loses no note, and afterwards nothing reads editor documents.

The work lands on the integration branch `feat/text-format`, since `main`
deploys to production:

- Topic branches merge into it through pull requests, and CI runs on those and
  on pushes to it.
- Each step deletes the editor-document code, tests and specification wording
  it replaces, except what the exporter (`src/headless/editor-export.ts`)
  imports, which moves beside it while its [stored cases](../tests/fixtures/editor-export/cases.json) keep passing.
- `main` takes dependency updates and fixes, merged into the branch regularly;
  editor work there pauses.
- [test.remdo.com](guides/production-deployment.md#deploy-to-the-test-sandbox) previews the branch. A local copy of production data may be
  handled only by people cleared to see users' notes, kept where Git can't
  track it and deleted afterwards; nothing from it lands in the repository or
  its tracking.
- A behavior-preserving step changes only tests or only production code.
  Mechanical changes, scripted with the command in the pull request, stay apart
  from logic changes.

Steps, in order:

1. **Note API.** Give the editor the [note operations](specs/outliner/note-operations.md)
   files already have, so the MCP server, the menu, the toolbars and later
   plugins act on notes alike. Python applies them to files and the browser to
   the open document's outline tree, which the menu's child list types already
   use; in order:
   1. `Notes` and note handles, routing each reference to the editor or the
      notes API, replacing the [editor session](specs/outliner/editor-session.md)'s
      kinds (its document root, editor note and collection); the menu, search
      and Home move onto them. Set content given as replacements needs the
      file's text, so it goes to the notes API, as does Ensure ID until the
      browser knows the notebook's other IDs: it would keep an ID another
      document shares.
   2. Indent, outdent, move up, move down and toggle checked as public
      commands over operations, with the toolbars and keymap moving onto them
      and the indentation, reordering and deletion specs reconciled. The
      editor's own structural operations diverge from note operations until
      then: a landing heading keeps its kind, a note landing without siblings
      takes its parent's marker, and a heading can land under a list item.
2. **Cutover.** Back up production, stop it, deploy, and check before writes
   reopen; until then a problem rolls back by restoring the backup and
   reverting `main`.
   - Edits not synced before cutover are lost.
   - The release's image first migrates a fresh copy of production, since the
     migration to notebooks runs the current code and models.
   - ChatGPT's submitted MCP tools keep their names and schemas, acting on
     notebooks, until a new package version retires them.
   - Then submit the [OpenAI plugin](specs/integrations/openai-plugin.md)'s
     0.2.0 package, whose review cases use only the note tools, after
     uploading its walkthrough to the manifest's review URL. Once OpenAI
     accepts it, remove the superseded tools, `published.py`, their
     compatibility guards and `list_children`'s `headings`, and rewrite the
     MCP instructions for notebooks.
3. **Migration removal.** The next release deletes the migration, the
   exporter and what it imports, editor documents' tables, and their admin,
   kept until then to check the cutover. Then rename the
   Django `workspaces` app, its models, tables and Python names to notebooks,
   and the Sentry event for refused room loads and saves, accepting that its
   issues regroup; the migration runs the live models, so they keep the old
   name until then.
4. **Tracking cleanup.** Fold into their owners or remove what this migration
   made obsolete in this record, the [legacy backlog](legacy-backlog.md) and the format's
   Follow-up, then delete this section.

Gaps:

- **Shapes a notebook file can't hold.** Until the Note API's commands,
  gestures can still put a heading under a list item, or a note right after a
  heading at that heading's level. The file then saves the nearest shape it
  holds, a list item or the heading's child, while the editor keeps showing
  what was typed and the source pane turns read-only.
- **Deleting a list before a restart.** Both appliers refuse deleting `a`
  from `1. a` followed by `1) b`: `b` keeps its restart at 1, which the file
  reads as no start once nothing numbered comes before it. Dropping that start
  would let the deletion apply.
- **Slow saves of large documents.** A live save that changes a 10,000-note
  document's text takes about 2 seconds of Python CPU in the hub's write path,
  mostly reading three texts: the room's, the file's and the edit's. Django's
  synchronous views run one at a time, so it holds up other users' requests
  (see Server capacity under load). Keeping each file version's parsed text, as
  its reading is kept, would skip the file's read; whether that cache is shared
  depends on how saves stop blocking each other, threads or processes.
- **Slow source reads in the browser.** The Markdown source pane reads the
  whole document on the main thread after each pause in typing: about 180 ms
  for 10,000 notes and 750 ms for 50,000. Choose how to keep typing responsive,
  such as reading off the main thread, under the Client performance contract.
- **Names with inline Markdown.** Both readers read `- a~~b~~c:: x` with the
  name `a~~b~~c` and keep it in the text as well, since a name's plain-text
  test doesn't count `~` as Markdown. That test should match the characters
  `markdown-it` turns into tokens, in both readers and their shared cases.
- **Indentation whitespace.** Python's reader, and the TypeScript reader
  matching it, measure indentation and blank lines with `str.strip`, which
  counts U+00A0, U+3000, U+0085 and U+001C to U+001F as space where Markdown
  counts only spaces and tabs, so a body line starting with one, or holding
  only U+0085, loses it. Python's writer's kept-spelling helpers share those
  rules and change with them.
- **Verbatim notes edited back to plain text.** When an edit leaves a
  verbatim note with no hard break, image, autolink or inline HTML, Python
  reads its text as Markdown runs, while the editor's Read still gives it as
  verbatim, so the tree doesn't read back as itself until the file's reading
  is applied.
- **U+FEFF in the test harness.** The JavaScript `markdown-it` that test
  documents parse with strips U+FEFF from paragraph edges, where Python's reader
  and the editor keep it as text, so a test document can't spell one there.
- **Partial room saves.** Outside development and tests, the editor's
  configuration only reports a load error, so a notebook room whose state
  doesn't load whole reads, and saves to its file, as what loaded.

After cutover:

- **Note layer.** `resolve(uri)` for `note:` across the account's notebooks.
  Until then an
  `@` note link in a notebook's document saves as an editor-document route
  rather than a `note:` link, and a link target without a scheme opens as
  `https://` plus the target rather than resolving against its document's file.
- **Repair from the tree.** A file can't hold an invalid outline, so invalid
  shapes arise only when Yjs merges concurrent edits to Lexical nodes. Spike
  repairing them as `$applyTree($readTree())`, the reader's reading of an odd
  shape defining the repair, in place of `$normalizeOutlineRoot`'s rules and
  the editor's load-time note ID repair, with tests on the reader and real
  concurrent edits. Measure its cost on every update that dirties the root,
  keep selection and fold state, and invert `$applyTree` normalizing first. The
  editor keeps at least one note as a view rule: an empty tree shows one empty
  note, and a lone empty note saves as an empty file.
- Show same-word and delete-versus-edit conflicts to the user.
- Move to `@lexical/y`, reseeding documents from text, once `@y/y` is final or
  its update corruption bug is fixed, `@lexical/y` ships in a Lexical release,
  reorder preservation lands (unmerged PR 9449), Hocuspocus supports Yjs 14 or a
  tested alias covers packaging, Redis and auth, and RemDo's collaboration suite
  and the randomized test pass. Under the V2 binding, an edit concurrent with a
  move can vanish or land on the wrong note, and a few concurrent test runs left
  invalid trees that normalization didn't repair; don't build fixes on V2.

### Post-Hocuspocus simplification proposals

Proposals from a read-only assessment of what the Hocuspocus migration leaves
over-general, given a full data reset with no migration or backward-compatibility
obligation. Each was filtered by whether it would exist in a from-scratch
Hocuspocus and Django design. They are candidates, not accepted work; resolve
each against its current owner before acting, and remove entries that assessment
rejects. Evidence and the rejected alternatives are recorded in
`.agent/post-ysweet-simplifications.md`.

Code items assume no contract change:

1. **Provider adapter.** The neutral provider-event vocabulary abstracts over
   a single provider. Narrow it only where the resulting bridge is clearer;
   preserve acknowledgement tracking and independent cache/network lifetimes.
2. **Repeated internal-service constants and helpers.** The container port pair
   is hard-coded in three places after its configuration helper lost its
   Y-Sweet job; three credential-injecting WebSocket subclasses differ only by
   header; and an origin-printing script spawns a runtime to echo a value its
   caller already exports.

Decisions requiring a contract owner's judgement:

1. **Encrypted local persistence.** The browser cache reimplements offline
   encryption that Y-Sweet previously supplied, as a hand-owned store combining
   AES-GCM, key-generation epochs, two lock mechanisms, cross-tab notification,
   and compaction. [Logout](specs/access/access-control.md#logout) requires both
   bounded local completion and cleared local Yjs data, and key deletion
   currently satisfies both. Replacing it with an established IndexedDB provider
   requires accepting that an undeletable database leaves readable data on the
   device, which is a [privacy-first](principles.md#non-negotiables) decision
   rather than cleanup. Decide the threat model before the implementation.
2. **Collaboration database access boundary.** Routing content load and store
   through Django costs a bespoke loopback HTTP client preserving the canonical
   host, paired constant-time secret checks, and gateway header stripping.
   Direct database access from the collaboration server would remove that
   plumbing but place credentials in a second writer, which the
   [architecture test](principles.md#architecture-test) disfavors. The narrower
   question is whether the canonical-host workaround still earns its place.
3. **Withdrawn federation vocabulary.** [Architecture](architecture.md) still
   presents source-server and multi-hub vocabulary as current architecture
   although its implementation, specifications, and tests were withdrawn. Trim
   it to the retained principle and let the [linking redesign](#cross-server-linking-redesign)
   introduce vocabulary when it lands. This is the doc prose only, not the
   redesign that entry tracks.

### Documentation

- **Format levels and repository Markdown.** Separate in the
  [text format](format.md) what RemDo reads (every CommonMark and GFM file),
  the [canonical spelling](format.md#canonical-spelling) tools write, and
  authoring guidelines for structure. Then align the repository's Markdown and
  its lint with the canonical spelling, including the format's lint follow-up.

### Performance

- **Client performance contract.** Turn the [interaction and discovery principles](principles.md#interaction-and-discovery)
  into measurable targets and evidence, including editing responsiveness,
  search opening, and query updates across representative document sizes and
  devices. Assess CPU and memory costs alongside user-visible latency. Reassess
  the existing non-collaboration Vitest benchmark's workloads, operations,
  metric, and runner, then establish a specification and align or replace the
  harness. Use the evidence to select bounded optimizations rather than
  presupposing an index, worker, or library.

  Include [addressed-note resolution](../src/client/editor/outline/note-traversal.ts), index maintenance after edits, and
  value/subtree reads as separate workloads. The shared-locator follow-up
  remains tracked at that implementation; distinguish loaded lookup from cold
  document acquisition.

- **Server capacity under load.** Measure a production image under a burst of
  concurrent [MCP](specs/integrations/mcp.md) saves alongside simulated editors:
  peak memory per process, CPU, and save latency across document sizes. Use the
  results to size the hosted instance and to decide whether to reduce
  whole-file saves or split the collaboration hub. Measure cold reads
  separately from note resolution and output serialization.

  Include concurrent sign-in, document saves, and authorize calls. Under ASGI,
  Django runs synchronous views one at a time on a single thread: four 0.4 s
  requests took 1.6 s, against 0.4 s unserialized, and the former gunicorn
  server ran four threads. This also serializes the collaboration host's
  authorization and storage callbacks; MCP database calls run on separate
  threads and are exempt.

### Operations

- **Durable collaboration acknowledgements.** [Synced](architecture.md#hydration-vs-sync) currently acknowledges
  receipt in the collaboration server before SQL persistence. The accepted crash
  window can lose acknowledged edits and grows during database outages. Design
  durable-save acknowledgements and their browser/logout semantics when stronger
  guarantees are required; headless hosts already report writes complete only
  after a committed persistence barrier.

### Claude MCP: save a conversation to RemDo

Goal: a Claude web custom connector that saves a conversation outline into a
RemDo document, minimal but useful for real work.

- **ChatGPT's published contract.** The ChatGPT plugin (submitted 2026-10-12)
  is approved and published, as the developer reported on 2026-11-04. Keep its
  MCP endpoint and authentication, its submitted tools' names, schemas,
  descriptions and annotations, and their result and error behavior working.
  On 2026-12-06 the developer approved prefixing each description with the
  note tool that supersedes it, so 0.2.0's reviewers reach the note tools.
  Under OpenAI's [continuous review](https://developers.openai.com/plugins/deploy/app-review), a
  new or changed tool waits for checks while the published definition stays
  live, and server-only changes that keep the published contract need no
  review. Retiring a submitted tool needs a new package version whose review
  test cases no longer name it. On notebooks their results change as the
  [MCP server](specs/integrations/mcp.md#tools) describes, and the
  `read_document` description's promise that opening a document makes its
  unlinked notes addressable no longer holds; retiring the tool removes it.
  [Production deploys from `main` after CI](guides/production-deployment.md#deploy-on-render), so check the contract before
  merging affected changes.
- **Claude submission set aside.** The Claude.ai submission (2026-09-28) still
  awaits review, with no known completion date. On 2026-12-04 the developer
  chose not to hold work for it, so its submitted surface may change; revisit
  it once RemDo is stable.
- **Submission baseline.** Obtain ChatGPT's saved submission-time tool
  definitions and detailed OAuth configuration where available, so a later
  change is compared with what was submitted rather than with the repository's
  [compatibility reference](#temporary-mcp-compatibility-guards). Assistant
  tool-selection cases remain live client checks.

- Expose [cross-document search](#cross-source-discovery) once server-side search spans a user's documents;
  searching a single document adds little over reading it whole.
- **Oversized upload regression coverage.** Django closing the connection before
  reading an over-limit body used to crash the Node writer. The fix in
  `src/platform/net/django-request.ts` was confirmed only against gunicorn;
  add deterministic coverage against the current ASGI service. Fakes and the
  Docker E2E path did not reproduce the original crash deterministically.
- **Very deep appends.** The published append schema allows 1,000 nested
  notes, but the [text format](format.md#note-model) holds 199 levels, so a
  deeper append is refused. The developer approved, on 2026-10-25, a temporary
  patch of the MCP SDK's JSON decoder in `backend/mcp_server/server.py`, whose
  parser stops near 100 nested notes; the patch now carries appends from there
  to the format's limit. Remove it when its focused regression passes without
  it, for example after an upstream fix.

#### Temporary MCP compatibility guards

Under [ChatGPT's published contract](#claude-mcp-save-a-conversation-to-remdo), run the package and endpoint checks before
changing the MCP implementation:

```sh
pnpm run test:unit plugins/openai/package.spec.ts
pnpm run test:collab tests/unit/collab/mcp-contract.collab.spec.ts tests/unit/collab/mcp.collab.spec.ts
```

The [package baseline](../plugins/openai/submitted-package-baseline.json) freezes the OpenAI 0.2.0 payload prepared for submission by
file name and content hash, including the shared icon; the published 0.1.1
payload's sources are at `5f83455f8`, and its submitted ZIP's SHA-256 is
`5eafeba8de7a9a845598a258e51e3fb3cc0f7df94f83c5e33e28e47f187bdfb7`. Tests
build temporary copies and compare their extracted contents; they neither
retain nor require the submitted ZIP, and ZIP compression and member order do
not affect the comparison.

The [runtime reference](../tests/fixtures/mcp/compatibility.json) records the complete `initialize` result and the published
tools' `tools/list` descriptors from its identified repository revision, with
the descriptions' approved `Superseded by` prefixes since; the checks require
those descriptors among the listed tools. It is not an exported submission-time
scan. HTTP assertions normalize only the fixture origin and preserve extension
fields that client SDK parsing could omit. The [workflow checks](../tests/unit/collab/mcp.collab.spec.ts) normalize generated
note IDs while preserving document identity and result text. The
[collaboration harness](specs/testing/test-harness.md#collaboration-tests) starts the current implementation. MCP assertions use
HTTP; account, persisted-state,
and concurrent-peer fixtures still use Django and Yjs.

After the compatibility freeze, remove the former Node MCP token-probe route
`/api/mcp/current-user` and retarget its tests. Python MCP resolves credentials
in-process; retain the existing public route until then.

Expected baselines are reviewed data, independent of the implementation being
tested. A failure requires assessing the public change against ChatGPT's
published contract; regenerating expectations does not establish
compatibility. The [live client walkthrough](specs/integrations/openai-plugin.md#review-walkthrough) separately checks assistant tool selection.

These cross-file guards are marked `Temporary compatibility freeze` at their
assertions. Review and migration completion trigger reassessment, not automatic
removal; an accepted interface change must still keep ChatGPT's published contract.

- **Submitted package.** Once OpenAI accepts 0.2.0, retire or replace the
  [package hash assertion](../plugins/openai/package.spec.ts) and [baseline](../plugins/openai/submitted-package-baseline.json) together. Keep general package-builder coverage.
- **MCP interface.** After the backend migration, reassess
  the published descriptor snapshot, error wording and stateless-transport
  assertions in the [HTTP checks](../tests/unit/collab/mcp-contract.collab.spec.ts). Retire obsolete literal comparisons and their
  [runtime reference](../tests/fixtures/mcp/compatibility.json) together, or update expectations for an accepted interface
  change; keep semantic protocol, authorization, access and persistence coverage.
- **Workflow accounts.** When the workflow checks are no longer frozen, replace
  their fixed-address accounts, including `mcp-owner@example.test`, with the
  isolated [account fixture](../tests/_support/account-fixture.ts) owner, recipient, and private document in the
  unshared-document check.
- **Cleanup.** Remove retired assertions' imports, fixture-only setup and local
  markers, and remove this section when no temporary guards remain. Keep
  semantic regression coverage; preserve provenance in Git history.


### Delegated access

- **Limit connected apps.** Let users limit what connected apps can access, for
  example per document from the share dialog. Until then, a connected app can
  use every operation the [MCP server](specs/integrations/mcp.md) exposes,
  including deleting notes once that is exposed.

### SDK

- **Shared note implementation.** The non-editor kinds use the
  [shared note implementation](dev/sdk.md#note-kinds); editor notes stay with their adapter.
  Avoid a runtime descriptor framework and a generic property API; add untyped
  properties only if user-defined types become a product feature.

- **Non-editor sources.** [Account roots](specs/outliner/note-model.md#definitions) have no SDK kind, and no
  consumer reads ownership yet. Use the [external-source examples](#cross-source-discovery) to
  test the same role for a scope such as a mailbox or calendar. Settle which
  account root owns an aggregate across servers, and the owner under the
  [no-login mode](specs/access/access-control.md#future). Additional runtime kinds remain undecided.

- **SDK API validation.** Evaluate query and app-resource reads in their own
  workflows, including Home and Sharing, using the [design principles and references](dev/sdk.md);
  the cache library does not settle the public SDK shape.

  Keep model and API choices open to revision throughout this SDK initiative.
  Revisit them when consumer evidence reveals friction or a better fit, and
  update the design guidance, affected behavior owners, and the executable
  [editor showcase](../src/note-sdk/note-sdk-showcase.spec.ts) with each
  changed decision. Before closing the SDK work, reconcile those artifacts with
  the final choices and explicitly track any remaining gaps. With account
  metadata gone, the name, parent, rename and delete of an editor session's
  document root have no source and read as unavailable; decide whether the
  root keeps them.
  Add external-source and saved-filter consumer examples when real host support
  exists.

- **Note-centered SDK consumer boundary.** The
  [editor session](specs/outliner/editor-session.md) now owns the first
  settled slice around the shared [note model](specs/outliner/note-model.md):
  addressed-note access and observation, observable action capabilities, and
  semantic operations. [Search](specs/outliner/search.md) requests results through
  the editor session. The [mobile toolbar](specs/outliner/mobile-toolbar.md) and [quick action menu](specs/outliner/menu.md) consume its
  capabilities and operations; editor bindings resolve menu targets to stable
  note identity.

  Use real consumers, including keymaps, to improve the SDK, not merely to
  migrate calls behind its existing API. Data access, queries, and observation
  are equally valid starting points when a consumer exposes a more important
  gap. Choose small slices by
  consumer value rather than a fixed PR sequence, following the
  [consumer API principles](principles.md#consumer-apis) and the open
  document's ownership boundaries. Preserve each operation's owning behavior
  while reconsidering the SDK shape.

  Keep resource reads aligned with the [app metadata](architecture.md#app-metadata) and choose tools
  against a concrete consumer and the [performance work](#performance). Coordinate
  resource-read changes with the [offline document-inventory follow-up](architecture.md#future), and
  non-current-document access and
  cross-document query/loading with the
  [cross-source discovery work](#cross-source-discovery).

  Success is a simple SDK surface for note access, observation, queries, and
  operations without adapter-specific semantic logic in consumers. Keep
  capabilities at their natural scope rather than forcing every operation onto
  one note. Do not preselect a generic action registry, flat API, final SDK or
  package name, plugin contribution framework, or second-adapter implementation.

  At the start and close of each slice, locate related entries across
  the [tracking record](#remdo-todo), the
  [legacy backlog](legacy-backlog.md), and relevant Git history. Treat them as
  informative evidence rather than requirements or a predetermined API, then
  migrate, rewrite, or remove them according to current owners and what remains
  useful.

### Outliner

- **Emoji replacement corrupts text.** Replacing 😀 with 😁 saves corrupted text
  to Yjs, because `simpleDiffWithCursor` in `@lexical/yjs` splits a surrogate
  pair. It was reproduced headlessly, not yet in a browser.

- **Touch and menu entry for note bodies.** [Body](specs/outliner/body.md#core-behavior)
  creation is reachable only through `Shift+Enter`, so touch devices cannot add
  a body at all, and iOS hardware keyboards can report `Enter` as
  `Shift+Enter` when auto-capitalization fires. Add an add/focus-body action to
  the [note menu](specs/outliner/menu.md) and the
  [mobile toolbar](specs/outliner/mobile-toolbar.md#actions) with the same
  add-or-focus semantics as the key gesture, and cover both surfaces.

- **Keyboard reference binding coverage.** The
  [keyboard reference](specs/outliner/keyboard-reference.md) is checked against
  the editor only for toggle checked and move up/down, whose chords it shares
  with the keymap. Cover the remaining entries, Lexical's built-in editing
  bindings and the other owners' keys, with checks that press what the
  reference shows.

### UX direction

These proposals guide the next UX slices; unresolved choices remain proposals
until accepted in their behavioral owners. Defer a command palette and action
menus on every breadcrumb until improving the existing surfaces leaves a
concrete unmet need.

- **Toolbar presentation preference.** Offer a mutually exclusive choice
  between the default [desktop toolbar](specs/outliner/desktop-toolbar.md) and the
  [floating formatting toolbar](specs/outliner/inline-formatting.md#floating-presence-and-placement).
  Reassess the retained floating presentation in that follow-up; formatting
  commands and keyboard shortcuts remain independent of the chosen surface.

- **Zoomed-note location header.** Complete the rich editable header and its
  applicable note, children, and view actions, preserving the
  [selection boundary](specs/outliner/location-header.md#structural-boundary). Validate keyboard access,
  leaf zoom, repeated heading-and-child edits, rich links, and selection-boundary
  discoverability before replacing the existing zoom-root row. Reconsider
  explicit inline Edit/Done only if those tasks expose a persistent problem; a
  rich-note draft modal is outside this work.

- **Session end while the app is open.** Decide what a mounted app shows when the
  server session expires or is revoked. Today the document listing keeps
  rendering its cached contents, then an alert offers a Retry that refetches
  against the ended session and fails again; the stale list stays clickable, and
  opening a document is what incidentally reaches the route loader's redirect.
  The alert now carries the failure's message, so an expired session reads
  differently from an unreachable server. Still to decide: whether an
  authentication failure gets its own surface with a route to sign-in rather than
  a Retry that cannot succeed, and whether that surface replaces the stale
  listing.

- **Link sharing.** Bearer-link issuance, resolution, regeneration, revocation,
  and invalid-link behavior are unbuilt. Define their behavior in
  [Access Scope](specs/access/access-control.md#access-scope) before implementing them. Direct-grant revocation is
  also unbuilt; consider it when extending sharing management.

- **Notebook deletion in open sessions.** [Notebook deletion](specs/access/access-control.md#notebook-deletion) sends the
  hub no notice for the deleted notebook's room, which it closes only when a
  later save fails. Devices keep their encrypted local copy, since local
  persistence has no per-document purge.

- **Contextual menus across desktop and touch.** Keep the [note menu](specs/outliner/menu.md) available
  on both, with discoverable keyboard entry and an easily reachable More action.
  Let the [touch toolbar](specs/outliner/mobile-toolbar.md) accelerate frequent editing actions; reassess whether
  reaching its menu should require horizontal scrolling. Align action names,
  availability, selection targets, and focus restoration across surfaces,
  following the [SDK capability work](#sdk) without adding a generic command system.

- **Home and document switching.** Undecided: recalling the previous document,
  which needs recency state, and a handoff from empty note search to document
  search.

### Tooling

- **Outline tree owner.** `src/headless/outline-tree` is production code the
  collaboration server, the editor and, through
  `src/client/editor/shell/outline-text.ts`, the app use, and the editor also
  uses `src/headless/text-format`; only fixture seeding still uses the rest of
  `src/headless`. Move both to their own boundaries element those three may
  import, drop the editor's headless import exception in
  `eslint.config.mts` and the shell re-export, and put `noteText` and
  `bodyText` in a module without Lexical.
- **Change-detector test cleanup.** After the
  [text format migration](#text-format-migration), audit the tests against the
  [coverage policy](dev/testing.md#coverage) and drop or simplify
  change-detector, duplicate, and setup-revalidating tests. Waiting avoids
  conflicts with that branch.
- **Dev runtime lifecycle flakes in CI.** `tests/unit/dev-runtime-lifecycle.spec.ts`
  fails intermittently on CI runners while passing locally. On 2026-12-05 the
  `pnpm run dev` restart in "cleans up after a terminal interrupt" didn't write
  its listener files within the 15-second poll, and "drains collaboration
  before Django" exited with an unexpected code on SIGTERM. Find what slows or
  reorders start-up and shutdown under CI load before changing the waits.
- **Upstream ast-grep project-config validation.** Contribute upstream support
  for rejecting unknown project-config keys or shipping version-matched schemas
  with `@ast-grep/cli`, then replace the repository-owned config validator with
  that upstream mechanism.
