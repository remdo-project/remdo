import io
import json
import os
from unittest.mock import patch

from accounts.models import User
from allauth.account.models import EmailAddress
from django.conf import settings
from django.core.management import call_command
from django.test import Client, SimpleTestCase, TestCase, override_settings
from workspaces.models import Workspace

from .models import Document


class ConfigurationTests(SimpleTestCase):
    def test_public_configuration_identifies_running_build(self):
        for revision in ("0123456789abcdef0123456789abcdef01234567", ""):
            with self.subTest(revision=revision), override_settings(BUILD_REVISION=revision):
                response = self.client.get("/api/config")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["buildRevision"], revision)
                self.assertIn("no-store", response.headers["Cache-Control"])


@override_settings(ALLOWED_HOSTS=["testserver"], CSRF_TRUSTED_ORIGINS=["http://testserver"])
class DocumentFlowTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")
        cls.other = User.objects.create_user("other@example.test", "Other-password-123")
        for user in (cls.owner, cls.other):
            EmailAddress.objects.create(user=user, email=user.email, primary=True, verified=True)

    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)

    def send(self, method, path, body=None, **headers):
        token = self.client.get("/api/config").json()["csrfToken"]
        return getattr(self.client, method)(
            path,
            json.dumps(body or {}),
            content_type="application/json",
            HTTP_X_CSRFTOKEN=token,
            **headers,
        )

    def post(self, path, body=None, **headers):
        return self.send("post", path, body, **headers)

    def authorize(self, workspace_id):
        return self.client.get(
            f"/internal/collaboration/workspaces/{workspace_id}/authorize",
            HTTP_X_REMDO_COLLABORATION_SECRET=settings.COLLAB_INTERNAL_SECRET,
            HTTP_ORIGIN="http://testserver",
        )

    def sign_out(self):
        token = self.client.get("/api/config").json()["csrfToken"]
        return self.client.delete("/api/auth/browser/v1/auth/session", HTTP_X_CSRFTOKEN=token)

    def sign_in(self, email="owner@example.test", password="Owner-password-123"):
        response = self.post(
            "/api/auth/browser/v1/auth/login", {"email": email, "password": password}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["data"]["user"]["email"], email.lower())
        return response

    def insert(self, name, **headers):
        return self.post("/api/notes", self.insertion(name), **headers)

    @staticmethod
    def insertion(name):
        operation = {"op": "insert", "parent": "me", "kind": "workspace", "text": name}
        return {"operations": [operation], "expected": {}, "dryRun": False}

    def test_sign_in_bootstrap_and_reopen(self):
        self.sign_in()
        bootstrap = self.client.get("/api/current-user").json()
        self.assertEqual(bootstrap, {"userId": str(self.owner.pk)})
        self.assertEqual(self.client.get("/api/current-user").json(), bootstrap)
        self.assertEqual(self.insert("Research").status_code, 200)
        # A fresh HTTP client reads durable sessions and data, not process-local state.
        reopened = Client()
        reopened.cookies = self.client.cookies.copy()
        listed = [child["text"] for child in reopened.get("/api/notes/me").json()["children"]]
        self.assertIn("Research", listed)

    def test_another_account_cannot_open_a_workspace_room(self):
        workspace = Workspace.objects.create(owner=self.owner, name="Private")
        self.sign_in("other@example.test", "Other-password-123")
        self.assertEqual(self.authorize(workspace.pk).status_code, 403)
        self.assertEqual(self.authorize("unknown").status_code, 404)

    def test_signed_out_requests_do_not_reach_collaboration(self):
        workspace = Workspace.objects.create(owner=self.owner, name="Private")
        self.assertEqual(self.client.get("/api/current-user").status_code, 403)
        self.assertEqual(self.client.get("/api/notes/me").status_code, 403)
        self.assertEqual(self.insert("No").status_code, 403)
        self.assertEqual(self.authorize(workspace.pk).status_code, 403)

    def test_logout_revokes_session_and_does_not_expose_other_user(self):
        self.sign_in()
        previous_session = self.client.cookies[settings.SESSION_COOKIE_NAME].value
        self.assertEqual(self.sign_out().status_code, 401)
        self.assertFalse(
            self.client.get("/api/auth/browser/v1/auth/session").json()["meta"]["is_authenticated"]
        )
        old_client = Client()
        old_client.cookies[settings.SESSION_COOKIE_NAME] = previous_session
        self.assertEqual(old_client.get("/api/notes/me").status_code, 403)
        self.sign_in("other@example.test", "Other-password-123")
        self.assertEqual(
            self.client.get("/api/auth/browser/v1/auth/session").json()["data"]["user"]["id"],
            self.other.pk,
        )

    def test_login_and_note_operations_enforce_csrf(self):
        self.assertEqual(
            self.client.post(
                "/api/auth/browser/v1/auth/login", {}, content_type="application/json"
            ).status_code,
            403,
        )
        self.assertEqual(
            self.post(
                "/api/auth/browser/v1/auth/login",
                {"email": self.owner.email, "password": "Owner-password-123"},
                HTTP_ORIGIN="https://untrusted.test",
            ).status_code,
            403,
        )
        self.sign_in()
        self.assertEqual(self.client.delete("/api/auth/browser/v1/auth/session").status_code, 403)
        self.assertEqual(self.client.get("/api/auth/browser/v1/auth/session").status_code, 200)
        self.assertEqual(
            self.client.post(
                "/api/notes",
                json.dumps(self.insertion("Tokenless")),
                content_type="application/json",
            ).status_code,
            403,
        )
        self.assertEqual(self.insert("Bad", HTTP_ORIGIN="https://untrusted.test").status_code, 403)
        self.assertFalse(Workspace.objects.filter(name__in=["Tokenless", "Bad"]).exists())
        self.assertEqual(self.insert("Good", HTTP_ORIGIN="http://testserver").status_code, 200)

    def test_invalid_password_and_operations_do_not_mutate_state(self):
        self.assertEqual(
            self.post(
                "/api/auth/browser/v1/auth/login", {"email": self.owner.email, "password": "wrong"}
            ).status_code,
            400,
        )
        self.sign_in()
        before = Workspace.objects.count()
        self.assertEqual(self.post("/api/notes", {"operations": "x"}).status_code, 400)
        token = self.client.get("/api/config").json()["csrfToken"]
        for body, content_type, expected in [
            ("{", "application/json", 400),
            ("[]", "application/json", 400),
            ("operations=Invalid", "application/x-www-form-urlencoded", 415),
        ]:
            with self.subTest(body=body):
                response = self.client.post(
                    "/api/notes", body, content_type=content_type, HTTP_X_CSRFTOKEN=token
                )
                self.assertEqual(response.status_code, expected)
        self.assertEqual(Workspace.objects.count(), before)

    def test_admin_requires_staff_and_exposes_django_models(self):
        self.sign_in()
        self.assertEqual(self.client.get("/admin/").status_code, 302)
        self.sign_out()
        with patch.dict(os.environ, {"DJANGO_SUPERUSER_PASSWORD": "Admin-password-123"}):
            call_command(
                "createsuperuser",
                email="Admin@Example.test",
                interactive=False,
                stdout=io.StringIO(),
            )
        self.sign_in("admin@example.test", "Admin-password-123")
        self.assertEqual(self.client.get("/admin/").status_code, 200)
        self.assertTrue(
            self.client.get("/api/auth/browser/v1/auth/session").json()["data"]["user"]["is_staff"]
        )
        other_workspace = Workspace.objects.create(owner=self.other, name="Other")
        self.assertEqual(self.authorize(other_workspace.pk).status_code, 403)
        self.assertEqual(self.client.get("/admin/accounts/user/add/").status_code, 200)
        self.assertEqual(self.client.get("/admin/documents/document/").status_code, 200)
        token = self.client.get("/api/config").json()["csrfToken"]
        response = self.client.post(
            "/admin/accounts/user/add/",
            {
                "email": "Created@Example.test",
                "password1": "Created-account-password-123",
                "password2": "Created-account-password-123",
                "csrfmiddlewaretoken": token,
            },
        )
        self.assertEqual(response.status_code, 302)
        self.sign_out()
        self.assertEqual(
            self.sign_in("created@example.test", "Created-account-password-123").status_code, 200
        )

    def test_admin_deletes_an_account_that_still_owns_an_editor_document(self):
        Document.objects.create(owner=self.other)
        admin_user = User.objects.create_superuser("admin@example.test", "Admin-password-123")
        self.client.force_login(admin_user)
        token = self.client.get("/api/config").json()["csrfToken"]
        response = self.client.post(
            f"/admin/accounts/user/{self.other.pk}/delete/",
            {"post": "yes", "csrfmiddlewaretoken": token},
        )
        self.assertEqual(response.status_code, 302)
        self.assertFalse(User.objects.filter(pk=self.other.pk).exists())
        self.assertFalse(Document.objects.filter(owner_id=self.other.pk).exists())

    def test_private_signup_is_not_enabled_by_installing_allauth(self):
        response = self.post(
            "/api/auth/browser/v1/auth/signup",
            {"email": "new@example.test", "password": "New-account-password-123"},
        )
        self.assertEqual(response.status_code, 404)
        self.assertFalse(User.objects.filter(email="new@example.test").exists())
        flows = self.client.get("/api/auth/browser/v1/auth/session").json()["data"]["flows"]
        self.assertNotIn({"id": "signup"}, flows)

    def test_fixture_reset_preserves_unrelated_accounts(self):
        workspace = Workspace.objects.create(owner=self.owner, name="Replace")
        unrelated = Workspace.objects.create(owner=self.other, name="Keep")
        self.sign_in()
        call_command("reset_fixture_users", "--email", self.owner.email)
        self.assertFalse(User.objects.filter(pk=self.owner.pk).exists())
        self.assertFalse(Workspace.objects.filter(pk=workspace.pk).exists())
        self.assertTrue(Workspace.objects.filter(pk=unrelated.pk, owner=self.other).exists())
        self.assertEqual(self.client.get("/api/current-user").status_code, 403)

    def test_provisioned_account_uses_allauth_identity_and_keeps_existing_credentials(self):
        call_command(
            "provision_user",
            "--email=Provisioned@Example.test",
            "--password=Provisioned-password-123",
            "--name=Provisioned",
            "--admin",
        )
        user = User.objects.get(email="provisioned@example.test")
        self.assertTrue(
            EmailAddress.objects.filter(user=user, primary=True, verified=True).exists()
        )
        self.assertEqual(user.first_name, "Provisioned")
        call_command(
            "provision_user",
            "--email=provisioned@example.test",
            "--password=Replacement-password-123",
        )
        user.refresh_from_db()
        self.assertEqual(user.first_name, "Provisioned")
        response = self.sign_in("provisioned@example.test", "Provisioned-password-123")
        self.assertTrue(response.json()["data"]["user"]["is_staff"])
