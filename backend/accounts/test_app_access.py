import secrets

from allauth.idp.oidc.models import Client, Token
from django.test import TestCase
from documents.errors import OperationError
from mcp_server import published
from notes import service as notes
from notes.core import Refusal
from workspaces.models import Workspace, WorkspaceMember
from workspaces.source import APPS_CAN_VIEW, APPS_CANT_CREATE

from .app_access import reach
from .delegated import delegated_user
from .models import AppNotebook, User


def bearer_value(user):
    value = secrets.token_urlsafe()
    token = Token(type=Token.Type.ACCESS_TOKEN, user=user, scopes="openid")
    token.set_value(value)
    token.save()
    return value


class AppAccessTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(email="owner@example.test", password="pw-123456789")
        self.other = User.objects.create_user(email="other@example.test")
        self.value = bearer_value(self.user)
        self.own = Workspace.objects.create(owner=self.user, name="Own")
        self.edited = Workspace.objects.create(owner=self.other, name="Edited")
        self.viewed = Workspace.objects.create(owner=self.other, name="Viewed")
        WorkspaceMember.objects.create(workspace=self.edited, user=self.user, role="edit")
        WorkspaceMember.objects.create(workspace=self.viewed, user=self.user, role="view")

    def bearer(self):
        return {"Authorization": f"Bearer {self.value}"}

    def app(self):
        return delegated_user(f"Bearer {self.value}")

    def limit(self, other="none", **listed):
        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False, apps_other_role=other)
        for notebook, role in listed.items():
            AppNotebook.objects.create(user=self.user, notebook=getattr(self, notebook), role=role)

    def reached(self):
        return {document["title"] for document in published.list_documents(self.app())}

    def append(self, notebook, actor=None):
        published.append_children(actor or self.app(), notebook.pk, None, [{"text": "x"}])

    def refusal(self, change):
        with self.assertRaises((OperationError, Refusal)) as refused:
            change()
        return refused.exception

    def test_apps_reach_what_the_user_can_by_default(self):
        self.assertTrue(User.objects.get(pk=self.user.pk).apps_edit_all)
        self.assertLessEqual({"Own", "Edited", "Viewed"}, self.reached())
        self.append(self.own)
        self.append(self.edited)
        self.assertEqual(
            str(self.refusal(lambda: self.append(self.viewed))),
            "You can view this notebook, not change it.",
        )

    def test_limited_apps_reach_listed_notebooks_at_their_role_and_others_at_the_base(self):
        self.limit(own="edit", edited="view")

        self.assertEqual(self.reached(), {"Own", "Edited"})
        self.append(self.own)
        refused = self.refusal(lambda: self.append(self.edited))
        self.assertEqual((refused.code, str(refused)), ("PERMISSION_DENIED", APPS_CAN_VIEW))
        self.assertEqual(self.refusal(lambda: self.append(self.viewed)).code, "NOT_FOUND")

        User.objects.filter(pk=self.user.pk).update(apps_other_role="view")
        self.assertIn("Viewed", self.reached())
        self.assertEqual(self.refusal(lambda: self.append(self.viewed)).code, "PERMISSION_DENIED")

    def test_an_app_never_does_more_than_its_user(self):
        self.limit(viewed="edit")

        refused = self.refusal(lambda: self.append(self.viewed))

        self.assertEqual(str(refused), "You can view this notebook, not change it.")

    def test_an_app_that_can_view_its_users_notebook_cant_delete_share_or_list_members(self):
        WorkspaceMember.objects.create(workspace=self.own, user=self.other, role="edit")
        self.own.link_key = "k" * 22
        self.own.save(update_fields=["link_key"])
        self.limit(own="view")

        delete = [{"op": "delete", "target": self.own.pk, "withChildren": True}]
        refused = self.refusal(lambda: notes.call(self.app(), delete))
        shared = self.client.post(
            f"/api/notebooks/{self.own.pk}/access",
            {"email": "other@example.test", "role": "view"},
            headers=self.bearer(),
            content_type="application/json",
        )
        link = f"/api/notebooks/{self.own.pk}/link"
        linked = [
            self.client.put(
                link, {"role": "none"}, content_type="application/json", headers=self.bearer()
            ),
            self.client.post(link, headers=self.bearer()),
        ]
        removed = self.client.delete(
            f"/api/notebooks/{self.own.pk}/members/{self.other.pk}", headers=self.bearer()
        )
        listed = self.client.get("/api/notebooks", headers=self.bearer()).json()

        self.assertTrue(Workspace.objects.filter(pk=self.own.pk).exists())
        self.assertEqual((refused.code, str(refused)), ("PERMISSION_DENIED", APPS_CAN_VIEW))
        self.assertEqual((shared.status_code, shared.json()["detail"]), (403, APPS_CAN_VIEW))
        self.assertEqual((removed.status_code, removed.json()["detail"]), (403, APPS_CAN_VIEW))
        self.assertEqual(WorkspaceMember.objects.get(workspace=self.own).role, "edit")
        self.assertEqual(
            [(response.status_code, response.json()["detail"]) for response in linked],
            [(403, APPS_CAN_VIEW)] * 2,
        )
        self.own.refresh_from_db()
        self.assertEqual(self.own.link_key, "k" * 22)
        self.assertEqual(
            listed,
            [{"id": self.own.pk, "sharedBy": None, "role": "view", "members": [], "link": None}],
        )

    def test_limited_apps_create_no_notebook(self):
        self.limit(other="view")

        refused = self.refusal(lambda: published.create_document(self.app(), "New"))

        self.assertEqual(notes.read(self.app(), depth=0)["operations"], ["read"])
        self.assertEqual((refused.code, str(refused)), ("PERMISSION_DENIED", APPS_CANT_CREATE))
        self.assertFalse(Workspace.objects.filter(name="New").exists())

    def test_the_api_reaches_only_what_apps_can(self):
        self.limit(own="edit")

        listed = self.client.get("/api/notebooks", headers=self.bearer()).json()
        missing = self.client.get(f"/api/notes/{self.edited.pk}", headers=self.bearer())

        self.assertEqual([notebook["id"] for notebook in listed], [self.own.pk])
        self.assertEqual(missing.status_code, 404)

    def test_the_session_and_access_tokens_ignore_app_access(self):
        self.limit()
        self.client.force_login(self.user)

        listed = self.client.get("/api/notebooks").json()
        self.append(self.edited, actor=User.objects.get(pk=self.user.pk))

        self.assertLessEqual(
            {self.own.pk, self.edited.pk, self.viewed.pk}, {notebook["id"] for notebook in listed}
        )


class AppsAndTokensPageTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(email="owner@example.test")
        self.other = User.objects.create_user(email="other@example.test")
        self.own = Workspace.objects.create(owner=self.user, name="Own")
        self.viewed = Workspace.objects.create(owner=self.other, name="Viewed")
        WorkspaceMember.objects.create(workspace=self.viewed, user=self.user, role="view")
        self.client.force_login(self.user)

    def post(self, **data):
        return self.client.post("/accounts/apps-and-tokens/", data, follow=True)

    def user_now(self):
        return User.objects.get(pk=self.user.pk)

    def test_apps_are_limited_and_given_listed_notebooks_on_the_page(self):
        self.post(apps_edit_all="off")
        page = self.post(app_notebook=self.own.pk, app_role="edit")

        self.assertFalse(self.user_now().apps_edit_all)
        self.assertEqual(AppNotebook.objects.get(user=self.user).role, "edit")
        self.assertContains(page, "it acts as you and can edit 1 notebook, and no")

        self.post(app_notebook_remove=AppNotebook.objects.get(user=self.user).pk)
        self.post(apps_edit_all="on")
        self.assertFalse(AppNotebook.objects.exists())
        self.assertTrue(self.user_now().apps_edit_all)

    def test_letting_apps_view_other_notebooks_drops_listed_notebooks_they_only_view(self):
        self.post(apps_edit_all="off")
        self.post(app_notebook=self.own.pk, app_role="view")

        self.post(apps_other_view="on")

        self.assertEqual(self.user_now().apps_other_role, "view")
        self.assertFalse(AppNotebook.objects.exists())

    def test_apps_get_no_more_than_the_user_nor_a_notebook_the_user_cant_open(self):
        self.post(apps_edit_all="off")
        hidden = Workspace.objects.create(owner=self.other, name="Hidden")

        higher = self.post(app_notebook=self.viewed.pk, app_role="edit")
        unopened = self.post(app_notebook=hidden.pk, app_role="view")

        self.assertFalse(AppNotebook.objects.exists())
        self.assertContains(higher, "Apps can&#x27;t get more access to “Viewed” than you have.")
        self.assertContains(unopened, "Nothing was added: you can&#x27;t open that notebook.")

    def test_a_stale_add_form_changes_nothing(self):
        stale_edit_all = self.post(app_notebook=self.own.pk, app_role="edit")
        self.assertContains(
            stale_edit_all, "Nothing was added: apps can already edit all notebooks."
        )

        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False, apps_other_role="view")
        AppNotebook.objects.create(user=self.user, notebook=self.own, role="edit")
        self.post(app_notebook=self.own.pk, app_role="view")

        self.assertEqual(AppNotebook.objects.get(user=self.user).role, "edit")

    def test_a_listed_notebook_shows_what_apps_can_do_now(self):
        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False)
        AppNotebook.objects.create(user=self.user, notebook=self.viewed, role="view")
        WorkspaceMember.objects.filter(user=self.user).delete()

        page = self.client.get("/accounts/apps-and-tokens/")

        self.assertContains(page, "A notebook you can't open")
        self.assertNotContains(page, "Viewed")

    def test_reach_states_what_apps_can_do(self):
        user = self.user_now()
        self.assertEqual(
            reach(user), "can view and edit every notebook you can open, including new ones"
        )
        User.objects.filter(pk=user.pk).update(apps_edit_all=False)
        self.assertEqual(reach(self.user_now()), "can't reach any of your notebooks")
        AppNotebook.objects.create(user=user, notebook=self.own, role="edit")
        AppNotebook.objects.create(user=user, notebook=self.viewed, role="edit")
        self.assertEqual(
            reach(self.user_now()),
            "can edit 1 notebook and view 1 notebook, and no other notebook, including new ones",
        )
        User.objects.filter(pk=user.pk).update(apps_other_role="view")
        self.assertEqual(
            reach(self.user_now()),
            "can edit 1 notebook and view every other notebook you can open, including new ones",
        )


class NotebookAppAccessApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(email="owner@example.test")
        self.other = User.objects.create_user(email="other@example.test")
        self.own = Workspace.objects.create(owner=self.user, name="Own")
        self.viewed = Workspace.objects.create(owner=self.other, name="Viewed")
        WorkspaceMember.objects.create(workspace=self.viewed, user=self.user, role="view")
        self.client.force_login(self.user)

    def url(self, notebook):
        return f"/api/notebooks/{notebook.pk}/apps"

    def set_role(self, notebook, role, **headers):
        return self.client.post(
            self.url(notebook), {"role": role}, content_type="application/json", headers=headers
        )

    def test_apps_that_can_edit_all_notebooks_take_no_role_here(self):
        state = self.client.get(self.url(self.viewed)).json()

        self.assertEqual(state, {"allNotebooks": True, "role": "view", "roles": [], "apps": []})
        self.assertEqual(self.set_role(self.own, "view").status_code, 400)

    def test_apps_are_named_by_their_metadata_host(self):
        client = Client.objects.create(id="https://claude.example/client.json", name="Claude")
        Token.objects.create(
            type=Token.Type.ACCESS_TOKEN, user=self.user, client=client, hash="connected"
        )

        apps = self.client.get(self.url(self.own)).json()["apps"]

        self.assertEqual(apps, ["claude.example (“Claude”)"])

    def test_a_notebook_gives_apps_a_role_from_the_base_up_to_the_users(self):
        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False)

        self.assertEqual(self.client.get(self.url(self.viewed)).json()["roles"], ["none", "view"])
        raised = self.set_role(self.own, "edit").json()
        self.assertEqual((raised["role"], raised["roles"]), ("edit", ["none", "view", "edit"]))
        self.assertEqual(AppNotebook.objects.get(user=self.user).role, "edit")
        self.assertEqual(self.set_role(self.viewed, "edit").status_code, 400)

        self.assertEqual(self.set_role(self.own, "none").json()["role"], "none")
        self.assertFalse(AppNotebook.objects.exists())

    def test_a_connected_app_cant_change_what_apps_can_do(self):
        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False)
        self.client.logout()
        response = self.set_role(
            self.own, "edit", Authorization=f"Bearer {bearer_value(self.user)}"
        )

        self.assertIn(response.status_code, (401, 403))
        self.assertFalse(AppNotebook.objects.exists())
