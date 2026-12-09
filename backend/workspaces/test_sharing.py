from unittest.mock import patch

from accounts.models import User
from django.core.cache import cache
from django.test import TestCase, override_settings

from .models import Workspace, WorkspaceMember


class WorkspaceSharingTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", first_name="Olga")
        cls.member = User.objects.create_user("member@example.test", first_name="Mia")
        cls.other = User.objects.create_user("other@example.test")

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Team", owner=self.owner)
        self.access = f"/api/notebooks/{self.workspace.pk}/access"

    def share(self, user, email, **role):
        self.client.force_login(user)
        return self.client.post(
            self.access, {"email": email, **role}, content_type="application/json"
        )

    def listing(self, user):
        self.client.force_login(user)
        response = self.client.get("/api/notebooks")
        self.assertEqual(response.status_code, 200)
        return [entry for entry in response.json() if entry["id"] == self.workspace.pk]

    def test_the_owner_adds_a_member_by_email_once(self):
        added = {
            "notebookId": self.workspace.pk,
            "memberUserId": str(self.member.pk),
            "email": "member@example.test",
            "name": "Mia",
            "role": "edit",
        }
        with patch("workspaces.views.notify_document_list_changed") as notify:
            first = self.share(self.owner, " MEMBER@example.test ")
            again = self.share(self.owner, "member@example.test")

        self.assertEqual([first.json(), again.json()], [added, added])
        notify.assert_called_once_with({self.owner.pk, self.member.pk})
        self.assertEqual(
            self.listing(self.owner),
            [
                {
                    "id": self.workspace.pk,
                    "sharedBy": None,
                    "role": "owner",
                    "members": [added],
                    "link": {"role": "none", "key": None},
                }
            ],
        )
        owner = {"userId": str(self.owner.pk), "email": "owner@example.test", "name": "Olga"}
        self.assertEqual(
            self.listing(self.member),
            [
                {
                    "id": self.workspace.pk,
                    "sharedBy": owner,
                    "role": "edit",
                    "members": [],
                    "link": None,
                }
            ],
        )
        self.assertEqual(self.listing(self.other), [])

    def test_adding_a_member_again_sets_their_role_and_closes_their_connections(self):
        with (
            patch("workspaces.views.notify_document_list_changed") as list_changed,
            patch("workspaces.views.notify_access_changed") as access_changed,
        ):
            added = self.share(self.owner, "member@example.test", role="view")
            again = self.share(self.owner, "member@example.test", role="view")
            access_changed.assert_not_called()
            promoted = self.share(self.owner, "member@example.test", role="edit")

        self.assertEqual(
            [added.json()["role"], again.json()["role"], promoted.json()["role"]],
            ["view", "view", "edit"],
        )
        access_changed.assert_called_once_with(self.workspace.pk, self.member.pk)
        self.assertEqual(list_changed.call_count, 2)
        self.assertEqual(self.listing(self.member)[0]["role"], "edit")

    def test_the_owner_removes_a_member_closing_their_connections(self):
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)
        removal = f"/api/notebooks/{self.workspace.pk}/members/{self.member.pk}"
        self.client.force_login(self.owner)

        with (
            patch("workspaces.views.notify_document_list_changed") as list_changed,
            patch("workspaces.views.notify_access_changed") as access_changed,
        ):
            removed = self.client.delete(removal)
            again = self.client.delete(removal)

        self.assertEqual([removed.status_code, again.status_code], [204, 204])
        access_changed.assert_called_once_with(self.workspace.pk, str(self.member.pk))
        list_changed.assert_called_once_with({self.owner.pk, self.member.pk})
        self.assertEqual(self.listing(self.owner)[0]["members"], [])
        self.assertEqual(self.listing(self.member), [])

    def test_only_the_owner_removes_members(self):
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member, role="edit")
        removal = f"/api/notebooks/{self.workspace.pk}/members/{self.member.pk}"

        for user, status in ((self.member, 403), (self.other, 404)):
            with self.subTest(user=user.email):
                self.client.force_login(user)
                self.assertEqual(self.client.delete(removal).status_code, status)
        self.assertTrue(self.workspace.members.filter(user=self.member).exists())

    def test_only_the_owner_adds_members_and_only_existing_accounts(self):
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member)

        for user, email, status, body in (
            (self.member, "other@example.test", 403, None),
            (self.other, "other@example.test", 404, None),
            (
                self.owner,
                "nobody@example.test",
                400,
                {"email": ["No account uses this address."], "noAccount": True},
            ),
            (self.owner, "owner@example.test", 400, {"email": ["You already own this notebook."]}),
        ):
            with self.subTest(user=user.email, email=email):
                response = self.share(user, email)
                self.assertEqual(response.status_code, status)
                if body:
                    self.assertEqual(response.json(), body)
        self.assertEqual(
            list(self.workspace.members.values_list("user", flat=True)), [self.member.pk]
        )

    @override_settings(ACCOUNT_RATE_LIMITS={"share_lookup": "2/h/user"})
    def test_additions_are_rate_limited_whether_or_not_the_account_exists(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.share(self.owner, "nobody@example.test")
        self.share(self.owner, "nobody@example.test")
        limited = self.share(self.owner, "member@example.test")

        self.assertEqual(limited.status_code, 429)
        self.assertFalse(self.workspace.members.exists())

    @override_settings(ACCOUNT_RATE_LIMITS={"share_lookup": "1/h/user"})
    def test_changing_a_members_role_looks_up_no_account(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.assertEqual(self.share(self.owner, "member@example.test").status_code, 200)

        changed = self.share(self.owner, "MEMBER@example.test", role="view")

        self.assertEqual(changed.status_code, 200)
        self.assertEqual(self.workspace.members.get().role, "view")
        self.assertEqual(self.share(self.owner, "nobody@example.test").status_code, 429)
