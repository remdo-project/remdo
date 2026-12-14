import os

from . import base
from .base import *  # noqa: F403
from .secrets import load_secrets

_secrets = load_secrets(base.DATA_DIR)
SECRET_KEY = _secrets["auth_secret"]
COLLAB_INTERNAL_SECRET = _secrets["collaboration_secret"]
# Caddy replaces forwarding headers. Uvicorn's --no-proxy-headers leaves
# their interpretation to Django.
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
# Caddy replaces untrusted X-Forwarded-For with the connecting address.
ALLAUTH_TRUSTED_PROXY_COUNT = 1
# Render's public edge overwrites this single-address header; Caddy passes it through.
# https://render.com/articles/host-pocketbase-on-render
if os.environ.get("RENDER") == "true":
    ALLAUTH_TRUSTED_CLIENT_IP_HEADER = "CF-Connecting-IP"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"request_error": {"()": "remdo.logging.RequestErrorFormatter"}},
    "handlers": {
        "stderr": {
            "class": "logging.StreamHandler",
            "formatter": "request_error",
        },
    },
    "loggers": {
        # Client-error lines carry no path, so they only count internet probes.
        "django.request": {"handlers": ["stderr"], "level": "ERROR", "propagate": False},
        "django.security": {"handlers": ["stderr"], "level": "WARNING", "propagate": False},
        # Application diagnostics share the formatter rather than falling through
        # to Django's last-resort handler and its unformatted output. Scoped to
        # this project's packages so framework loggers keep their own levels.
        **{
            package: {"handlers": ["stderr"], "level": "WARNING", "propagate": False}
            for package in (
                "accounts",
                "documents",
                "fixtures",
                "mcp_server",
                "notes",
                "remdo",
                "workspaces",
            )
        },
    },
}
