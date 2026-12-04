from accounts.models import User
from django.conf import settings
from django.test import Client, TestCase, override_settings


@override_settings(CSRF_TRUSTED_ORIGINS=["https://app.example"])
class CollaborationSessionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.grantee = User.objects.create_user("grantee@example.test")

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)
        self.headers = {"HTTP_X_REMDO_COLLABORATION_SECRET": settings.COLLAB_INTERNAL_SECRET}

    def test_session_user_requires_secret_session_and_trusted_origin(self):
        path = "/internal/collaboration/session"
        trusted = {"HTTP_ORIGIN": "https://app.example"}
        self.assertEqual(self.client.get(path, **trusted, **self.headers).status_code, 403)
        self.client.force_login(self.grantee)
        self.assertEqual(
            self.client.get(path, **trusted, HTTP_X_REMDO_COLLABORATION_SECRET="wrong").status_code,
            403,
        )
        self.assertEqual(
            self.client.get(path, **trusted, **self.headers).json(),
            {"userId": str(self.grantee.pk)},
        )
        for origin in ("", "https://attacker.example", "null"):
            self.assertEqual(
                self.client.get(path, HTTP_ORIGIN=origin, **self.headers).status_code, 403
            )
