#!/usr/bin/env sh
# shellcheck disable=SC3040 # BusyBox ash supports pipefail in the production image.
set -euo pipefail

# Default to the writable runtime root inside the container. DATA_DIR needs no
# handling here: the image's `ENV DATA_DIR=/data` already exports it into this
# process (and thus into the sourced env.defaults.sh and every child).
: "${REMDO_ROOT:=/app}"
export REMDO_ROOT

# shellcheck disable=SC1091 # provided by the image build.
. /usr/local/share/remdo/env.defaults.sh
if [ "${REMDO_DEV_CONTAINER:-false}" = "true" ]; then
  # Docker development receives its resolved addresses and fixture credentials.
  export DJANGO_SETTINGS_MODULE=remdo.development
else
  remdo_configure_environment production
fi
# shellcheck disable=SC1091 # provided by the image build.
. /usr/local/share/remdo/entrypoint-env.sh

: "${XDG_DATA_HOME:=${DATA_DIR%/}}"
: "${XDG_CONFIG_HOME:=${DATA_DIR%/}/.config}"
export XDG_DATA_HOME XDG_CONFIG_HOME

remdo_configure_internal_services
remdo_configure_caddy_env
remdo_configure_node_heaps "$(remdo_container_memory_limit /sys/fs/cgroup)"

python manage.py transition_notebooks
python manage.py migrate --noinput
python manage.py collectstatic --noinput
if [ "${REMDO_DEV_CONTAINER:-false}" = "true" ]; then
  python manage.py setup_development_users
else
  python manage.py setup_configured_users
  unset REMDO_ADMIN_PASSWORD REMDO_USER_PASSWORD SENTRY_AUTH_TOKEN
fi
mkdir -p "${TMPDIR:-/tmp}"
# env.defaults.sh exports both names unconditionally, so assigning one alone
# would leave the next settings load with an incomplete bundle, which it
# rejects. Read the pair from one interpreter and assign only once both exist.
resolved_secrets="$(python -c 'from django.conf import settings; print(settings.SECRET_KEY); print(settings.COLLAB_INTERNAL_SECRET)')"
AUTH_SECRET="$(printf '%s\n' "${resolved_secrets}" | head -n 1)"
COLLAB_INTERNAL_SECRET="$(printf '%s\n' "${resolved_secrets}" | tail -n 1)"
unset resolved_secrets
export AUTH_SECRET COLLAB_INTERNAL_SECRET

managed_children=""

start_child() {
  child_name="$1"
  shift
  (
    trap - INT TERM
    exec "$@"
  ) &
  child_pid="$!"
  managed_children="${managed_children} ${child_name}:${child_pid}"
}

stop_children() {
  child_signal="$1"
  trap - INT TERM

  # Drain public requests, then keep Django alive for collaboration's final saves.
  for stopping_name in caddy collaboration api; do
    for managed_child in $managed_children; do
      child_name="${managed_child%%:*}"
      child_pid="${managed_child#*:}"
      [ "$child_name" = "$stopping_name" ] || continue
      kill "-${child_signal}" "$child_pid" 2>/dev/null || true
      shutdown_attempts=100
      [ "$child_name" != caddy ] || shutdown_attempts=850
      # Pending and final SQL saves, then cleanup.
      [ "$child_name" != collaboration ] || shutdown_attempts=950
      while kill -0 "$child_pid" 2>/dev/null && [ "$shutdown_attempts" -gt 0 ]; do
        sleep 0.1
        shutdown_attempts="$((shutdown_attempts - 1))"
      done
      if kill -0 "$child_pid" 2>/dev/null; then
        echo "Production service ${child_name} exceeded its shutdown deadline." >&2
        kill -KILL "$child_pid" 2>/dev/null || true
      fi
      wait "$child_pid" 2>/dev/null || true
    done
  done
}

trap 'stop_children INT; exit 130' INT
trap 'stop_children TERM; exit 143' TERM

start_child api uvicorn remdo.asgi:application --host 127.0.0.1 --port "${API_SERVER_PORT}" \
  --no-access-log --no-proxy-headers --timeout-graceful-shutdown 8
python - "$child_pid" <<'PYREADY' || { stop_children TERM; exit 1; }
import os
import sys
import time
from urllib.request import Request, urlopen
from urllib.parse import urlsplit
pid = int(sys.argv[1])
deadline = time.monotonic() + 120
while True:
    try:
        with urlopen(Request(f"http://127.0.0.1:{os.environ['API_SERVER_PORT']}/api/health", headers={"Host": urlsplit(os.environ["APP_ORIGIN"]).netloc}), timeout=1):
            break
    except OSError:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            raise SystemExit("Production service api exited before it became ready.")
        if time.monotonic() > deadline:
            raise SystemExit("Django did not become ready.")
        time.sleep(0.1)
PYREADY
start_child collaboration env -u AUTH_SECRET -u DATABASE_URL -u GOOGLE_CLIENT_SECRET -u EMAIL_HOST_PASSWORD \
  node ${collaboration_heap_mb:+"--max-old-space-size=${collaboration_heap_mb}"} /app/collaboration.mjs
python - "$child_pid" <<'PYREADY' || { stop_children TERM; exit 1; }
import os
import sys
import time
from urllib.request import urlopen

pid = int(sys.argv[1])
deadline = time.monotonic() + 120
while True:
    try:
        with urlopen(f"http://127.0.0.1:{os.environ['COLLAB_SERVER_PORT']}/ready", timeout=1):
            break
    except OSError:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            raise SystemExit("Production service collaboration exited before it became ready.")
        if time.monotonic() > deadline:
            raise SystemExit("Collaboration did not become ready.")
        time.sleep(0.1)
PYREADY
start_child caddy env -u AUTH_SECRET -u COLLAB_INTERNAL_SECRET -u GOOGLE_CLIENT_SECRET -u EMAIL_HOST_PASSWORD \
  caddy run --config /etc/caddy/Caddyfile --adapter caddyfile

while :; do
  for managed_child in $managed_children; do
    child_name="${managed_child%%:*}"
    child_pid="${managed_child#*:}"
    if ! kill -0 "$child_pid" 2>/dev/null; then
      if wait "$child_pid"; then
        child_status=0
      else
        child_status="$?"
      fi
      echo "Production service ${child_name} exited unexpectedly with status ${child_status}." >&2
      stop_children TERM
      if [ "$child_status" -eq 0 ]; then
        child_status=1
      fi
      exit "$child_status"
    fi
  done
  sleep 1
done
