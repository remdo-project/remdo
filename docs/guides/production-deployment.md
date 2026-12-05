# Production Deployment

This guide owns the supported deployment and first-access procedures for the
[Production run mode](../run-modes.md#production): self-hosted Docker and Render. The
[configuration specification](../specs/runtime/configuration.md) owns runtime inputs and secret bootstrap;
Architecture owns the [production instance](../architecture.md#production-instance-boundary),
[gateway](../architecture.md#gateway), and [persistent storage root](../architecture.md#runtime-persistence-boundary).


## Deploy with Self-Hosted Docker

This procedure requires a running Docker daemon; rootless and rootful production
daemons are supported.

1. Copy [`.env.example`](../../.env.example) to `.env`.

   ```sh
   cp .env.example .env
   ```

2. In `.env`, optionally override
   [`DATA_DIR`](../specs/runtime/configuration.md#persistence). By default, the
   gateway is available at `https://remdo.localhost:8443` only through the
   Docker host's loopback interface.

   For direct host exposure, set `APP_ORIGIN` to its exact public HTTPS origin
   and set `HOST=0.0.0.0`.

   For access through an SSH loopback tunnel without installing Caddy's local
   CA, set `APP_ORIGIN` to a dedicated origin such as
   `http://remdo-8443.localhost:8443` and keep `HOST=127.0.0.1`. This mode
   requires a rootless Docker Engine 28 or newer. Bind both ends of the SSH
   forward to `127.0.0.1`; SSH encrypts the connection between the browser and
   Docker hosts while HTTP remains confined to their loopback interfaces.

   ```sh
   ssh -N -o ExitOnForwardFailure=yes \
     -L 127.0.0.1:8443:127.0.0.1:8443 user@docker-host
   ```

3. For direct exposure, point the origin hostname's DNS A record at the host
   and allow inbound port 443. Rootless Docker requires the host to permit its
   daemon to publish that privileged port. The loopback example instead uses
   unprivileged port 8443.

   Preserve source IP addresses through Docker's published port so
   [sign-in rate limits](../specs/access/access-control.md#authenticated-app-access) can distinguish clients.
   With rootless Docker and RootlessKit 3 or newer,
   merge `"userland-proxy": false` into `~/.config/docker/daemon.json` and restart
   the daemon during a maintenance window. Follow
   [Docker's source-IP propagation instructions](https://docs.docker.com/engine/security/rootless/troubleshoot/#docker-run--p-does-not-propagate-source-ip-addresses)
   for kernel prerequisites or older RootlessKit versions. NAT and SSH tunnels
   that merge client addresses necessarily share one IP allowance.
4. Run the [production Docker launcher](../../tools/prod/docker.sh):

   ```sh
   ./tools/prod/docker.sh
   ```

   Rerunning the launcher builds successfully before gracefully replacing the
   container serving the same origin port. SQLite persists beneath `DATA_DIR`.
   To use an existing PostgreSQL database instead, configure `DATABASE_URL`
   with an address reachable from the app container.

5. Open the printed `Docker target`. For HTTPS, Caddy uses its internal CA for
   `.localhost` and manages a publicly trusted certificate for a public DNS
   name. For an HTTPS loopback deployment, trust the Caddy root certificate
   beneath the persistent data root on each browser client. At the default
   location, it is
   `data/production/caddy/pki/authorities/local/root.crt`.
6. The launcher returns after starting RemDo. Docker keeps the container
   running and restarts the complete instance after an unexpected failure. Use
   the printed commands to follow its logs or stop it explicitly; an explicit
   stop remains stopped until the launcher runs again. The persistent data root
   is retained across either operation.

## Deploy on Render

Deploy the Render environments from [the repository blueprint](../../render.yaml).

1. Create a Render Blueprint deployment from it.
2. In each service's **Environment** view, copy its generated
   `REMDO_ADMIN_PASSWORD` and `REMDO_USER_PASSWORD` into the password
   manager. Render preserves these generated values
   across later Blueprint syncs.
3. Supply the test service's [`DATABASE_URL`](../specs/runtime/configuration.md#database),
   an external PostgreSQL database; without it the sandbox uses SQLite and
   loses its data on each deploy.
4. Point DNS at each service as Render's domain settings instruct and wait for
   its certificate.
5. For each service, set **Settings > Edge Caching > Cacheable file types** to
   **None**, preserving the [application freshness policy](../architecture.md#application-freshness).
6. For each service, complete
   [Verify and Complete First Access](#verify-and-complete-first-access).

Production tracks `main` and deploys automatically after its CI checks pass.

### Deploy to the Test Sandbox

The test service tracks the [deployment pointer](../../CONTRIBUTING.md#git-workflow)
and deploys every update without waiting for CI. Deploy the current committed
state with:

```sh
pnpm hosted:deploy-test
```

The command refuses a dirty working tree, reads the remote deployment pointer,
then moves it to `HEAD` with a force-with-lease push. It creates the pointer when
missing; a concurrent move after the read makes the push fail instead of
overwriting it. Render starts the deployment automatically.

### Reset the Test Sandbox

Test data is disposable. To reset it, stop the application, recreate its
external PostgreSQL database, and redeploy. Metadata and document content reset
together. The reset does not require shell access.

### Reset the Demo Account

To return a Render service's [`user` account](../specs/runtime/configuration.md#deployment-accounts)
to a single empty workspace, for example before recording a demo, run from a
development checkout:

```sh
pnpm hosted:demo-reset [origin]
```

The origin defaults to `https://remdo.com`. Supply the target service's
`REMDO_USER_PASSWORD` through the environment or `.env`, passing the test
service's value inline when resetting `https://test.remdo.com`.

## Upgrade an Existing Instance

This procedure applies to existing Django deployments and preserves their
accounts and documents within the same database engine. Changing from SQLite
to PostgreSQL requires a fresh dataset; no data transfer is provided.
Schema changes apply on the first
start of the new version.

Application backup and recovery tooling is [separate follow-up](../todo.md#operations).

1. Stop the instance. A schema change can rewrite tables that authentication
   writes to.
2. Copy the [persistent storage root](../architecture.md#runtime-persistence-boundary),
   which is what a rollback restores.
   With PostgreSQL, separately preserve the matching database backup;
   copying `DATA_DIR` alone cannot restore metadata or document content.

   ```sh
   cp -a "${DATA_DIR}" "${DATA_DIR}.bak-$(date +%F)"
   ```

3. Deploy and start as for a new deployment.

## Verify and Complete First Access

1. Append `/health` to the application URL and confirm that the gateway reports
   a healthy service.
2. Establish the [administrator](../specs/access/access-control.md#admin-role).
   Container production startup provisions it from
   [`REMDO_ADMIN_PASSWORD`](../specs/runtime/configuration.md#deployment-accounts).
   On Render, sign in as `admin@` the service's own domain, such as
   `admin@remdo.com`, with the service's generated value. Self-hosted
   deployments sign in as `admin@example.test` with the value the launcher
   generated in `.env`.
3. Open `/admin/` on the application origin and sign in with that account.
   With [email sign-in](../specs/runtime/configuration.md#email-delivery)
   enabled, enter the account's email and choose **Continue with email** to
   reach its password.
4. Open the application home and sign in with the same account.

## Enable Google Sign-In

1. In Google Cloud Console, configure the OAuth consent screen and create a
   **Web application** OAuth client.
2. Add `<APP_ORIGIN>/accounts/google/login/callback/` as an authorized redirect
   URI, such as `https://remdo.com/accounts/google/login/callback/`.
3. Set [`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`](../specs/runtime/configuration.md#google-sign-in)
   in the service's **Environment** view on Render or in `.env` for the
   self-hosted launcher, then redeploy.
4. Confirm that the application home offers **Sign in with Google**.

## Enable Email Sign-In

1. Create an SMTP account with a mail provider and verify the sending domain,
   publishing the provider's SPF, DKIM, and DMARC records so that sign-in codes
   reach inboxes.
2. Set [`EMAIL_HOST` and `DEFAULT_FROM_EMAIL`](../specs/runtime/configuration.md#email-delivery),
   plus the provider's `EMAIL_HOST_USER` and `EMAIL_HOST_PASSWORD` and
   `EMAIL_PORT` when it is not 587, in the service's **Environment** view on
   Render or in `.env` for the self-hosted launcher, then redeploy.
3. In a private window, enter an address you control on the sign-in page and
   confirm that the emailed code signs you in to a new account.

## Enable Error Reporting

1. In Better Stack, create an Errors application for the service and copy its
   DSN from the **Ingest** tab, as [Better Stack's Sentry SDK page](https://betterstack.com/docs/errors/collecting-errors/sentry-sdk/)
   describes.
2. Because the DSN is public, turn on
   [spike protection](https://betterstack.com/docs/errors/using-the-product/spike-protection/)
   in the application's **Advanced settings**.
3. Set [`SENTRY_DSN`](../specs/runtime/configuration.md#error-reporting) in the
   service's **Environment** view on Render or in `.env` for the self-hosted
   launcher, then redeploy.
4. To resolve browser reports to source, also set a Telemetry API token as
   [`SENTRY_AUTH_TOKEN`](../specs/runtime/configuration.md#error-reporting) in
   the Render service's **Environment** view, then redeploy.

## Enable Analytics

1. In Umami Cloud, add a website and copy its Website ID from the tracking
   code.
2. Set [`UMAMI_WEBSITE_ID`](../specs/runtime/configuration.md#managed-analytics)
   in the Render service's **Environment** view, then redeploy.
3. Confirm that the footer offers **Privacy settings** and that page views
   arrive in Umami.

## Enable Log Streaming

1. Stream Render's logs to a Better Stack source, following
   [Better Stack's instructions](https://betterstack.com/docs/logs/render/).
   The workspace-wide [log stream](https://render.com/docs/log-streams) includes
   the test sandbox.
2. For AI-driven analysis, create a
   [read-only SQL API connection](https://betterstack.com/docs/logs/query-api/connect-remotely/)
   and keep its credentials in the password manager.
