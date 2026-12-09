from unittest.mock import patch

from accounts.models import User
from django.test import TestCase

from .models import LINK_KEY_HEADER, Workspace, WorkspaceMember
from .views import WorkspaceLinkView


class NotebookLinkTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", first_name="Olga")
        cls.member = User.objects.create_user("member@example.test")
        cls.other = User.objects.create_user("other@example.test")

    def setUp(self):
        self.workspace = Workspace.objects.create(name="Trip plan", owner=self.owner)
        WorkspaceMember.objects.create(workspace=self.workspace, user=self.member, role="view")
        self.link = f"/api/notebooks/{self.workspace.pk}/link"
        patcher = patch("workspaces.views.notify_link_changed")
        self.link_changed = patcher.start()
        self.addCleanup(patcher.stop)
        list_patcher = patch("workspaces.views.notify_document_list_changed")
        list_patcher.start()
        self.addCleanup(list_patcher.stop)

    def set_link(self, role, user=None):
        self.client.force_login(user or self.owner)
        return self.client.put(self.link, {"role": role}, content_type="application/json")

    def reset_link(self, user=None):
        self.client.force_login(user or self.owner)
        return self.client.post(self.link)

    def open_link(self, key, notebook_id=None):
        return self.client.get(
            f"/api/linked-notebooks/{notebook_id or self.workspace.pk}",
            headers={LINK_KEY_HEADER: key} if key is not None else {},
        )

    def sharing_link(self, user):
        self.client.force_login(user)
        listed = self.client.get("/api/notebooks").json()
        return next(entry["link"] for entry in listed if entry["id"] == self.workspace.pk)

    def test_turning_the_link_on_opens_the_notebook_to_anyone_holding_it(self):
        link = self.set_link("view").json()
        self.client.logout()

        self.assertEqual(link["role"], "view")
        self.assertEqual(len(link["key"]), 22)
        self.assertEqual(
            self.open_link(link["key"]).json(),
            {"id": self.workspace.pk, "name": "Trip plan", "sharedBy": "Olga"},
        )
        self.client.force_login(self.other)
        self.assertEqual(self.open_link(link["key"]).status_code, 200)
        self.assertEqual(self.sharing_link(self.owner), link)
        self.assertIsNone(self.sharing_link(self.member))

    def test_a_link_that_opens_nothing_is_refused_like_a_missing_notebook(self):
        key = self.set_link("view").json()["key"]
        other = Workspace.objects.create(name="Other", owner=self.owner)
        self.client.logout()

        refusals = [
            self.open_link(key[:-1] + ("a" if key[-1] != "a" else "b")),
            self.open_link(""),
            self.open_link(None),
            self.open_link("é"),
            self.open_link(key, notebook_id=other.pk),
            self.open_link(key, notebook_id="missing"),
        ]
        self.set_link("none")
        refusals.append(self.open_link(key))

        self.assertEqual(
            {(r.status_code, r.content) for r in refusals}, {(404, refusals[0].content)}
        )

    def test_reset_and_no_access_cut_off_the_old_key_and_close_its_connections(self):
        first = self.set_link("view").json()["key"]
        self.assertEqual(self.set_link("view").json()["key"], first)
        self.link_changed.assert_not_called()

        second = self.reset_link().json()["key"]
        self.assertEqual(self.link_changed.call_count, 1)
        self.set_link("none")
        self.assertEqual(self.link_changed.call_count, 2)
        third = self.set_link("view").json()["key"]

        self.assertEqual(self.link_changed.call_count, 2)
        self.assertEqual(len({first, second, third}), 3)
        self.client.logout()
        self.assertEqual(
            [self.open_link(key).status_code for key in (first, second, third)], [404, 404, 200]
        )

    def test_a_change_landing_after_the_read_wins_over_the_request(self):
        concurrent = "c" * 22

        def issue_after_another_request():
            Workspace.objects.filter(pk=self.workspace.pk).update(link_key=concurrent)
            return "n" * 22

        with patch("workspaces.views.link_key", issue_after_another_request):
            link = self.set_link("view").json()

        self.assertEqual(link, {"role": "view", "key": concurrent})
        self.link_changed.assert_not_called()

    def test_no_access_and_reset_end_a_key_stored_after_the_read(self):
        read = WorkspaceLinkView.owned
        stored_since = iter("st")

        def read_then_reset_elsewhere(view, refusal):
            workspace = read(view, refusal)
            Workspace.objects.filter(pk=workspace.pk).update(link_key=next(stored_since) * 22)
            return workspace

        self.set_link("view")
        with patch.object(WorkspaceLinkView, "owned", read_then_reset_elsewhere):
            reset = self.reset_link().json()
            off = self.set_link("none").json()

        self.assertNotEqual(reset["key"], "s" * 22)
        self.assertEqual(off, {"role": "none", "key": None})
        self.assertEqual(
            [self.open_link(key).status_code for key in ("s" * 22, "t" * 22, reset["key"])],
            [404, 404, 404],
        )

    def test_a_notebook_deleted_since_the_read_is_not_found(self):
        read = WorkspaceLinkView.owned

        def read_then_delete_elsewhere(view, refusal):
            workspace = read(view, refusal)
            Workspace.objects.filter(pk=workspace.pk).delete()
            return workspace

        with patch.object(WorkspaceLinkView, "owned", read_then_delete_elsewhere):
            self.assertEqual(self.set_link("view").status_code, 404)

    def test_only_the_owner_sets_or_resets_the_link(self):
        self.assertEqual(self.reset_link().status_code, 400)

        for user, status in ((self.member, 403), (self.other, 404)):
            with self.subTest(user=user.email):
                self.assertEqual(self.set_link("view", user).status_code, status)
                self.assertEqual(self.reset_link(user).status_code, status)
        self.workspace.refresh_from_db()
        self.assertEqual(self.workspace.link_key, "")

    def test_the_key_authenticates_no_note_operation(self):
        key = self.set_link("view").json()["key"]
        self.client.logout()

        response = self.client.get(
            f"/api/notes/{self.workspace.pk}", headers={LINK_KEY_HEADER: key}
        )

        self.assertIn(response.status_code, (401, 403))
