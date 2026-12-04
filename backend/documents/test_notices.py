import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from accounts.models import User
from django.conf import settings
from django.test import TestCase, override_settings
from workspaces.models import Workspace, WorkspaceMember


class HubRecorder(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.notices.append((self.path, self.headers["X-Remdo-Collaboration-Secret"], body))
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


@override_settings(ALLOWED_HOSTS=["testserver"])
class DocumentListNoticeTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.member = User.objects.create_user("member@example.test")
        cls.workspace = Workspace.objects.create(owner=cls.owner, name="Shared")

    def setUp(self):
        self.hub = ThreadingHTTPServer(("127.0.0.1", 0), HubRecorder)
        self.hub.notices = []
        threading.Thread(target=self.hub.serve_forever, daemon=True).start()
        self.addCleanup(self.hub.server_close)
        self.addCleanup(self.hub.shutdown)
        origin = f"http://127.0.0.1:{self.hub.server_port}"
        self.enterContext(override_settings(COLLAB_SERVER_ORIGIN=origin))
        self.client.force_login(self.owner)

    def share(self):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                f"/api/workspaces/{self.workspace.pk}/access",
                json.dumps({"email": self.member.email}),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200)
        return [(path, secret, set(notice["userIds"])) for path, secret, notice in self.hub.notices]

    def test_a_change_relays_its_audience_to_the_hub_after_commit(self):
        self.assertEqual(
            self.share(),
            [
                (
                    "/internal/document-list-changed",
                    settings.COLLAB_INTERNAL_SECRET,
                    {str(self.owner.pk), str(self.member.pk)},
                )
            ],
        )

    def test_unreachable_hub_does_not_fail_the_committed_change(self):
        self.hub.shutdown()
        self.hub.server_close()
        with self.assertLogs("documents.notices", "WARNING") as logs:
            self.share()
        self.assertEqual(
            logs.output,
            ["WARNING:documents.notices:hub notice failed: /internal/document-list-changed"],
        )
        self.assertTrue(
            WorkspaceMember.objects.filter(workspace=self.workspace, user=self.member).exists()
        )
