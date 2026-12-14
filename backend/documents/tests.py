from accounts.models import User
from django.test import Client, TestCase, override_settings

from .models import Document


@override_settings(ALLOWED_HOSTS=["testserver"], CSRF_TRUSTED_ORIGINS=["http://testserver"])
class EditorDocumentAdminTests(TestCase):
    def test_admin_deletes_an_account_that_still_owns_an_editor_document(self):
        other = User.objects.create_user("other@example.test", "Other-password-123")
        Document.objects.create(owner=other)
        client = Client(enforce_csrf_checks=True)
        client.force_login(
            User.objects.create_superuser("admin@example.test", "Admin-password-123")
        )
        self.assertEqual(client.get("/admin/documents/document/").status_code, 200)
        token = client.get("/api/config").json()["csrfToken"]
        response = client.post(
            f"/admin/accounts/user/{other.pk}/delete/",
            {"post": "yes", "csrfmiddlewaretoken": token},
        )
        self.assertEqual(response.status_code, 302)
        self.assertFalse(User.objects.filter(pk=other.pk).exists())
        self.assertFalse(Document.objects.filter(owner_id=other.pk).exists())
