from accounts.models import User
from django.test import TestCase

from .models import Document


class EditorDocumentAdminTests(TestCase):
    def test_admin_deletes_an_account_that_still_owns_an_editor_document(self):
        other = User.objects.create_user("other@example.test", "Other-password-123")
        Document.objects.create(owner=other)
        self.client.force_login(
            User.objects.create_superuser("admin@example.test", "Admin-password-123")
        )
        self.assertEqual(self.client.get("/admin/documents/document/").status_code, 200)
        response = self.client.post(f"/admin/accounts/user/{other.pk}/delete/", {"post": "yes"})
        self.assertEqual(response.status_code, 302)
        self.assertFalse(User.objects.filter(pk=other.pk).exists())
        self.assertFalse(Document.objects.filter(owner_id=other.pk).exists())
