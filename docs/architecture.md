# Architecture

RemDo's cross-cutting architecture defines stable vocabulary, boundaries, and
behavior across platform delivery, routing, document identity, persistence, and
collaboration runtime. The [note model](specs/outliner/note-model.md), [note identity](specs/outliner/note-ids.md), and [link behavior](specs/outliner/links.md) remain
with their outliner owners.

## Delivery Surfaces

Delivery surfaces describe architectural forms; [Run Modes](run-modes.md) owns the supported
run modes.

- **Hosted Web:** Server-rendered app page that loads the SPA in the browser.
- **PWA Shell:** Hosted web with a manifest and service worker for
  [offline app-shell entry](#application-freshness). [Offline document editing](#offline-application-behavior) uses local persistence.
- **Desktop Shell:** Native wrapper (for example Electron/Tauri) hosting the
  same SPA with OS integration. It needs its own start page, since Django
  renders the app page.

Delivery surface choice does not alter outliner semantics.

### Application Freshness

A device registers the service worker once it has a signed-in session. It
removes the worker after a confirmed [logout](specs/access/access-control.md#logout) and whenever the server
reports no session outside an unfinished logout. The worker stores the app page
and serves it for [app route](#gateway) navigations without waiting for the server; the app
then establishes its session state and content as it would online. The app
page's HTML is identical for every visitor, so the stored copy is valid for any
account.
Public downloads, other server-rendered pages, and missing static assets retain
their server responses.
In Production, static HTTP responses require revalidation; dynamic and error
responses are not stored in HTTP caches. Service-worker shell storage remains
available offline. Collaboration and authentication HTTP endpoints remain
network-only.

### Shared Presentation

Django owns every page's header and footer, including the app page's. On the
app page, the SPA renders state only it knows into designated header and footer
regions. Every page renders the same header and footer layout, so the wordmark,
links, and footer row keep their places across page types and differ only in
the colors of the page's surface. The SPA and server-rendered pages share
theme values and styles; account pages load their presentation assets without
the editor runtime.

The header links to [Blog](specs/site/blog.md), About, and the current session action, marking
Blog current on the blog index and every post; on narrow viewports it omits
About. Pages other than
the app page link Admin for staff, then “Logout” when Django recognizes a
session and “Sign in” otherwise. On the app page, the app renders the session
action once it knows its session state: “Logout” with a session and “Sign in”
on its [signed-out screen](specs/access/access-control.md#authenticated-app-access). Its
[connection-unavailable state](#offline-application-behavior) without
remembered session state hides the header links. “Logout” opens the
[sign-out confirmation](specs/access/access-control.md#logout).

The signed-in app header places the [Shared with you](specs/outliner/home.md#shared-documents) bell between
About and the session action.

The footer links the [privacy policy](../content/pages/privacy.md), the
[terms of use](../content/pages/terms.md), and the source repository. The app footer
also identifies the loaded frontend with “Build #revision” in readable secondary
text, linking the revision to its commit. Absent metadata shows “Local
development” or “Build unknown”. When startup configuration reports a different
server revision, the app shows a prominent mismatch warning with both commit
links. Missing revisions or unavailable configuration do not imply a mismatch.
The comparison does not monitor subsequent deployments.

### Public Pages

[Public pages](guides/public-pages.md) render repository Markdown through Django
templates without sign-in or editor JavaScript. Their canonical URLs use
the [configured public origin](specs/runtime/configuration.md#network-addressing). Page sources, including inline HTML, are trusted like
Django templates.

## Production Bundle Boundary

Development-only routes, UI, editor plugins, and test bridges are gated by
build type: they are available in non-production builds and absent from
production bundles, including production bundles run by development and test workflows.

## Production Instance Boundary

A production instance treats its gateway, Python HTTP service, and
collaboration server as one failure domain. An unexpected process exit
identifies the failed service, stops the remaining processes, and ends the
instance unsuccessfully so its environment can restart the complete instance. The
gateway opens after the Python HTTP service, including its MCP endpoint, and
collaboration server become ready.
Under a container memory limit of at least 448 MB, the Node heap and headless document
capacity are bounded after reserving memory for Python and the gateway; a
smaller limit fails startup. When selected,
PostgreSQL runs as a separate service with its own lifecycle.

## Routing and Origin Boundary

Browser collaboration uses the current same-origin collaboration endpoint for
document WebSockets and the account's change stream for its document list
and workspaces. Django
validates browser origins against the [configured trusted origins](specs/access/access-control.md#csrf-protection).

### Gateway

The gateway explicitly owns frontend assets, Django static assets, health
probes, collaboration endpoints, and browser [error report](specs/runtime/configuration.md#error-reporting) forwarding.
The Python HTTP service serves the native [MCP endpoint](specs/integrations/mcp.md)
alongside Django, which owns all other HTTP routes,
including the app routes ([Home](specs/outliner/home.md) at `/`, `/n/*`, and `/sign-out`),
unknown routes, and their 404 responses. Normal HTTP routes have the
same owner in development and production; development additionally serves
frontend tooling and development-only routes.

Development and production server runtimes expose only the gateway. The
Python HTTP service and collaboration server remain loopback-only and are reached
through it.

### RemDo API boundary

App-owned HTTP surface that sits in front of collaboration infrastructure.

- Auth: Django and allauth own browser session authentication at
  `/api/auth/browser/v1`, administration at `/admin/`, and the authorization
  server for [delegated access](specs/access/access-control.md#delegated-access).
- Django authorizes each collaboration document connection under [Sources](specs/access/access-control.md#sources).
- Django serves [note operations](specs/outliner/note-operations.md) to the app
  under the browser session, through the same entry point as the MCP note
  tools.
- Private collaboration operations use an internal service credential, isolated
  from public gateway traffic.

Django resolves the user from the session or a delegated access token for
ownership and document access decisions.

### Backend note processing

Django/Python owns non-editor note processing, including account and document
metadata, authorization, and the [MCP endpoint](specs/integrations/mcp.md). Django
and the native MCP transport share one asynchronous HTTP service, so waiting
for editor work leaves Django available for Node's authorization and storage
calls.

Shutdown stops ingress at the gateway, then collaboration finishes accepted
editor work and final SQL saves before the Python HTTP service stops.

Backend Node handles operations that depend on Lexical/Yjs. Python calls the
collaboration host's private editor endpoint with the internal service
credential and the caller's delegated token; the editor opens the document
with that token, repeating authorization through the hub. The gateway does not
expose private editor calls.

Editor writes return only after [durable completion](#hydration-vs-sync). A lost, invalid, or
timed-out write reply leaves the outcome unconfirmed; Python never retries the
write automatically. A timeout does not imply cancellation or rollback. Reads
retain the existing Markdown outline, and failures retain their code, message,
and reconnection requirement.

### Outline tree

Node converts a workspace [document](specs/outliner/note-model.md#note-kinds)'s
Yjs state to and from its outline tree: the [text format](format.md)'s note
model as JSON, which Python reads from text and writes as text. The tree holds
the document's ID and children, each outline note's marker, checkbox, name,
text, ID, cache ID and children, and each body's blocks: its paragraphs' text
and the Markdown between them as written. Fold state stays out of it.

- **Read** returns the tree of a document's Yjs state, with notes
  nested under a body as the notes after it. For structure the text format can
  hold, writing that tree as text and reading the text back gives the same
  tree, cache IDs aside. **Deterministic.**
- **Save** returns the tree together with the Yjs state it was read from.
- **Track** gives a tree read from an edit of a document's text the cache IDs
  of the notes it continues in the tree the text was written from. Taking notes
  in document order, a note continues one with the same written ID, or else
  with the same kind, name and text, wherever either sits, pairing notes of the
  same content in order; where as many notes of a kind replace as many between
  continued ones, a note continues the one in its place, so a note rewritten in
  place keeps its ID. Unlike Apply, Track has the edit's own base, which makes
  that place meaningful. When too many notes lie between an edit's first and
  last change to compare them all, only notes with unchanged content keep
  their IDs. **Deterministic.**
- **Apply** changes a document's Yjs state to hold a given tree. A tree note
  holding a cache ID updates the note holding it. A tree note no ID matches, as
  in a tree read from a file, updates an unclaimed sibling with the same kind,
  name and text, in order, and is otherwise created with a fresh cache ID; a
  note is never matched by its position alone, so a note replaced in place
  never inherits another's ID. A note no tree note holds is deleted. Updated
  notes keep their fold state. **Deterministic.**
  - A tree note with an ID updates the note whose written ID it is, wherever
    the tree moves it. A note holding that value only as its cache ID gets a
    fresh one, since a written ID claims its value; of two tree notes giving
    one ID, the first in document order takes it and the other's is dropped.
    **Deterministic.**
  - When two notes hold one cache ID, the first in document order keeps it
    and the others get fresh ones. **Deterministic.**
  - A note whose content and place already match is left unwritten. Text
    differing only in whitespace at its edges matches, so a space someone just
    typed survives. **Deterministic.**
  - Changed text is replaced only where it differs, so concurrent typing
    elsewhere in the note survives. **Deterministic.**
- **Write** gives a tree's text as an edit of the document's file. A body, and
  an outline note whose marker, checkbox, name and text read as the file's,
  keep their lines as written and the blank lines before them, re-indented to
  where the tree puts them; a numbered note's number and delimiter change only
  where its place in its list needs them. Other notes, and a changed ID's line,
  take [canonical spelling](format.md#canonical-spelling). A tree that reads as
  the file writes it unchanged, and one its kept lines wouldn't read as is
  written in canonical spelling throughout. **Deterministic.**

### Document identity

`docId` is RemDo's canonical document identity. It is intended to be globally
unique across RemDo servers and hubs. Server, source-server, and hub context
select where a document is located and which authority issues access, but they
are not part of canonical document identity.

Each server that creates document IDs must allocate random IDs with enough
entropy to make cross-server collisions negligible without coordination with
other servers. Local registries still reject collisions within one server.
Cross-server collision detection at source-link, import, or projection
boundaries is an extra guard for malformed, legacy, or imported data; it is not
the base namespacing mechanism.

Collaboration and local-persistence layers may key document state by canonical `docId`.

### Document registry

Server-owned document metadata store used for application reads and
collaboration authorization.

- Metadata: owner user id, title, and user-specific access grants.
- Storage: Django models and migrations own the server persistence boundary.
  Request handlers authorize from ORM-backed identity and document metadata.
- Data boundary: the registry is the durable source for document ownership,
  access-critical metadata, and the current per-user document list. Yjs
  documents hold collaborative editor content. Browser-facing app resources
  use authenticated HTTP reads and established server-state cache tooling.
- Change notices: after committing a document-list change made through the
  RemDo API, the registry notifies the [Collab Hub](#collab-hub) of each
  account whose list the change affects. A notice carries no document data.
- User bootstrap: `/api/current-user` returns the account identity consumed
  under [Authenticated App Access](specs/access/access-control.md#authenticated-app-access). `/api/documents` lists the
  caller's accessible documents.
- Client metadata caches are scoped by server origin and account identity.
  Ending a session clears its metadata and cancels pending reads; a late
  response cannot populate the next account's cache.
- Cached bootstrap data is revalidated on online reads and reconnection;
  using the offline fallback does not make it indefinitely fresh.

### Collaboration credentials and paths

The Django session cookie authenticates browser connections to `/collaboration`,
and a delegated access token authenticates other clients. Hocuspocus forwards
the cookie and browser origin, or the token, to Django before loading each
requested document. Reconnecting repeats authorization; an established
connection retains its authorization until disconnect.

Private authorization, binary content load/store, and registry and workspace
change notices are loopback-only and require the internal collaboration secret.
Public gateways block internal routes and remove internal credential headers
from browser traffic. Operator tools use the internal credential without a
browser session, and may open only registered documents.

## Runtime Persistence Boundary

Django owns document metadata and editor documents' binary Yjs state in the
[configured database](specs/runtime/configuration.md#database).
Each editor document's content is stored separately from metadata queries and is
deleted with its registry entry. An existing editor document without saved content
starts empty; missing registry entries and database failures do not become empty
documents. [Workspace](specs/workspaces/store.md) files and their history live in
the same database.

### Workspace document state

A workspace's document is the hub room `workspace:<id>`, named apart from
editor documents, and open to its owner's browser sessions; integrations change
it through [note operations](specs/outliner/note-operations.md). Its cache row
holds the document's Yjs state, with the file version it builds on, and its
tree; it is deleted with its workspace. The document's current tree is the
row's tree when that reads as the current file, and otherwise the file's tree
with notes matched to the row's tree, if any, as [Apply](#outline-tree)
matches them; the row keeps the cache IDs this gives, and the file is
unchanged.

- **Load:** when the row's state builds on the document's current file
  version, the room loads it. Otherwise, with no row or after the file changed
  outside the room, the hub [applies](#outline-tree) the current tree to the
  row's state, or to an empty one, and saves the result before any client
  syncs, so every load after one change gives the same state. A missing file
  reads as an empty document, and loading writes no file. **Deterministic.**
- **Save:** a [save](#collab-hub) [writes](#outline-tree) the tree as the
  document's file, as a
  [continuing commit](specs/workspaces/store.md#commits) by the workspace's
  owner, and the tree and state it was read from with that file's version, in one
  transaction: both land or neither does. A save that leaves the file
  unchanged updates only the row, and one whose kept lines would put the file
  over its limit writes it in canonical spelling. **Deterministic.**
- **Stale save:** when the file changed since the room's state, a save writes
  nothing. The room takes the file as a load does, applying it to the row's
  state and saving that, then merges the result into its own state as Yjs
  merges a client's update, keeping what was typed since its last save,
  before trying again. **Deterministic.**
- **Note operations:** a note operation changes the current tree and, in one
  transaction, writes it as the document's file in its own commit and keeps
  it, cache IDs included, as the row's tree. A room open on the document then
  takes the change at once, as on a stale save, so its clients see it and
  lose no unsaved edits; a room the hub doesn't reach takes it at its next
  save.
- **Bases:** the tree, cache IDs included, of each version of the document
  that a Read of its notes, or a call changing it, returned is kept for 7 days
  after it was last returned, so an operation stating an earlier version can
  tell which notes changed since.
- **Cached copies:** the row's state stays one lineage of Yjs state, so a
  client's [cached copy](#offline-application-behavior) syncs with the room.
- **Refusal:** a save whose text is over the file limit or whose tree is
  malformed, or a load or save of a file that isn't UTF-8 text, writes nothing
  and is [reported](specs/runtime/configuration.md#error-reporting). The room
  tries again only after its next edit, and may unload with the edits left to
  its clients. Until a save succeeds, its clients, including ones joining
  later, show that the file holds none of their edits since, and why; a client
  whose load is refused shows that the document can't open, and stops
  reconnecting. **Deterministic.**

One active instance owns collaboration writes. Its SQLite database when
selected uses its persistent storage root; its
[runtime secrets](specs/runtime/configuration.md#secret-bootstrap) use that root
only when it stores them. PostgreSQL persists independently. Recovery requires
the matching database and secrets.

## Collaboration Runtime Building Blocks

### Collab Hub

Backend service clients connect to for realtime sync and persisted document
state. The runtime uses Hocuspocus, with Django as its sole database accessor.

The hub saves complete binary Yjs state and serializes saves per document.
Temporary save failures retain dirty state for retries; dirty documents remain
loaded. A missing registry row terminates its document connections and releases
the cached state without retrying or acknowledging a commit.
The hub relays each registry change notice, best effort, to the notified
account's connected browser sessions; the
[document list](specs/outliner/user-data.md#state-and-observation) recovers
missed notices on reconnect.
Graceful shutdown attempts every loaded document save while Django remains
available and reports any persistence failure.

### Provider

A provider is an adapter that sends and receives `Y.Doc` updates through a
specific sync channel (for example network sync or local persistence).

- **Network provider:** syncs with hub via WebSocket/HTTP.
- **Persistence provider:** stores updates/state locally (IndexedDB, filesystem,
  and similar stores).

Leaving a page stops its collaboration activity without reporting expected
cancellation as a failure. Restoring a retained page resumes only previously
active synchronization. Ending one collaboration consumer does not interrupt
others. Genuine synchronization failures remain observable.

### Local Persistence

Browser persistence stores encrypted Yjs updates and compacted checkpoints in
IndexedDB, scoped to account and cache generation. A separately stored local key
makes ciphertext unreadable after [logout](specs/access/access-control.md#logout). Concurrent tabs preserve one
another's updates during compaction. Closing persistence drains pending writes
and releases database handles. Storage failures remain observable.

Network synchronization and browser persistence have independent lifetimes;
headless consumers attach only the network provider.

### Hydration vs sync

- **Hydrated:** document state is ready for editing (from local persistence or
  server sync).
- **Synced:** provider is connected and the collaboration server has
  acknowledged local changes. This does not imply a committed SQL save; a
  process crash can lose acknowledged edits before a save completes. Database
  outages can extend that window.

A [host without a
viewer](specs/outliner/open-document.md#operations-and-ownership), such as the
[MCP server](specs/integrations/mcp.md), reports a write complete only after a
persistence barrier, requested after synchronization while the document remains
attached. Any connection authorized for the document may request it over that
connection. It completes only after Django commits the full current state,
including deletion-only changes, and rejects on persistence failure.
If an operation fails after changing the document, other than by
[load-time normalization](specs/editor/lexical-outline.md#runtime-and-persistence-boundaries),
the host reports the cause and that the write's outcome is unconfirmed: changes
may still be saved, and retrying before checking the document may duplicate them.

## Offline Application Behavior

- A remembered session and cached current-user bootstrap under
  [Authenticated App Access](specs/access/access-control.md#authenticated-app-access) allow the application to open without reaching its
  app server.
- A locally cached document opens at its canonical URL, remains editable, and
  persists local edits for synchronization after reconnect. Document-local
  navigation and search remain available.
- A document without a local copy stays at its canonical URL and shows a
  non-editable offline empty state until its content can load.
- A route that cannot establish session state preserves its requested browser
  URL and renders a connection-unavailable state in place. Without remembered
  session state, that fallback exposes only the application identity and
  recovery actions.
- Retry revalidates the current route. Restoration of browser connectivity also
  triggers revalidation.
- While locally available functionality remains usable, the application
  indicates that synchronization is interrupted and local edits will sync after
  reconnection.

### Offline Cache Recovery

Local persistence is best-effort. If browser storage is cleared or evicted,
the document behaves as uncached on the next offline open. Reconnect rehydrates
from the hub and returns the document to normal editing.

### Future

- Provide a locally persisted document inventory so a fresh offline launch can
  list and switch among cached documents from the current server and linked
  sources, using the server-owned metadata boundary.
- Support offline document creation and import through durable local intents
  that reconcile with the server after reconnect. Other server-owned actions
  expose resumable pending state where their authorization semantics permit it.

## Multi-Hub Vocabulary

The terms below describe the target vocabulary for multi-hub document access.

- **Hub registry:** client-owned hub list (`hubId`, base URL, auth source,
  optional capability flags).
- **DocRef model:** runtime locator that carries canonical `docId` plus the
  active hub/source context needed to route and authorize the open.
- **Home hub:** governance term for a document's primary hub; not canonical
  document identity.
- **Replica:** copy of a document hosted on another hub.
- **Replicator:** always-on process for hub-to-hub sync under explicit authorization.
- **Vault:** user-facing collection that may map to one hub or aggregate
  multiple hubs.

## Multi-Hub Guardrails

- Keep an explicit active hub context when opening a document in runtime.

## Code modules

[`config/eslint/boundaries.ts`](../config/eslint/boundaries.ts) owns source-module boundaries. Undeclared source
directories have no import permissions.

## References

- [web.dev: Offline UX design guidelines](https://web.dev/articles/offline-ux-design-guidelines)
  — contextual connectivity feedback and preserving usable content.
- [Chrome for Developers: Managing fallback responses](https://developer.chrome.com/docs/workbox/managing-fallback-responses/)
  — generic service-worker fallback responses when the application shell cannot
  load.
