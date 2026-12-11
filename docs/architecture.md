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

The signed-in app header places the [Shared with you](specs/outliner/home.md#shared-notebooks) bell between
About and the session action.

The footer links the [privacy policy](../content/pages/privacy.md), the
[terms of use](../content/pages/terms.md), and the source repository. The app footer
also identifies the loaded frontend with “Build #revision” in readable secondary
text, linking the revision to its commit. Absent metadata shows “Local
development” or “Build unknown”. When startup configuration reports a different
server revision, the app shows a prominent mismatch warning with both commit
links in the footer. Missing revisions or unavailable configuration do not imply
a mismatch.
The comparison does not monitor subsequent deployments.

### User feedback

Home and document views place page-wide notices below the site header, before
the document toolbar. Independent notices stack in order of urgency and clear
individually. Related consequences share one notice. A field, dialog, search
group or pane owns feedback specific to its task. An unavailable destination
explains recovery in place.

Status uses words and symbols with color: blue for information, green for
confirmed success, amber for degraded protection or an action needed before
leaving, and red for failure or imminent loss. A changing notice preserves
editing focus and selection. Its announcement contains the outcome or
instruction and excludes token values.

The notebook status control exposes save and connection details by keyboard and
touch. An unavailable offline copy alone shows an amber icon. Its details
explain the limitation and indicate when the server has acknowledged the edits.
Diagnostics appear in these details alongside the save state. Waiting
offline edits announce the interruption once and retain their warning through
reconnect until acknowledged. A [file refusal](#notebook-document-state)
supersedes a transport acknowledgement. When pending edits have neither a server
acknowledgement nor an available offline copy during interruption, the
banner says **Keep this tab open**. While its notice is visible, the toolbar
uses the status symbol alone. When the notice scrolls away, the control shows
its short consequence or action.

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
Under a container memory limit of at least 448 MB, the collaboration Node heap is
bounded after reserving memory for Python and the gateway; a
smaller limit fails startup. When selected,
PostgreSQL runs as a separate service with its own lifecycle.

## Routing and Origin Boundary

Browser collaboration uses the current same-origin collaboration endpoint for
document WebSockets and the account's change stream for its notebook list.
Django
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

Django/Python owns note processing outside the editor, including account and
document metadata, authorization, note operations, and the
[MCP endpoint](specs/integrations/mcp.md). Django and the native MCP transport
share one asynchronous HTTP service.

Shutdown stops ingress at the gateway, then collaboration finishes final SQL
saves before the Python HTTP service stops.

MCP writes return after their SQL commit. A database failure or timeout during
a write leaves the outcome unconfirmed; Python never retries the write
automatically, and a timeout does not imply cancellation or rollback.

### Outline tree

Node converts a notebook [document](specs/outliner/note-model.md#note-kinds)'s
Yjs state to and from its outline tree: the [text format](format.md)'s note
model as JSON, which Python and the browser read from text and Python writes as
text. The tree holds
the document's ID and children, each outline note's marker, checkbox, name,
text, ID, cache ID and children, and each body's blocks: its paragraphs' text
and the Markdown between them as written. Fold state stays out of it.

- **Read** returns the tree of a document's Yjs state, with notes
  nested under a body as the notes after it. For structure the text format can
  hold, writing that tree as text and reading the text back gives the same
  tree, cache IDs aside, except for a note
  [kept as written](format.md#note-model) that an edit left nothing to keep,
  which Read still gives as written and the text reads as Markdown.
  **Deterministic.**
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
- **Operate** applies [note operations](specs/outliner/note-operations.md) to
  a tree in the browser, as Python applies them to the file. A change that
  puts a note where the text format can't hold it is refused, unless the tree
  already held it there. The editor applies a call as one undo step, as Read
  and then Apply. **Deterministic.**
- **Write** gives a tree's text as an edit of the document's file. A body, and
  an outline note whose marker, checkbox, name and text read as the file's,
  keep their lines as written and the blank lines before them, re-indented to
  where the tree puts them; a numbered note's number and delimiter change only
  where its place in its list needs them. Other notes, and a changed ID's line,
  take [canonical spelling](format.md#canonical-spelling). A tree that reads as
  the file writes it unchanged, and one its kept lines wouldn't read as is
  written in canonical spelling throughout. **Deterministic.**

### Document identity

`docId` is RemDo's canonical document identity: a notebook's ID, which its
document carries. It is intended to be globally
unique across RemDo servers and hubs. Server, source-server, and hub context
select where a document is located and which authority issues access, but they
are not part of canonical document identity.

Each server that creates notebooks must allocate their IDs randomly, with enough
entropy to make cross-server collisions negligible without coordination with
other servers. Local registries still reject collisions within one server.
Cross-server collision detection at source-link, import, or projection
boundaries is an extra guard for malformed, legacy, or imported data; it is not
the base namespacing mechanism.

Collaboration and local-persistence layers may key document state by canonical `docId`.

### App metadata

Server-owned account and [notebook](specs/notebooks/store.md) records used for application reads and
collaboration authorization.

- Storage: Django models and migrations own the server persistence boundary.
  Request handlers authorize from ORM-backed identity, notebook ownership, and
  membership. Browser-facing app resources use authenticated HTTP reads and
  established server-state cache tooling.
- Change notices: after committing a change to the notebooks an account can
  access, made through the RemDo API, Django notifies the [Collab Hub](#collab-hub) of each
  account whose list the change affects. A notice carries no document data.
- User bootstrap: `/api/current-user` returns the account identity consumed
  under [Authenticated App Access](specs/access/access-control.md#authenticated-app-access). `/api/notes/me` lists the
  caller's notebooks.
- Client metadata caches are scoped by server origin and account identity.
  Ending a session clears its metadata and cancels pending reads; a late
  response cannot populate the next account's cache.
- Cached bootstrap data and the cached notebook list stand in only for a read
  that cannot reach the server. They are revalidated on online reads and
  reconnection; using the offline fallback does not make them indefinitely fresh.

### Collaboration credentials and paths

The Django session cookie authenticates browser connections to `/collaboration`;
a [notebook link's](specs/access/access-control.md#notebook-links) key, sent in
the authentication message, opens its notebook's room read-only. Hocuspocus
forwards the cookie, browser origin, and any link key to Django before loading
each requested document. Reconnecting repeats authorization; an established
connection retains its authorization until disconnect, except that Django's
notice of a member's role change closes that member's connections to the
notebook's room, and its notice of a link's reset or No access closes the
connections the old key opened. A notice that does not reach the hub leaves
them open until they disconnect.

Private authorization, notebook content load/store, and notebook-list and notebook
change notices are loopback-only and require the internal collaboration secret.
Public gateways block internal routes and remove internal credential headers
from browser traffic. The hub opens only notebook rooms, and only for browser
sessions and notebook links.

## Runtime Persistence Boundary

Django owns [notebook](specs/notebooks/store.md) files and their history, as Git objects, in the
[configured database](specs/runtime/configuration.md#database). A missing notebook or a database
failure does not become an empty document.

### Notebook document state

A notebook's document is the hub room `notebook:<id>`, open to its owner's
and members' browser sessions, read-only to members who can view and to its
link; integrations
change it through
[note operations](specs/outliner/note-operations.md). Its cache row holds the document's Yjs
state, with the file version it builds on, and its tree; it is deleted with its
notebook. The document's current tree is the
row's tree when that reads as the current file, and otherwise the file's tree
with the cache IDs [Track](#outline-tree) gives it from the row's tree, if
any, then matched to that tree as [Apply](#outline-tree) matches; the row
keeps the cache IDs this gives, and the file is unchanged.

- **Load:** when the row's state builds on the document's current file
  version, the room loads it. Otherwise, with no row, after the file changed
  outside the room, or after a save left the row on no file version, the hub
  [applies](#outline-tree) the current tree to the
  row's state, so a client's [cached copy](#offline-application-behavior)
  keeps syncing, or to an empty one, and saves the result before any client
  syncs, so every load after one change gives the same state. A missing file
  reads as an empty document, and loading writes no file. **Deterministic.**
- **Save:** a [save](#collab-hub) [writes](#outline-tree) the tree as the
  document's file, as a
  [continuing commit](specs/notebooks/store.md#commits) by the user who last
  edited the room, or by the notebook's owner when that user is unknown or no
  longer has access, and the tree and state it was read from with that file's
  version, in one transaction: both land or neither does. A save that leaves
  the file unchanged updates only the row, and one whose kept lines would put
  the file over its limit writes it in canonical spelling. Unless it is a
  load's, a save whose tree doesn't read back as the file leaves the row's
  state building on no file version, so the next load applies the file's tree,
  including a load for a client reconnecting with the document still open.
  **Deterministic.**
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
- **Refusal:** a save whose text is over the file limit or whose tree is
  malformed, or a load or save of a file that isn't UTF-8 text, writes nothing
  and is [reported](specs/runtime/configuration.md#error-reporting). So is a
  save, or a load that applies the file, whose room state doesn't convert
  whole, as one holding a node type the hub's version doesn't know. The room
  tries again only after its next edit, and may unload with the edits left to
  its clients. Until a save succeeds, its clients, including ones joining
  later, show that the file holds none of their edits since, and why; a client
  whose load is refused shows that the document can't open, and stops
  reconnecting. A device whose cached copy may hold the refused edits shows
  the refusal until a persistence barrier it requests after syncing that copy
  completes. **Deterministic.**
- **Sync failure:** a client that can't apply a change to the document's
  state, as one from a newer release with a node type it doesn't know, stops
  syncing before anything its editor holds from then reaches the hub or its
  [cached copy](#offline-application-behavior), reports the error, and shows
  that the document must be reloaded. **Deterministic.**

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
loaded. A deleted notebook terminates its room's connections and releases
the cached state without retrying or acknowledging a commit.
The hub relays each notebook-list change notice, best effort, to the notified
account's connected browser sessions; the
[notebook list](specs/outliner/home.md#signed-in-behavior) recovers
missed notices on reconnect.
Graceful shutdown attempts every loaded document save while Django remains
available and reports any persistence failure; a
[refused](#notebook-document-state) save or a deleted notebook is not one.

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

A [host without a viewer](specs/outliner/editor-session.md#operations-and-ownership) writing through a
collaboration connection reports a write complete only after a
persistence barrier, requested after synchronization while the document remains
attached. A connection that can edit the document may request it over that
connection. It completes only after Django commits the full current state,
including deletion-only changes, and rejects on persistence failure. A
read-only connection's request completes at once: it has nothing to persist.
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
- A notebook opens at its [URL](specs/outliner/note-ids.md) when the account's
  notebook list, cached from its last online read, lists it.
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
