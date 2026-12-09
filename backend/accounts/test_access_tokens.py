import re
from datetime import datetime
from unittest import mock

from django.test import TestCase
from django.utils import timezone
from workspaces.models import Workspace, WorkspaceMember

from . import access_tokens
from .models import AccessToken, User

PAGE = "/accounts/apps-and-tokens/"


class AccessTokensPageTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("owner@example.test", "Owner-password-123")
        self.client.force_login(self.user)

    def test_a_created_token_is_shown_once_and_works_until_revoked(self):
        created = self.client.post(PAGE, {"name": "Laptop"}, follow=True)
        self.assertEqual(created.redirect_chain, [(PAGE, 302)])
        token = re.search(r'value="(remdo_pat_[^"]+)"', created.content.decode())[1]
        listed = self.client.get(PAGE)
        self.assertContains(listed, "Laptop")
        self.assertContains(listed, "Never used")
        self.assertNotContains(listed, token)

        access_token = access_tokens.authenticate(token)
        self.assertEqual(access_token.user, self.user)
        self.assertContains(self.client.get(PAGE), "Never used")
        home = Workspace.objects.accessible_to(self.user).get()
        self.assertEqual(access_tokens.read(access_token, home.pk), home)
        self.assertContains(self.client.get(PAGE), "Last used")

        revoke = re.search(r'name="revoke"\s+value="(\d+)"', listed.content.decode())[1]
        self.client.post(PAGE, {"revoke": revoke})
        self.assertContains(self.client.get(PAGE), "You have no access tokens.")
        self.assertIsNone(access_tokens.authenticate(token))

    def test_an_unnamed_token_is_named_after_its_creation_date(self):
        created_at = timezone.make_aware(datetime(2026, 12, 8, 12))
        with mock.patch("django.utils.timezone.now", return_value=created_at):
            access_tokens.issue(self.user, "  ")

        self.assertEqual(self.user.access_tokens.get().name, "Access token · 8 Dec 2026")

    def test_a_name_with_nul_characters_is_kept_without_them(self):
        self.client.post(PAGE, {"name": "Lap\0top"})

        self.assertEqual(self.user.access_tokens.get().name, "Laptop")

    def test_a_user_holds_at_most_the_token_limit(self):
        for _ in range(access_tokens.LIMIT):
            access_tokens.issue(self.user, "Laptop")

        page = self.client.post(PAGE, {"name": "One more"}, follow=True)

        self.assertEqual(self.user.access_tokens.count(), access_tokens.LIMIT)
        self.assertContains(page, "Revoke one to create another.")
        self.assertNotContains(page, "remdo_pat_")

    def test_a_new_token_is_shown_only_to_the_account_that_created_it(self):
        self.client.post(PAGE, {"name": "Laptop"})
        other = User.objects.create_user("other@example.test", "Other-password-123")
        self.client.force_login(other)

        self.assertNotContains(self.client.get(PAGE), "remdo_pat_")

    def test_another_users_token_cant_be_revoked(self):
        other = User.objects.create_user("other@example.test", "Other-password-123")
        token = access_tokens.issue(other, "Laptop")

        self.client.post(PAGE, {"revoke": str(other.access_tokens.get().pk)})

        self.assertEqual(access_tokens.authenticate(token).user, other)

    def test_the_api_creates_a_working_token_up_to_the_limit(self):
        created = self.client.post("/api/tokens")

        self.assertEqual(created.status_code, 201)
        self.assertEqual(access_tokens.authenticate(created.json()["token"]).notebook, None)
        for _ in range(access_tokens.LIMIT - 1):
            access_tokens.issue(self.user, "Laptop")
        self.assertEqual(self.client.post("/api/tokens").status_code, 409)

    def test_a_token_reaches_every_notebook_or_the_one_chosen(self):
        notes = Workspace.objects.create(name="Notes", owner=self.user)
        plans = Workspace.objects.create(name="Plans", owner=self.user)
        self.client.post(PAGE, {"name": "Everywhere"})
        self.client.post(PAGE, {"name": "Backup", "notebook": plans.pk})

        page = self.client.get(PAGE)
        self.assertContains(page, "All notebooks · Can view")
        self.assertContains(page, "Only “Plans” · Can view")
        everywhere, backup = self.user.access_tokens.all()
        self.assertLessEqual({notes, plans}, set(access_tokens.notebooks(everywhere)))
        self.assertCountEqual(access_tokens.notebooks(backup), [plans])

    def test_a_refused_read_is_not_a_use(self):
        notes = Workspace.objects.create(name="Notes", owner=self.user)
        plans = Workspace.objects.create(name="Plans", owner=self.user)
        access_tokens.issue(self.user, "Backup", notes.pk)
        backup = self.user.access_tokens.get()

        self.assertIsNone(access_tokens.read(backup, plans.pk))

        backup.refresh_from_db()
        self.assertIsNone(backup.last_used_at)

    def test_a_notebook_the_user_cant_open_creates_no_token(self):
        other = User.objects.create_user("other@example.test", "Other-password-123")
        theirs = Workspace.objects.create(name="Secret plans", owner=other)

        page = self.client.post(PAGE, {"name": "Sneaky", "notebook": theirs.pk}, follow=True)

        self.assertContains(
            page, "<p>No token was created: you can't open that notebook.</p>", html=True
        )
        self.assertIsNone(access_tokens.issue(self.user, "Sneaky", theirs.pk))
        self.assertFalse(self.user.access_tokens.exists())

    def test_a_notebook_the_user_can_no_longer_open_is_shown_without_its_name(self):
        owner = User.objects.create_user("owner2@example.test", "Owner-password-123")
        shared = Workspace.objects.create(name="Shared plans", owner=owner)
        WorkspaceMember.objects.create(workspace=shared, user=self.user)
        access_tokens.issue(self.user, "Laptop", shared.pk)
        WorkspaceMember.objects.filter(user=self.user).delete()

        page = self.client.get(PAGE)

        self.assertContains(page, "A notebook you can't open · No access")
        self.assertNotContains(page, "Shared plans")

    def test_deleting_a_notebook_deletes_the_tokens_limited_to_it(self):
        notes = Workspace.objects.create(name="Notes", owner=self.user)
        access_tokens.issue(self.user, "Everywhere")
        access_tokens.issue(self.user, "Backup", notes.pk)

        notes.delete()

        self.assertQuerySetEqual(AccessToken.objects.values_list("name", flat=True), ["Everywhere"])

    def test_the_api_lists_the_tokens_that_reach_a_notebook(self):
        notes = Workspace.objects.create(name="Notes", owner=self.user)
        plans = Workspace.objects.create(name="Plans", owner=self.user)
        access_tokens.issue(self.user, "Everywhere")
        access_tokens.issue(self.user, "Notes only", notes.pk)
        access_tokens.issue(self.user, "Plans only", plans.pk)
        other = User.objects.create_user("other@example.test", "Other-password-123")
        access_tokens.issue(other, "Theirs")

        listed = self.client.get(f"/api/notebooks/{notes.pk}/tokens").json()

        self.assertEqual([token["name"] for token in listed], ["Everywhere", "Notes only"])
        self.assertEqual(listed[1]["notebookId"], notes.pk)
        self.assertEqual(set(listed[0]), {"id", "name", "notebookId", "lastUsedAt"})
        theirs = Workspace.objects.create(name="Theirs", owner=other)
        self.assertEqual(self.client.get(f"/api/notebooks/{theirs.pk}/tokens").status_code, 404)

    def test_the_api_refuses_a_notebook_id_outside_the_id_alphabet(self):
        self.assertEqual(self.client.get("/api/notebooks/a%00b/tokens").status_code, 404)

    def test_signing_in_is_required(self):
        self.client.logout()

        response = self.client.get(PAGE)

        self.assertEqual(response.status_code, 302)
        self.assertTrue(response["Location"].startswith("/accounts/login/"))
