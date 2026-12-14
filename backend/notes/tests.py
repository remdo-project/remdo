from unittest.mock import patch

from accounts.models import User
from django.test import TestCase
from notebooks import store
from notebooks.models import Notebook, NotebookMember

from . import service as notes


class AccountRootAndReferenceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.notebook = Notebook.objects.create(name="Personal", owner=self.owner)

    def write(self, files):
        store.commit(
            self.notebook,
            self.owner,
            "",
            {path: (None, content.encode()) for path, content in files.items()},
        )

    def ref(self, path=""):
        return f"{self.notebook.pk}/{path}" if path else self.notebook.pk

    def test_references_name_the_account_root_notebooks_and_paths(self):
        self.write({"notes/a.md": "a\n"})

        for ref, kind in (
            ("me", "account"),
            (self.ref(), "notebook"),
            (self.ref("notes"), "folder"),
            (self.ref("notes/a.md"), "document"),
        ):
            with self.subTest(ref=ref):
                node = notes.read(self.owner, ref, depth=0)
                self.assertEqual((node["ref"], node["kind"]), (ref, kind))

    def test_malformed_references_are_refused(self):
        for ref in ("", "/a.md", f"{self.notebook.pk}/", f"{self.notebook.pk}_"):
            with self.subTest(ref=ref), self.assertRaises(notes.Refusal) as refusal:
                notes.read(self.owner, ref)
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_an_id_no_note_has_is_not_found(self):
        with self.assertRaises(notes.Refusal) as refusal:
            notes.read(self.owner, f"{self.notebook.pk}_k3x9")
        self.assertEqual(refusal.exception.code, "NOT_FOUND")

    def test_the_account_root_lists_notebooks_by_name(self):
        user = User.objects.create_user("new@example.test", "New-password-123")
        self.assertEqual(
            [child["text"] for child in notes.read(user, depth=1)["children"]], ["My notebook"]
        )
        for name in ("Team", "Home"):
            Notebook.objects.create(name=name, owner=user)

        root = notes.read(user, depth=1)

        self.assertEqual((root["kind"], root["text"]), ("account", "new@example.test"))
        self.assertEqual(root["operations"], ["read", "insert"])
        self.assertEqual(
            [child["text"] for child in root["children"]], ["Home", "My notebook", "Team"]
        )

    def test_inserting_under_the_account_root_creates_a_notebook(self):
        insert = {"op": "insert", "kind": "notebook", "text": "Team"}

        preview = notes.call(self.owner, [insert], dry_run=True)
        self.assertEqual(Notebook.objects.filter(owner=self.owner).count(), 2)

        result = notes.call(self.owner, [insert])
        [created] = Notebook.objects.filter(owner=self.owner, name="Team")
        self.assertEqual(result["results"], [{"ref": created.pk, "kind": "notebook"}])
        self.assertTrue(preview["dryRun"])
        self.assertEqual(
            [child["text"] for child in notes.read(self.owner)["children"]],
            ["My notebook", "Personal", "Team"],
        )

    def test_a_new_notebook_may_come_with_its_document(self):
        result = notes.call(
            self.owner, [{"op": "insert", "kind": "notebook", "text": "Trip", "content": "- a\n"}]
        )

        [created] = result["results"]
        notebook = Notebook.objects.get(pk=created["ref"])
        self.assertEqual(store.read(notebook, "README.md").content, b"- a\n")
        self.assertEqual(result["revision"], notebook.head)
        self.assertEqual(
            [(change["ref"], change["change"]) for change in result["changes"]],
            [(notebook.pk, "added"), (f"{notebook.pk}/README.md", "added")],
        )

    def test_refusals_name_the_account_root_as_an_account(self):
        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(self.owner, [{"op": "delete", "target": "me"}])

        self.assertEqual(str(refusal.exception), "target: an account doesn't offer delete.")

    def test_a_refusal_on_a_notebook_names_the_document_that_offers_the_operation(self):
        [created] = notes.call(self.owner, [{"op": "insert", "kind": "notebook", "text": "Trip"}])[
            "results"
        ]

        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(self.owner, [{"op": "insert", "parent": created["ref"], "markdown": "- a"}])

        self.assertEqual(
            str(refusal.exception),
            f"parent: a notebook doesn't offer insert; its document, {created['ref']}/README.md, "
            "does.",
        )

    def test_a_new_notebook_given_markdown_is_pointed_to_content(self):
        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(
                self.owner,
                [{"op": "insert", "kind": "notebook", "text": "Trip", "markdown": "- a\n"}],
            )

        self.assertEqual(
            str(refusal.exception),
            "markdown: a new notebook takes its document's Markdown as content.",
        )

    def test_the_account_root_holds_only_notebooks(self):
        for operation, code in (
            ({"op": "insert", "kind": "document", "text": "Plan"}, "INVALID_ARGUMENT"),
            ({"op": "insert", "kind": "notebook", "markdown": "- Plan\n"}, "INVALID_ARGUMENT"),
            ({"op": "delete", "target": "me"}, "INVALID_ARGUMENT"),
        ):
            with self.subTest(operation=operation), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, [operation])
            self.assertEqual((refusal.exception.code, refusal.exception.index), (code, 0))

    def test_a_call_stays_within_one_notebook(self):
        other = Notebook.objects.create(name="Other", owner=self.owner)
        self.write({"a.md": "a\n"})

        for operations in (
            [{"op": "move", "target": self.ref("a.md"), "parent": other.pk}],
            [
                {"op": "insert", "parent": self.ref(), "kind": "file", "text": "x"},
                {"op": "insert", "parent": other.pk, "kind": "file", "text": "y"},
            ],
        ):
            with self.subTest(operations=operations), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, operations)
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_other_users_notebooks_are_not_found(self):
        other = User.objects.create_user("other@example.test", "Other-password-123")

        for attempt in (
            lambda: notes.read(other, self.ref()),
            lambda: notes.call(
                other, [{"op": "insert", "parent": self.ref(), "kind": "file", "text": "x"}]
            ),
        ):
            with self.assertRaises(notes.Refusal) as refusal:
                attempt()
            self.assertEqual(refusal.exception.code, "NOT_FOUND")

    def test_a_change_notifies_the_owners_sessions_after_it_commits(self):
        insert = {"op": "insert", "kind": "notebook", "text": "Team"}
        with patch("notes.service.notify_document_list_changed") as notify:
            notes.call(self.owner, [insert], dry_run=True)
            notes.read(self.owner, depth=1)
            notify.assert_not_called()

            notes.call(self.owner, [insert])
        notify.assert_called_once_with({self.owner.pk})


class NotebookMemberTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")
        cls.member = User.objects.create_user("member@example.test", "Member-password-123")
        cls.other = User.objects.create_user("other@example.test", "Other-password-123")

    def setUp(self):
        self.notebook = Notebook.objects.create(name="Team", owner=self.owner)
        for user in (self.member, self.other):
            NotebookMember.objects.create(notebook=self.notebook, user=user)

    def test_members_see_the_notebook_listed_once_beside_their_own(self):
        Notebook.objects.create(name="Home", owner=self.member)

        for user, names in (
            (self.owner, ["My notebook", "Team"]),
            (self.member, ["Home", "My notebook", "Team"]),
        ):
            with self.subTest(user=user.email):
                children = notes.read(user, depth=1)["children"]
                self.assertEqual([child["text"] for child in children], names)

    def test_a_change_within_the_notebook_notifies_nobody(self):
        readme = f"{self.notebook.pk}/README.md"
        edit = {"op": "setContent", "target": readme, "content": "- b\n"}
        with patch("notes.service.notify_document_list_changed") as notify:
            notes.call(self.member, [edit], {readme: None})
        notify.assert_not_called()

    def test_a_member_changes_the_notebook_but_only_its_owner_deletes_it(self):
        rename = {"op": "setText", "target": self.notebook.pk, "text": "Crew"}
        delete = {"op": "delete", "target": self.notebook.pk, "withChildren": True}

        self.assertEqual(
            notes.read(self.member, self.notebook.pk, depth=0)["operations"], ["read", "setText"]
        )
        with patch("notes.service.notify_document_list_changed") as notify:
            notes.call(self.member, [rename])
        notify.assert_called_once_with({self.owner.pk, self.member.pk, self.other.pk})
        self.assertEqual(Notebook.objects.get(pk=self.notebook.pk).name, "Crew")
        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(self.member, [delete])
        self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

        with patch("notes.service.notify_document_list_changed") as notify:
            notes.call(self.owner, [delete])
        notify.assert_called_once_with({self.owner.pk, self.member.pk, self.other.pk})
        self.assertFalse(Notebook.objects.filter(pk=self.notebook.pk).exists())
