"""Change notices sent to the collaboration hub, which relays them to connected sessions."""

import json
import logging
from urllib.request import Request, urlopen

from django.conf import settings
from django.db import transaction

logger = logging.getLogger(__name__)


def notify_document_list_changed(user_ids):
    # Connected sessions reread their list when their stream reconnects, so a
    # lost notice delays an update without failing the committed change.
    relay("/internal/document-list-changed", {"userIds": [str(user_id) for user_id in user_ids]})


def notify_access_changed(notebook_id, user_id):
    # A lost notice leaves the user's open connections their earlier role until they reconnect.
    relay(f"/internal/notebooks/{notebook_id}/access-changed", {"userIds": [str(user_id)]})


def notify_link_changed(notebook_id):
    # A lost notice leaves connections opened by the old link open until they reconnect.
    relay(f"/internal/notebooks/{notebook_id}/access-changed", {"userIds": [], "link": True})


def relay(path, payload):
    body = json.dumps(payload).encode()

    def send():
        request = Request(
            f"{settings.COLLAB_SERVER_ORIGIN}{path}",
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-Remdo-Collaboration-Secret": settings.COLLAB_INTERNAL_SECRET,
            },
        )
        try:
            with urlopen(request, timeout=1):
                pass
        except OSError:
            logger.warning("hub notice failed: %s", path)

    transaction.on_commit(send)
