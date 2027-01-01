# Access Control

Access control combines authenticated identity, administrative authority, and
the ownership or grants of sources. These boundaries determine which app
state and collaborative document state a user can access.

## Access Scope

User-facing access to a source is authenticated by a session, a
[delegated access](#delegated-access) token, or, for Git, an
[access token](#access-tokens), on the server that owns it, or granted by a
[notebook link](#notebook-links). Beyond notebook links, RemDo exposes no
anonymous or public documents and has no local-only no-login mode.

## Authenticated App Access

A Django session identifies the signed-in user. The server supports
email/password authentication and, when configured, [Google
sign-in](../runtime/configuration.md#google-sign-in) and [email
sign-in](../runtime/configuration.md#email-delivery). The
[deployment account bootstrap](../runtime/configuration.md#deployment-accounts)
creates the configured accounts at startup, and operators create further
accounts through Django administration. Password signup is closed.
Creating an account also creates one empty [notebook](../notebooks/store.md#definitions) titled **My notebook**.
Account and notebook creation succeed together. Later account updates and reads
leave the account's notebooks unchanged.

Google sign-in requests account selection on every attempt. It signs in to the
account it is linked to. Otherwise it uses only
an email address Google reports as verified: it signs in to the account whose
email matches, case-insensitively, and links Google to it; that account keeps
its password. Without a match, it creates an account for that email without a
password. A staff or superuser account never signs in with Google, including an
account linked before its promotion, and its email match creates no account.
RemDo requests only basic identity and does not store Google access or refresh
tokens.

A Google callback repeating a sign-in its session already completed returns the
visitor to [Home](../outliner/home.md) using the existing session. This does not complete a new sign-in
or supersede a pending local logout. Any other callback without a valid pending
sign-in fails, and the visitor must start a new attempt.

Email sign-in asks first only for an email address. An address that matches an
active account with a password continues to the email/password form with that
address filled in. That form offers a one-time code by email to the address it
holds, on request. An address that matches an active account without a password
is sent a one-time code and signs in once the code is confirmed. Any other
address gets an account without a password, which grants no access until its
code is confirmed. Signup never collects a password. A code never replaces the
password of a staff or superuser account. The outcomes are distinguishable:
[sharing](#notebook-sharing) already reveals whether an address has an account,
and the routing also reveals whether it has a password.

Allauth renders sign-in at `/accounts/login/` and validates credentials.
Sign-in and the public home offer **Sign in with Google**. With email sign-in,
the sign-in page offers the email form, and the refusal of a code or Google
sign-in to a staff or superuser account links to the email/password form.
Opening or submitting the sign-in page abandons an unfinished code step.
Successful sign-in returns to the requested same-origin app destination,
defaulting to Home. The app keeps an in-place signed-out screen after logout
so offline logout does not require a server-rendered page.

Production allauth sign-in retains the framework's rate limits, and the email
step that continues to the email/password form counts against the same limit as
password sign-in attempts. IP-based limits
use the client address established by the trusted gateway or hosting edge, not
caller-supplied forwarding values.

Sign-in remembers the session across browser restarts without a remember-me
choice, subject to session expiry and logout.

The server's user role and [app metadata](../../architecture.md#app-metadata) are the
authorization sources of truth. Session UI and [client metadata caches](../../architecture.md#app-metadata) may expose
their results but do not authorize a request.

The client metadata runtime starts only inside the authenticated app. Login,
administration, offline and signed-out [link view](#notebook-links) surfaces render outside that runtime,
including when the surface requires an authenticated session. A browser may
cache its last validated bootstrap for offline reopen.

## Logout

Users start logout from a sign-out confirmation. Logout immediately ends local
app access on one device, including offline.
Local cleanup and the server request are bounded so an unreachable server or
undeletable database cannot stall local logout. Full logout requires server
confirmation.

Logout clears the cached bootstrap, the cached notebook list, and the device's
local Yjs offline data.
Deleting the offline encryption key satisfies that clearing: the remaining
ciphertext is unreadable, so a database the browser refuses to drop does not
leave readable user data behind.

The confirmation lists the device's edits the server hasn't acknowledged, and
cached notebooks whose
[save was refused](../../architecture.md#notebook-document-state), saving what it
can first. It links the current account's notebooks and says why each isn't
saved; another account's work it counts without naming. Signing out discards
only work the confirmation showed. A refusal counts across tabs and offline
until the device learns the notebook was saved or the user discards it.

Logout attempts to revoke the server session. Until the server confirms, report
that local data is cleared and that sign-out is unfinished, and require one
explicit action to finish it. Offering sign-in satisfies that requirement when it
finishes the revocation before presenting credentials; a device that cannot reach
the server reports the wait instead of offering an action that cannot succeed.
Reconnecting or reopening the app does not retry revocation automatically or
resume the old session. The pending state
survives closing the app; Django-rendered pages may still recognize the session
until revocation or expiry. Show “You’re signed out” only after confirmation.
Confirmation is shared across tabs. Signing in again supersedes an unfinished
logout: the app must not send or retry its stale revocation action.
Responses to session requests already in flight follow Django's normal cookie
handling and may clear a newer login, requiring the user to sign in again.

Signing out of one browser tab signs out every tab sharing its storage, which
stops using the local data it is losing.

## Sources

Each [source](../outliner/note-model.md#sources) owns the authorization policy for itself and the notes under
it, down to the next source. Every note has one source. A source is its own
source.
Listing or linking a note alone grants no additional authority over it and does
not change its source.

Exposing data or performing operations through another source requires the
exposing source's authorization. The receiving source controls access to that
exposure within the exposing source's permitted data and operations. The
receiving source's users need not have direct access to the exposing source.

The following rules apply to each user authenticated by the server.

Every source has one owner. An [account root](../outliner/note-model.md#definitions) takes no direct grants and
cannot be renamed or deleted. A [notebook](../notebooks/store.md#definitions)
may have zero or more members, each with the role **Can view** or **Can edit**;
a new one has none. Its owner and members can read it through the app and its
integrations, including Git; its owner and members who can edit can also
change it, only its owner can delete it, and other users are refused as if it
didn't exist. [Note operations](../outliner/note-operations.md) offer a member who can view only Read and
refuse each change they request. **Deterministic.**

Only the owner can add a member to a notebook, change a member's role, or
remove a member; removing someone who isn't a member changes nothing.
Sharing identifies the recipient by email and gives the role the owner chooses;
a membership is created only when that email matches an account on the
source's server. Adding an existing member sets their role. Only the owner
receives the recipient list, with each member's role.
A recipient also receives the owner's email and available display name, and
their own role.

Django authorizes each [collaboration connection](../../architecture.md#collaboration-credentials-and-paths) to a notebook's document
using its browser session; other users are denied before document content loads.
A member who can view connects read-only. A read-only connection only
receives: the collaboration server takes none of its updates or presence, so
others in the notebook don't see it. A role change or removal closes the
member's open connections to the notebook's document, so each reconnects under
its new role or is refused. A refused open notebook leaves for [Home](../outliner/home.md)
with a notice that the notebook is unavailable, unless its URL holds the
notebook's link and the user's notebooks no longer include it; it then
continues in the [link view](#notebook-links).

### Notebook links

A notebook's owner sets its link to **No access**, as a new notebook's is, or
**Can view**. While it is Can view, the link is the notebook's URL with a key in
its fragment, `/n/<notebookId>#key=<key>`, or a zoomed note's,
`/n/<notebookId>_<noteId>#key=<key>`. The key is a random secret of at least
128 bits. The client sends it to the API in a request header and to the
collaboration server in its authentication message, never in a request URL, so
it reaches no request line, log, or `Referer`. The server stores the key so the
owner can copy the link again; only the owner receives it.

- **Issuance.** Setting the link to Can view issues a new key. Setting the role
  it already has changes nothing.
- **Resolution.** Anyone holding the link, signed in or not, reads the
  notebook's name, its owner's display name, and its document, connecting
  read-only. The key opens nothing else: note operations, Git, and every other
  API refuse it. A session that grants access to the notebook keeps its own
  role, and the key applies only when it grants none. Opening a link never adds
  the notebook to the visitor's notebooks. **Deterministic.**
- **Regeneration.** **Reset link** issues a new key while the link is Can view.
- **Revocation.** Reset and No access end the old key at once and close the
  collaboration connections it opened; members' connections stay open.
  Deleting the notebook ends its link. **Deterministic.**
- **Invalid link.** A wrong key, a link with No access, and a missing notebook
  are refused alike, so a refusal reveals nothing about the notebook.
  **Deterministic.**

App pages, a notebook's link included, are excluded from search indexing.

The link view shows the notebook read-only under the site header: its title,
**Shared by** its owner's name, and a banner stating that it is viewed with a
link, read-only, with **Sign in** when signed out, or that it isn't added to the
visitor's notebooks when signed in. It offers zooming and searching the
document; the breadcrumb starts at the notebook, after **Home** when signed in.
The addresses of its links to the notebook's own notes carry the key, so they
open in a new tab or when copied.
It offers no editing toolbar, sharing, status, or menu action that changes
anything, and keeps nothing of the notebook on the device. Its **Sign in**
returns to the link: the key waits in the tab, never in sign-in's address, and
is restored to the fragment once. A refused link, on opening or when a
reset or No access ends it while open, shows that the link doesn't open a
notebook and to ask its owner for a new one, with **Sign in**, or **Go to Home**
when signed in.

### Notebook sharing

The sharing surface names the notebook it acts on. Owners see current members
before the controls that add them; members see their own role and that only the
owner can add people. Each
addition applies on its own, without a separate save step. **Close** dismisses
the surface, keeping members already added and discarding an address that was
not added. Closing while an addition is pending does not cancel it; reopening
shows the current member list.

The owner's member list includes **You · Owner** and, in the order they were
added, each member with a role select. Choosing a role applies it at once and
reports the result against the member's address. After the roles, set apart,
the select offers **Remove access**. Choosing it from the open list removes
the member at once and reports it the same way; stepping through a closed
select's choices never removes anyone. The form chooses the role to
give, **Can edit** by default, beside **Add access**, gives **Add access**
consistent primary emphasis, and identifies a typed, unsubmitted address as
not yet added. It states
that the recipient needs an account on this server and no email is sent, what
each role allows, and reports success or rejection against the submitted
address. Success confirms that the address has access and its role, including
repeated additions, once the server accepts it, and updates the open member
list.
Pending submission locks the email and action; failure retains the draft.
Because a rejection reveals whether an address has an account, each user's
additions of addresses that aren't members are rate limited, whether or not
they succeed; a limited addition reports that the user should try again later.
Role changes reveal nothing and aren't limited.

An address no account uses is reported as such. While the notebook's link is
Can view, the report offers to email the link from the owner's own mail app,
addressed to them and subject to the notebook's name; otherwise it says to turn
the link on.

After the add form, the owner's surface shows the
[notebook's link](#notebook-links): **Anyone with the link** with a **No access** or
**Can view** select. While Can view, it shows the link read-only with **Copy**,
states that anyone who has it can read the notebook without an account, and
offers **Reset link** to cut them off; the member list then omits that only the
owner has access. While No access, it states that only the people listed can
open the notebook. Each change applies at once and reports its result.

The email field shows a green border and a checkmark as a well-formed address is
typed, requiring a dotted domain except for `localhost`. Format errors appear on
blur or submission and clear when corrected. Server errors take precedence.

While typing a name or email, the form suggests people from current sharing
relationships on this server: members of the caller's notebooks and owners of
notebooks shared with the caller. Suggestions are deduplicated and exclude the
caller and current members. Outgoing or mutual connections precede
incoming-only connections, with each group ordered by display name or email.
Choosing a suggestion fills the address; **Add access** adds the member.

A member who can view sees the notebook read-only: the outline takes no edits,
and its menus and toolbars offer only actions that change nothing, such as
zooming. Folding is unavailable to them, since fold state is part of the
document. When a member's role drops to **Can view**, edits the server has not
acknowledged stay on their device unsaved and save if they can edit again.

### Notebook deletion

The owner deletes a notebook through [Notebook actions](../outliner/home.md#notebook-actions). Deletion removes
the notebook for every user; RemDo keeps no trash or restore path. An owner may
delete their last notebook.

An open session of a deleted notebook discards edits the server has not
acknowledged, without asking, and leaves for [Home](../outliner/home.md) with a notice that
the notebook is unavailable. A device discards its local copy of a deleted
notebook's document once the server reports the notebook gone.

## Admin Role

Django user permissions are the authorization source of truth for
server administration. The client may expose the role for UI, but Django
authorizes every administrative request from the caller's session and
permissions.

The [deployment account bootstrap](../runtime/configuration.md#deployment-accounts)
creates the initial administrator. Administrators manage subsequent accounts
through Django administration.

`/admin/` is the Django administration entry route. Django staff status permits
entry; model permissions control the available administrative actions. An
authenticated staff user sees an **Admin** link in the
[page header](../../architecture.md#shared-presentation). Anonymous
visitors authenticate through the [shared allauth sign-in](#authenticated-app-access), preserving the
requested same-origin administration destination. Authenticated nonstaff users
are denied administration without ending their ordinary app session.

## CSRF Protection

Session cookies use `SameSite=Lax` and are HTTP-only. Django's CSRF middleware
protects session-authenticated mutation routes, including sign-in and logout.
Native forms submit Django's CSRF field; browser API requests send the token in
`X-CSRFToken`. Missing or invalid tokens
and untrusted origins are rejected before application handlers run. Tokens for
cross-site credentialed APIs require a separate accepted authentication
contract.

Django enforces trusted origins supplied by the resolved [runtime configuration](../runtime/configuration.md#network-addressing).
Production trusts only that origin. Development additionally trusts local
aliases.

A server's canonical public port namespaces its session and CSRF cookies. Local
stacks on shifted port ranges keep independent sessions while sharing one
browser hostname.

## Delegated access

A signed-in user can grant a third-party application access that acts as that
user. The application requests it through the OAuth authorization-code flow with
PKCE; the user signs in and consents on RemDo. Consent and connected-app
management name the application by the host serving its client metadata,
followed by its declared name. Consent offers no choices: it states what the
application will reach under the user's [app access](#app-access) and links to the [Apps and tokens](#apps-and-tokens)
page in a new tab, keeping the authorization request open. Applications
identify themselves only by a client metadata document URL served over HTTPS.
A registered `http` redirect URI on `127.0.0.1` or `::1`, or on `localhost`
without a port, accepts any port, so native applications can receive the grant
on an ephemeral local port. A password change leaves granted applications
connected. Staff and superuser accounts cannot grant or use delegated access,
including a grant made before promotion.

A delegated access token authenticates as its user on the RemDo API, under
that user's current [access](#sources) capped by their
[app access](#app-access), without a browser origin; it opens no
[collaboration connection](../../architecture.md#collaboration-credentials-and-paths).
The [MCP server](../integrations/mcp.md) accepts only tokens with the `openid`
scope and issued for it as their target resource
([RFC 8707](https://www.rfc-editor.org/rfc/rfc8707)); the API accepts a token
whatever its resource. Account pages, sign-out,
administration, connected-app management, setting app access, and creating an
[access token](#access-tokens) accept only the browser session. Delegated access
tokens are short-lived; the application renews them with a refresh token that
each renewal replaces.

The **Connected apps** section of the [Apps and tokens](#apps-and-tokens) page
lists the applications the user granted and disconnects each one.
Disconnecting ends that application's tokens at once; established collaboration
connections keep their authorization until disconnect.

### App access

One per-user setting covers every connected application, with no per-app
grants. **Apps can edit all notebooks**, on for every account, lets them do
whatever the user can in every notebook the user can open, new ones included.
Off, a notebook the user lists gives them its role, **Can view** or
**Can edit**, and every other notebook, new ones included, gives them the
base role, **No access** or **Can view**. Each role is capped by the user's own,
so an application never does more than its user. A notebook they can't reach
is refused as missing, and in one they can view, every change is refused with a
message naming Apps and tokens. The owner's applications keep owner-only
actions, deleting, sharing and listing members, only where they can edit.
While the setting is off, applications create no notebook. **Deterministic.**

A notebook is listed only to give applications more than the base role:
**Can edit**, or **Can view** while the base role is **No access**. Raising the
base role to **Can view** therefore unlists the notebooks listed at
**Can view**. Apps and tokens adds and removes listed notebooks; a notebook's
sharing surface sets its role directly, and choosing the base role there
unlists it. Deleting a notebook unlists it; a notebook the user can no longer
open stays listed with **No access**, without its name.

## Access tokens

An access token lets Git read, through
[Git access](../notebooks/store.md#git-access), every notebook its user can
open, new ones included, or exactly one of them; it authenticates nothing else.
Its role is **Can view**, [capped](#apps-and-tokens) by its user's access.
Git refuses a notebook outside a token's scope as a failed sign-in, which
makes a Git credential helper drop the saved token so another can be entered;
it answers a notebook the user can no longer open as missing. A token can't be
changed. It works until it is revoked, deleting
its notebook deletes it, and a deactivated account's tokens authenticate
nothing. **Deterministic.**

The **Access tokens** section of the [Apps and tokens](#apps-and-tokens) page
creates a token for every notebook or for one the user can open, and shows it
only then; a token left unnamed is named after its creation date. A user holds
at most 50 tokens. The section lists each token's name, notebooks, role,
creation and last use, and revokes each one, ending it at once. A token whose
notebook its user can no longer open is listed with **No access**, without
that notebook's name.

Both this page and Clone show the new token in a labeled field with a warning to
copy it before leaving. A confirmed clipboard write shows **Copied** on the
control; failure selects the value for manual copying. Keep the Git password
instruction on this page and the token’s scope in Clone throughout.

## Apps and tokens

A signed-in user's **Apps and tokens** page holds everything that acts as them:
its **Connected apps** section, then its **Access tokens** section, each listing
its entries as rows with one action.

**Connected apps** opens by stating what applications can do. Until one is
connected, it says none can reach the user's notebooks and folds the
[app access](#app-access) controls under **Limit what apps you connect can do**,
open while the setting is off. The controls are two switches, **Apps can edit
all notebooks** and, while it is off, **Apps can view other notebooks,
including new ones**, then the listed notebooks with their role and **Remove**,
and a form that adds a notebook the user can open at a role above the base.

A notebook's [sharing surface](#notebook-sharing) shows **Your apps and
tokens**, only to the user: the connected applications with what they can do
there, a select setting the notebook's app role, from the base role up to the
user's own, while the setting is off, and the access tokens that can view it,
linking to the page.

Each of them acts under its user's current [access](#sources), never reaching
more than the user can now. A change in that access never rewrites it, so its
own limits still hold if access returns, and every surface shows what it can
do now.

## Future

- Consider offering a readable export before document deletion.
- Consider password changes when adding account self-service.
- Add audit logging and rate limiting to future public-policy changes.
- Define public documents.
- Define a local-only no-login mode.

## References

- [OWASP access-control guidance](https://devguide.owasp.org/en/04-design/02-web-app-checklist/07-access-controls/)
- [OWASP API object authorization](https://owasp.org/API-Security/editions/2019/en/0xa1-broken-object-level-authorization/)
- [Django CSRF protection](https://docs.djangoproject.com/en/6.1/howto/csrf/)
- [W3C capability URL guidance](https://www.w3.org/TR/capability-urls/)
