from unittest.mock import patch

from accounts.models import User
from django.contrib.auth.models import Permission
from django.core.cache import cache
from django.test import TestCase
from rest_framework.throttling import ScopedRateThrottle

from .models import Workspace, WorkspaceMember


class WorkspaceSharingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        use_workspaces = Permission.objects.get(codename="use_workspaces")
        cls.owner = User.objects.create_user("owner@example.test", first_name="Olga")
        cls.member = User.objects.create_user("member@example.test", first_name="Mia")
        cls.other = User.objects.create_user("other@example.test")
        for user in (cls.owner, cls.member, cls.other):
            user.user_permissions.add(use_workspaces)

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Team", owner=self.owner)
        self.access = f"/api/workspaces/{self.workspace.pk}/access"
        # Additions are rate limited per user, and the count outlives each test's transaction.
        cache.clear()

    def share(self, user, email):
        self.client.force_login(user)
        return self.client.post(self.access, {"email": email}, content_type="application/json")

    def listing(self, user):
        self.client.force_login(user)
        response = self.client.get("/api/workspaces")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_the_owner_adds_a_member_by_email_once(self):
        added = {
            "workspaceId": self.workspace.pk,
            "memberUserId": str(self.member.pk),
            "email": "member@example.test",
            "name": "Mia",
        }
        with patch("workspaces.views.notify_document_list_changed") as notify:
            first = self.share(self.owner, " MEMBER@example.test ")
            again = self.share(self.owner, "member@example.test")

        self.assertEqual([first.json(), again.json()], [added, added])
        notify.assert_called_once_with({self.owner.pk, self.member.pk})
        self.assertEqual(
            self.listing(self.owner),
            [{"id": self.workspace.pk, "sharedBy": None, "members": [added]}],
        )
        owner = {"userId": str(self.owner.pk), "email": "owner@example.test", "name": "Olga"}
        self.assertEqual(
            self.listing(self.member), [{"id": self.workspace.pk, "sharedBy": owner, "members": []}]
        )
        self.assertEqual(self.listing(self.other), [])

    def test_only_the_owner_adds_members_and_only_existing_accounts(self):
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)

        for user, email, status, body in (
            (self.member, "other@example.test", 403, None),
            (self.other, "other@example.test", 404, None),
            (
                self.owner,
                "nobody@example.test",
                400,
                {"email": ["No account with this email exists on this server."]},
            ),
            (self.owner, "owner@example.test", 400, {"email": ["You already own this workspace."]}),
        ):
            with self.subTest(user=user.email, email=email):
                response = self.share(user, email)
                self.assertEqual(response.status_code, status)
                if body:
                    self.assertEqual(response.json(), body)
        self.assertEqual(
            list(self.workspace.members.values_list("user", flat=True)), [self.member.pk]
        )

    def test_additions_are_rate_limited_whether_or_not_the_account_exists(self):
        with patch.object(ScopedRateThrottle, "THROTTLE_RATES", {"workspace_member": "2/hour"}):
            self.share(self.owner, "nobody@example.test")
            self.share(self.owner, "nobody@example.test")
            limited = self.share(self.owner, "member@example.test")

        self.assertEqual(limited.status_code, 429)
        self.assertFalse(self.workspace.members.exists())

    def test_users_without_workspaces_cant_list_them(self):
        self.member.user_permissions.clear()
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)
        self.client.force_login(self.member)

        self.assertEqual(self.client.get("/api/workspaces").status_code, 403)
