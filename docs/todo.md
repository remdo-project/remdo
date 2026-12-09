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

[Architecture](architecture.md) still presents the withdrawn design's
source-server and multi-hub vocabulary as current. Replace it with the
redesign's vocabulary when the redesign lands.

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

### Sharing and delegated access

One model covers people, connected apps, access tokens, and links:
each grant names a notebook scope and a role, **Can view** or **Can edit**, and
is capped by its grantor's current access when checked. A stored grant is never
rewritten when that access changes, and every surface shows the capped role.
[Notebook sharing](specs/access/access-control.md#notebook-sharing) still rejects
addresses without an account until link sharing lands.

Four pull requests deliver it. **Access tokens** (steps 1–3, one commit each)
stacks on the Git clone dialog and lands before the Git branches reach `main`,
which deploys automatically, so migration `0005_git_token` is edited in place
and no issued token is invalidated. **Viewer role** (step 4, enforcement and
interface as separate commits) can proceed in parallel. **App access** (step 5)
follows both; **Link sharing** (step 6) follows step 4.

1. **Rename to access tokens.** Rename [Git tokens](specs/access/access-control.md#git-tokens) to access
   tokens in the model, migration, routes, API, `remdo_pat_` prefix, copy, and
   spec. The spec calls the short-lived OAuth token only a delegated access
   token. Mechanical only.
2. **Apps and tokens page.** Merge Connected apps and the tokens page into one
   **Apps and tokens** page with matching list rows, and point the clone
   dialog's link there. The consent page's link to it opens in a new tab, so
   the authorization request stays open. Layout only.
3. **Token scope.** A token reaches every notebook its user can open, new ones
   included, or exactly one, with role Can view; Git access answers a notebook
   outside its scope as missing. Tokens are created and revoked, never changed;
   a user holds at most 50. The clone dialog lists the user's tokens that can
   view the notebook — name, scope, last use, never the secret — above
   **Create token**, with the page link right-aligned under the list.
   access-control.md states the grantor cap once.
4. **Viewer role.** Members get Can view or Can edit. The collaboration server
   refuses a viewer's updates; API and MCP writes refuse viewers; Can view
   includes Git and connected-app reads. A role change or removal closes or
   re-authorizes the member's open collaboration connections, which otherwise
   keep their authorization until disconnect. Then Share… gains the role
   select and the editor opens read-only for viewers, in a separate change.
   Direct-grant revocation is also unbuilt and reuses the same closing.
5. **App access.** Every connected app uses one per-user setting, with no
   per-app grants: **Apps can edit all notebooks**, on for existing accounts.
   Off, other notebooks, new ones included, get No access or Can view, and
   listed notebooks get a higher role, added and removed like tokens. A
   notebook's Share… shows **Your apps and tokens**, setting this notebook's
   app role directly. Consent offers no choices and states the setting,
   counting only listed notebooks.
6. **Link sharing.** An owner sets **Anyone with the link** to
   No access or Can view. One link per notebook is the notebook's URL with the
   key in the fragment, `/n/<notebookId>#key=<key>`, so the key never reaches
   the server in a request line, log, or Referer: the client sends it to the
   API in a header and to the collaboration server in an authentication
   message. The server stores the key so Share… can show
   it again. **Reset link** issues a new key; Reset and No access close
   connections opened with the old key. An address without an account gets a
   `mailto:` link from the user's own mail client, never email sent by RemDo.
   Define issuance, resolution, regeneration, revocation, and invalid-link
   behavior in [Access Scope](specs/access/access-control.md#access-scope),
   which today excludes bearer links.

### Text format migration

Goal: every user's notes are documents in the [RemDo text format](format.md), kept in
[notebooks](specs/notebooks/store.md) with their history. People edit them live in the editor, and agents
and integrations change them as text through [note operations](specs/outliner/note-operations.md). Moving existing
editor documents loses no note, and afterwards nothing reads editor documents.

Until cutover, the work lands on the integration branch `feat/text-format`,
since `main` deploys to production:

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

1. **Cutover.** Back up production, stop it, deploy, and check before writes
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
2. **Migration removal.** The next release deletes the migration, the
   exporter and what it imports, editor documents' tables, and their admin,
   kept until then to check the cutover. Then rename the
   Django `workspaces` app, its models, tables and Python names to notebooks,
   and the Sentry event for refused room loads and saves, accepting that its
   issues regroup; the migration runs the live models, so they keep the old
   name until then.
3. **Note API.** After cutover, on `main` and alongside step 2, give the
   editor the [note operations](specs/outliner/note-operations.md)
   files already have, so the MCP server, the menu, the toolbars and later
   plugins act on notes alike. Python applies them to files and the browser to
   the open document's outline tree, which child list types, toggling checked,
   indent, outdent, move up and move down already use. What remains is `Notes`
   and note handles, routing each reference to the editor or the notes API,
   replacing the [editor session](specs/outliner/editor-session.md)'s kinds
   (its document root, editor note and collection); the menu, search and Home
   move onto them. Set content given as replacements needs the file's text, so
   it goes to the notes API, as does Ensure ID until the browser knows the
   notebook's other IDs: it would keep an ID another document shares.
4. **Tracking cleanup.** Fold into their owners or remove what this migration
   made obsolete in this record, the [legacy backlog](legacy-backlog.md) and the format's
   Follow-up, then delete this section.

Gaps:

- **Shapes a notebook file can't hold.** Pasting, splitting and joining notes
  by deletion still place notes by the editor's own rules rather than
  [placement](specs/outliner/list-types.md#placement): a landing heading keeps
  its kind, a note landing without siblings takes its parent's marker, and a
  heading can land under a list item, or a note right after a heading at that
  heading's level. The file then saves the nearest shape it
  holds, a list item or the heading's child, while the editor keeps showing
  what was typed and the source pane turns read-only.
- **A restart left heading a list in the editor.** Deleting `a` from `1. a`
  followed by `1) b` in the editor leaves `b` its start of 1, which shows and
  saves as none until a numbered note lands before `b`: Enter at the start of
  `b` then gives `1. n` and `1) b` where the appliers give `1. n` and `2. b`.
- **A literal name escape in a note's text.** The editor reads `\::` after a
  note's leading text as a name's escape and can't escape that backslash, so a
  note whose text holds `Foo\:: bar`, as a note operation can write, loses its
  backslash at the editor's next save. `splitName` and `joinName` in
  `src/headless/outline-tree/runs.ts` need an escape for it.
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

After cutover:

- **Note layer.** `resolve(uri)` for `note:` across the account's notebooks.
  Until then an
  `@` note link in a notebook's document saves as an editor-document route
  rather than a `note:` link, and a link target without a scheme opens as
  `https://` plus the target rather than resolving against its document's file.
  Such a route names its target's cache ID, written nowhere in the file, so
  writing `note:` links then also gives each linked note an ID and converts
  the routes saved meanwhile.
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

- **A renewed shared ID moves a note's node.** When Ensure ID renews the first
  of two notes sharing a written ID, [Apply](architecture.md#outline-tree)
  claims that note's node for the other holder, which now owns the ID, and
  creates the renewed note afresh, so in an open room its fold state and what
  was typed into either note concurrently can land on the other. Claim a
  holder only while its cache ID still matches, in `outline_tree.match` and
  `$applyTree` alike. Found by reading the code, not reproduced; it needs a
  hand-typed duplicate `id::`.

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
- **Upstream ast-grep project-config validation.** Contribute upstream support
  for rejecting unknown project-config keys or shipping version-matched schemas
  with `@ast-grep/cli`, then replace the repository-owned config validator with
  that upstream mechanism.
