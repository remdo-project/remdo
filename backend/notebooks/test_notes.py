import re
from unittest import mock

from accounts.models import User
from django.conf import settings
from django.test import TestCase
from notes import service as notes

from . import source, store
from .models import DocumentState, GitObject, Notebook

DOC = "# Plan\n\n- step\n    - id:: k3x9\n"
OTHER = "- other\n  - id:: p7q2\n"

# Each case: files before, what the caller read, operations, then files after or the refusal.
# A read entry ending in "/" is a folder; "" names the whole notebook.
CASES = {
    "insert a document with content": dict(
        before={"notes/a.md": "a\n"},
        ops=[
            {
                "op": "insert",
                "parent": "notes",
                "kind": "document",
                "text": "Plan",
                "content": "# Plan\n",
            }
        ],
        after={"notes/a.md": "a\n", "notes/Plan.md": "# Plan\n"},
    ),
    "insert a document carrying an ID": dict(
        ops=[{"op": "insert", "parent": "", "kind": "document", "text": "Plan", "content": DOC}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "insert where a name differs only by case": dict(
        before={"Plan.md": "a\n"},
        ops=[{"op": "insert", "parent": "", "kind": "document", "text": "plan"}],
        refused=("FAILED_PRECONDITION", 0),
    ),
    "insert a file named like a document": dict(
        ops=[{"op": "insert", "parent": "", "kind": "file", "text": "a.md"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "move a document keeps its content and IDs": dict(
        before={"plan.md": DOC, "archive/old.md": "old\n"},
        read=["plan.md"],
        ops=[{"op": "move", "target": "plan.md", "parent": "archive"}],
        after={"archive/plan.md": DOC, "archive/old.md": "old\n"},
    ),
    "move a folder into itself": dict(
        before={"a/x.md": "x\n"},
        read=["a/"],
        ops=[{"op": "move", "target": "a", "parent": "a"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "rename a folder renames everything under it": dict(
        before={"a/x.md": "x\n", "a/b/y.png": "y", "ab.md": "beside\n"},
        read=["a/"],
        ops=[{"op": "setText", "target": "a", "text": "c"}],
        after={"c/x.md": "x\n", "c/b/y.png": "y", "ab.md": "beside\n"},
    ),
    "rename a folder onto another folder": dict(
        before={"a/x.md": "x\n", "b/y.md": "y\n"},
        read=["a/"],
        ops=[{"op": "setText", "target": "a", "text": "b"}],
        refused=("FAILED_PRECONDITION", 0),
    ),
    "move a folder beside a folder of its name": dict(
        before={"a/x.md": "x\n", "c/a/y.md": "y\n"},
        read=["a/"],
        ops=[{"op": "move", "target": "a", "parent": "c"}],
        refused=("FAILED_PRECONDITION", 0),
    ),
    "rename a document by replacement": dict(
        before={"Plan draft.md": "a\n"},
        read=["Plan draft.md"],
        ops=[
            {
                "op": "setText",
                "target": "Plan draft.md",
                "replacements": [{"old": " draft", "new": ""}],
            }
        ],
        after={"Plan.md": "a\n"},
    ),
    "rename a file into a document": dict(
        before={"a.txt": "a\n"},
        read=["a.txt"],
        ops=[{"op": "setText", "target": "a.txt", "text": "a.md"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "rename to the same name composed differently": dict(
        before={"caf\u00e9.md": "a\n"},
        read=["caf\u00e9.md"],
        ops=[{"op": "setText", "target": "caf\u00e9.md", "text": "cafe\u0301"}],
        after={"caf\u00e9.md": "a\n"},
    ),
    "set text to the same text": dict(
        before={"a.md": "a\n"},
        read=["a.md"],
        ops=[{"op": "setText", "target": "a.md", "text": "a"}],
        after={"a.md": "a\n"},
    ),
    "delete a folder needs withChildren": dict(
        before={"a/x.md": "x\n"},
        read=["a/"],
        ops=[{"op": "delete", "target": "a"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "delete a folder with its children": dict(
        before={"a/x.md": DOC, "a/y.md": OTHER, "b.md": "b\n"},
        read=["a/"],
        ops=[{"op": "delete", "target": "a", "withChildren": True}],
        after={"b.md": "b\n"},
    ),
    "delete a document with content needs withChildren": dict(
        before={"a.md": "- a\n"},
        read=["a.md"],
        ops=[{"op": "delete", "target": "a.md"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "delete a document holding only its ID": dict(
        before={"a.md": "- id:: k3x9\n", "b.txt": "b\n"},
        read=["a.md"],
        ops=[{"op": "delete", "target": "a.md"}],
        after={"b.txt": "b\n"},
    ),
    "set content by exact replacement": dict(
        before={"a.md": DOC},
        read=["a.md"],
        ops=[
            {
                "op": "setContent",
                "target": "a.md",
                "replacements": [{"old": "- step", "new": "- first step"}],
            }
        ],
        after={"a.md": DOC.replace("- step", "- first step")},
    ),
    "a replacement matching twice": dict(
        before={"a.md": "- x\n- x\n"},
        read=["a.md"],
        ops=[
            {
                "op": "setContent",
                "target": "a.md",
                "replacements": [{"old": "- x", "new": "- y"}],
            }
        ],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "set content removing an ID": dict(
        before={"a.md": DOC},
        read=["a.md"],
        ops=[{"op": "setContent", "target": "a.md", "content": "# Plan\n"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "set content to the same content": dict(
        before={"a.md": "a\n"},
        read=["a.md"],
        ops=[{"op": "setContent", "target": "a.md", "content": "a\n"}],
        after={"a.md": "a\n"},
    ),
    "a file changed since it was read": dict(
        before={"a.md": "a\n"},
        read=["a.md"],
        changed_after_read={"a.md": "theirs\n"},
        ops=[{"op": "setContent", "target": "a.md", "content": "mine\n"}],
        refused=("FAILED_PRECONDITION", 0),
    ),
    "a file changed under a folder since it was read": dict(
        before={"a/x.md": "x\n"},
        read=["a/"],
        changed_after_read={"a/x.md": "theirs\n"},
        ops=[{"op": "delete", "target": "a", "withChildren": True}],
        refused=("FAILED_PRECONDITION", 0),
    ),
    "the notebook's version covers every file": dict(
        before={"a/x.md": "- x\n", "b.txt": "b\n"},
        read=[""],
        ops=[{"op": "delete", "target": "a", "withChildren": True}],
        after={"b.txt": "b\n"},
    ),
    "a folder change needs its listing version, not only its files' versions": dict(
        before={"a/x.md": "x\n"},
        read=["a/x.md"],
        ops=[{"op": "setText", "target": "a", "text": "c"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "the deepest folder read vouches for its files": dict(
        before={"a/x.md": "- x\n", "b.md": "b\n"},
        read=["", "a/"],
        changed_after_read={"b.md": "theirs\n"},
        ops=[{"op": "delete", "target": "a", "withChildren": True}],
        after={"b.md": "theirs\n"},
    ),
    "set content without content or replacements": dict(
        before={"a.txt": "a\n"},
        read=["a.txt"],
        ops=[{"op": "setContent", "target": "a.txt"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "set content with text that isn't valid Unicode": dict(
        before={"a.txt": "a\n"},
        read=["a.txt"],
        ops=[{"op": "setContent", "target": "a.txt", "content": "\ud800"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "set content removing an ID on a CRLF line": dict(
        before={"a.md": "- a\r\n  - id:: k3x9\r\n"},
        read=["a.md"],
        ops=[{"op": "setContent", "target": "a.md", "content": "- a\r\n"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "a change without the version read": dict(
        before={"a.md": "a\n"},
        ops=[{"op": "setContent", "target": "a.md", "content": "b\n"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "later operations name notes created earlier": dict(
        before={"archive/old.md": "old\n"},
        ops=[
            {"op": "insert", "parent": "", "kind": "document", "text": "Plan", "content": "- a\n"},
            {"op": "setContent", "target": "Plan.md", "content": "- b\n"},
            {"op": "move", "target": "Plan.md", "parent": "archive"},
        ],
        after={"archive/old.md": "old\n", "archive/Plan.md": "- b\n"},
    ),
    "insert a document at a position": dict(
        ops=[
            {"op": "insert", "parent": "", "kind": "document", "text": "Plan", "position": "first"}
        ],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "move a document to a position": dict(
        before={"plan.md": "a\n", "archive/old.md": "old\n"},
        read=["plan.md"],
        ops=[{"op": "move", "target": "plan.md", "parent": "archive", "position": "first"}],
        refused=("INVALID_ARGUMENT", 0),
    ),
    "a refused operation undoes the whole call": dict(
        before={"a.md": "a\n"},
        read=["a.md"],
        ops=[
            {"op": "insert", "parent": "", "kind": "document", "text": "b"},
            {"op": "delete", "target": "a.md", "withChildren": True},
            {"op": "delete", "target": "missing.md"},
        ],
        refused=("NOT_FOUND", 2),
    ),
}


class MultiFileNoteOperationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.enterContext(mock.patch.object(source.NotebookCall, "single_file", False))
        self.notebook = Notebook.objects.create(name="Personal", owner=self.owner)

    def write(self, files):
        if files:
            store.commit(
                self.notebook,
                self.owner,
                "",
                {
                    path: (store.read(self.notebook, path).blob_hash, content.encode())
                    for path, content in files.items()
                },
            )

    def change(self, operations, expected=None, dry_run=False):
        """Run a call on this notebook; cases name notes by their path in it."""
        scoped = [
            {
                **operation,
                **{
                    field: self.ref(operation[field])
                    for field in ("target", "parent")
                    if field in operation
                },
            }
            for operation in operations
        ]
        return notes.call(self.owner, scoped, expected, dry_run)

    def files(self):
        return {
            path: store.read(self.notebook, path).content.decode()
            for path in store.list_paths(self.notebook).files
        }

    def versions(self, reads):
        expected = {}
        for read in reads:
            if read.endswith("/") or read == "":
                folder = read.rstrip("/")
                expected[self.ref(folder)] = store.list_paths(self.notebook, folder).version
            else:
                expected[self.ref(read)] = store.read(self.notebook, read).blob_hash
        return expected

    def test_cases(self):
        for name, case in CASES.items():
            with self.subTest(name):
                Notebook.objects.filter(pk=self.notebook.pk).delete()
                self.notebook = Notebook.objects.create(name="Personal", owner=self.owner)
                self.write(case.get("before"))
                expected = self.versions(case.get("read", []))
                self.write(case.get("changed_after_read"))
                before = self.files()

                if "refused" in case:
                    with self.assertRaises(notes.Refusal) as refusal:
                        self.change(case["ops"], expected)
                    self.assertEqual(
                        (refusal.exception.code, refusal.exception.index), case["refused"]
                    )
                    self.assertEqual(self.files(), before)
                    continue
                result = self.change(case["ops"], expected)
                self.assertEqual(self.files(), case["after"])
                if "results" in case:
                    self.assertEqual(result["results"], case["results"])

    def test_stale_refusal_returns_the_current_version(self):
        self.write({"a.md": "a\n"})
        expected = self.versions(["a.md"])
        self.write({"a.md": "theirs\n"})

        with self.assertRaises(notes.Refusal) as refusal:
            self.change(
                [{"op": "delete", "target": "a.md", "withChildren": True}],
                expected,
            )

        current = store.read(self.notebook, "a.md").blob_hash
        self.assertEqual(refusal.exception.versions, {self.ref("a.md"): current})

    def test_success_returns_results_references_and_new_versions(self):
        result = self.change(
            [
                {
                    "op": "insert",
                    "parent": "",
                    "kind": "document",
                    "text": "Plan",
                    "content": "- a\n",
                }
            ],
        )

        version = store.read(self.notebook, "Plan.md").blob_hash
        ref = self.ref("Plan.md")
        self.assertEqual(result["results"], [{"ref": ref, "kind": "document"}])
        self.assertEqual(result["changes"], [{"ref": ref, "change": "added", "version": version}])
        self.notebook.refresh_from_db()
        self.assertEqual(result["revision"], self.notebook.head)

    def test_dry_run_describes_the_change_and_changes_nothing(self):
        self.write({"a.md": "- a\n"})
        head = self.notebook.head

        result = self.change(
            [{"op": "setContent", "target": "a.md", "content": "- b\n"}],
            self.versions(["a.md"]),
            dry_run=True,
        )

        self.assertEqual(self.files(), {"a.md": "- a\n"})
        self.assertEqual(self.notebook.head, head)
        self.assertIsNone(result["revision"])
        self.assertIn("-- a\n+- b\n", result["changes"][0]["diff"])

    def test_a_call_that_changes_nothing_makes_no_revision(self):
        self.write({"a.md": "a\n"})
        head = self.notebook.head

        result = self.change(
            [{"op": "move", "target": "a.md", "parent": ""}],
            self.versions(["a.md"]),
        )

        self.assertEqual(result["changes"], [])
        self.assertEqual(Notebook.objects.get(pk=self.notebook.pk).head, head)

    def test_renaming_the_notebook_changes_no_files(self):
        rename = [{"op": "setText", "target": "", "text": "Work"}]
        ref = self.ref()
        renamed = [{"ref": ref, "change": "renamed", "text": "Work"}]

        preview = self.change(rename, dry_run=True)
        self.assertEqual(preview["changes"], renamed)
        self.assertEqual(Notebook.objects.get(pk=self.notebook.pk).name, "Personal")

        result = self.change(rename)
        self.assertEqual(result["changes"], renamed)
        self.assertEqual(Notebook.objects.get(pk=self.notebook.pk).name, "Work")
        self.assertIsNone(self.notebook.head)

    def test_a_taken_path_refusal_returns_what_occupies_it(self):
        self.write({"Plan.md": "- a\n", "notes/x.md": "x\n"})

        for kind, text, versions in (
            (
                "document",
                "plan",
                {self.ref("Plan.md"): store.read(self.notebook, "Plan.md").blob_hash},
            ),
            (
                "file",
                "notes",
                {self.ref("notes"): store.list_paths(self.notebook, "notes").version},
            ),
        ):
            with self.subTest(text=text), self.assertRaises(notes.Refusal) as refusal:
                self.change([{"op": "insert", "parent": "", "kind": kind, "text": text}])
            self.assertEqual(refusal.exception.versions, versions)

    def test_a_path_taken_by_a_concurrent_change_is_a_failed_precondition(self):
        call = source.open_call(self.owner, self.notebook.pk)
        self.write({"Plan.md": "theirs\n"})

        with self.assertRaises(notes.Refusal) as refusal:
            call.run(
                [{"op": "insert", "parent": self.ref(), "kind": "document", "text": "plan"}],
                False,
            )
        theirs = store.read(self.notebook, "Plan.md").blob_hash
        self.assertEqual(
            (refusal.exception.code, refusal.exception.index, refusal.exception.versions),
            ("FAILED_PRECONDITION", 0, {self.ref("Plan.md"): theirs}),
        )

    def test_a_folder_a_concurrent_change_creates_blocks_a_rename_onto_it(self):
        self.write({"old/a.txt": "a\n"})
        expected = self.versions(["old/"])
        call = source.open_call(self.owner, self.notebook.pk, expected)
        self.write({"new/b.txt": "theirs\n"})

        with self.assertRaises(notes.Refusal) as refusal:
            call.run([{"op": "setText", "target": self.ref("old"), "text": "new"}], False)

        self.assertEqual(
            (refusal.exception.code, refusal.exception.index, refusal.exception.versions),
            (
                "FAILED_PRECONDITION",
                0,
                {self.ref("new"): store.list_paths(self.notebook, "new").version},
            ),
        )
        self.assertEqual(self.files(), {"old/a.txt": "a\n", "new/b.txt": "theirs\n"})

    def test_expected_entries_for_other_notes_are_ignored(self):
        other = Notebook.objects.create(name="Other", owner=self.owner)
        self.write({"a.md": "a\n"})
        expected = {
            **self.versions(["a.md"]),
            f"{other.pk}/x.md": "stale",
            f"{self.notebook.pk}_k3x9": "stale",
        }

        self.change([{"op": "setContent", "target": "a.md", "content": "b\n"}], expected)

        self.assertEqual(self.files(), {"a.md": "b\n"})

    def test_a_move_past_the_path_limit_blames_the_parent(self):
        deep = "/".join(["d" * 40] * 4)
        self.write({f"{deep}/x.md": "x\n", "long/" + "n" * 60 + ".md": "n\n"})

        with self.assertRaises(notes.Refusal) as refusal:
            self.change(
                [{"op": "move", "target": "long", "parent": deep}],
                {self.ref("long"): store.list_paths(self.notebook, "long").version},
            )

        self.assertTrue(str(refusal.exception).startswith("parent: "), refusal.exception)

    def test_a_reference_to_an_id_two_documents_share_says_so(self):
        self.write({"a.md": "- a\n    - id:: twin\n", "b.md": "- b\n    - id:: twin\n"})

        with self.assertRaises(notes.Refusal) as refusal:
            notes.read(self.owner, f"{self.notebook.pk}_twin")

        self.assertEqual(str(refusal.exception), "ref: more than one note has ID 'twin'.")

    def test_read_lists_children_by_name_with_versions(self):
        self.write({"b.md": "- b\n", "a/x.png": "x", "c.txt": "", "empty.md": ""})

        node = notes.read(self.owner, self.ref(), depth=1)

        self.assertEqual(node["kind"], "notebook")
        self.assertEqual(node["text"], "Personal")
        self.assertEqual(node["version"], store.list_paths(self.notebook).version)
        self.assertEqual(
            [
                (child["ref"], child["kind"], child["text"], child.get("hasChildren"))
                for child in node["children"]
            ],
            [
                (self.ref("a"), "folder", "a", True),
                (self.ref("b.md"), "document", "b", None),
                (self.ref("c.txt"), "file", "c.txt", False),
                (self.ref("empty.md"), "document", "empty", None),
            ],
        )
        self.assertEqual(
            node["children"][1]["operations"],
            [
                "read",
                "move",
                "delete",
                "setText",
                "setContent",
                "insert",
                "setListType",
                "ensureId",
            ],
        )

    def test_read_returns_content_when_asked(self):
        store.commit(
            self.notebook,
            self.owner,
            "",
            {"a.md": (None, "- café\n".encode()), "b.bin": (None, b"\xff\x00")},
        )

        document = notes.read(self.owner, self.ref("a.md"), content=True)
        binary = notes.read(self.owner, self.ref("b.bin"), content=True)

        self.assertEqual((document["content"], document["contentEncoding"]), ("- café\n", "utf8"))
        self.assertEqual((binary["content"], binary["contentEncoding"]), ("/wA=", "base64"))
        self.assertNotIn("content", notes.read(self.owner, self.ref("a.md")))

    def ref(self, path=""):
        return f"{self.notebook.pk}/{path}" if path else self.notebook.pk


class SingleFileNotebookTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.notebook = Notebook.objects.create(name="Trip", owner=self.owner)
        self.readme = f"{self.notebook.pk}/README.md"

    def listed(self, account):
        return [child for child in account["children"] if child["ref"] == self.notebook.pk]

    def set_content(self, content, version):
        return notes.call(
            self.owner,
            [{"op": "setContent", "target": self.readme, "content": content}],
            {self.readme: version},
        )

    def test_read_numbers_a_note_after_a_body_from_1(self):
        content = "1. a\n\npara\n\n1. b\n"
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content.encode())})

        children = notes.read(self.owner, self.readme, depth=1)["children"]

        self.assertEqual(children[-1]["marker"]["number"], 1)

    def test_read_gives_each_outline_note_its_marker_as_the_outline_shows_it(self):
        content = (
            "## Plan\n\n3. third\n    > a body\n4. fourth\n- [x] done\n- [ ] open\n1. restarted\n"
        )
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content.encode())})

        [heading] = notes.read(self.owner, self.readme, depth=2)["children"]

        def view(node):
            marker = node["marker"]
            return (marker["kind"], marker["number"], marker["headingLevel"], marker["checkbox"])

        self.assertEqual(view(heading), ("heading", None, 2, False))
        outline = [child for child in heading["children"] if child["kind"] == "outlineNote"]
        self.assertEqual(
            [(view(child), child["checked"]) for child in outline],
            [
                (("number", 3, None, False), False),
                (("number", 4, None, False), False),
                (("bullet", None, None, True), True),
                (("bullet", None, None, True), False),
                (("number", 1, None, False), False),
            ],
        )
        fourth = notes.read(self.owner, outline[1]["ref"], depth=0)
        self.assertEqual(view(fourth), ("number", 4, None, False))

    def test_read_gives_runs_and_blocks_when_asked(self):
        content = "- status:: **done** on [the site](https://example.com)\n    > first\n    >\n    > second\n"
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content.encode())})

        [note] = notes.read(self.owner, self.readme, depth=2, runs=True)["children"]

        self.assertEqual(note["name"], "status")
        self.assertEqual(
            note["runs"],
            [
                {"kind": "text", "text": "done", "marks": ["bold"]},
                {"kind": "text", "text": " on ", "marks": []},
                {
                    "kind": "link",
                    "href": "https://example.com",
                    "runs": [{"kind": "text", "text": "the site", "marks": []}],
                },
            ],
        )
        [body] = note["children"]
        self.assertEqual(
            body["blocks"],
            [
                [{"kind": "text", "text": "first", "marks": []}],
                [{"kind": "text", "text": "second", "marks": []}],
            ],
        )
        [plain] = notes.read(self.owner, self.readme, depth=2)["children"]
        self.assertNotIn("runs", plain)
        [notebook] = self.listed(notes.read(self.owner, "me", depth=3, runs=True))
        self.assertEqual(notebook["children"][0]["children"][0]["name"], "status")

    def test_a_note_without_a_checkbox_is_checked_when_all_its_text_is_struck(self):
        content = (
            "- ~~done~~ [5 Jan 2026](date:2026-01-05)\n- ~~half~~ done\n- [ ] ~~open~~\n"
            # The format's whitespace (docs/format.md) holds U+000B but not U+001C or U+FEFF.
            "- ~~a~~\x0b~~b~~\n- ~~a~~\x1c~~b~~\n- ~~a~~\ufeff~~b~~\n"
        )
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content.encode())})

        children = notes.read(self.owner, self.readme, depth=1)["children"]

        self.assertEqual(
            [(child["checked"], child["marker"]["checkbox"]) for child in children],
            [
                (True, False),
                (False, False),
                (False, True),
                (True, False),
                (False, False),
                (False, False),
            ],
        )

    def test_a_new_id_never_takes_a_value_a_note_holds_as_its_cache_id(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        [child] = notes.read(self.owner, self.readme, depth=1)["children"]
        cache_id = child["ref"].split("_", 1)[1]

        with mock.patch.object(source.models, "notebook_id", side_effect=[cache_id, "fresh1"]):
            result = notes.call(self.owner, [{"op": "ensureId", "target": self.readme}])

        self.assertEqual(result["results"][0]["id"], "fresh1")
        self.assertEqual(notes.read(self.owner, child["ref"])["text"], "a")

    def test_read_keeps_the_cache_ids_it_gives_on_the_row_leaving_its_state_to_the_room(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n- b\n")})
        DocumentState.objects.create(notebook=self.notebook, state=b"saved", version="v1")

        children = notes.read(self.owner, self.readme, depth=1)["children"]

        row = DocumentState.objects.get(notebook=self.notebook)
        self.assertEqual((bytes(row.state), row.version), (b"saved", "v1"))
        self.assertEqual(
            [f"{self.notebook.pk}_{note['cacheId']}" for note in row.tree["children"]],
            [child["ref"] for child in children],
        )
        self.assertEqual(notes.read(self.owner, self.readme, depth=1)["children"], children)

    def test_an_operation_on_a_document_never_opened_leaves_its_row_state_to_the_room(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        document = notes.read(self.owner, self.readme, depth=1)
        [child] = document["children"]

        notes.call(self.owner, [{"op": "setText", "target": child["ref"], "text": "a2"}])

        row = DocumentState.objects.get(notebook=self.notebook)
        self.assertEqual((bytes(row.state), row.version), (b"", None))
        self.assertEqual(row.tree["children"][0]["cacheId"], child["ref"].split("_", 1)[1])
        self.assertEqual(row.tree["children"][0]["runs"][0]["text"], "a2")

    def test_a_change_to_the_document_tells_its_room_once_it_commits(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        version = store.read(self.notebook, "README.md").blob_hash
        notice = f"{settings.COLLAB_SERVER_ORIGIN}/internal/notebooks/{self.notebook.pk}/changed"
        content = [{"op": "setContent", "target": self.readme, "content": "- b\n"}]

        with mock.patch("notebooks.notices.urlopen") as urlopen:
            with self.captureOnCommitCallbacks(execute=True):
                notes.call(self.owner, content, {self.readme: version}, dry_run=True)
            self.assertEqual(urlopen.call_count, 0)

            with self.captureOnCommitCallbacks(execute=True):
                self.set_content("- b\n", version)

        self.assertIn(notice, [call.args[0].full_url for call in urlopen.call_args_list])

    def test_listing_notebooks_reads_no_document(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- id:: doc\n")})

        with mock.patch.object(source.text_format, "read", wraps=source.text_format.read) as read:
            [notebook] = self.listed(notes.read(self.owner, "me", depth=2))

        self.assertEqual(read.call_count, 0)
        self.assertEqual(notebook["children"][0]["ref"], self.readme)

    def test_a_dry_run_and_listing_notebooks_keep_no_tree(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})

        notes.read(self.owner, "me", depth=2)
        notes.call(
            self.owner,
            [{"op": "setContent", "target": self.readme, "content": "- b\n"}],
            {self.readme: store.read(self.notebook, "README.md").blob_hash},
            dry_run=True,
        )

        self.assertFalse(DocumentState.objects.exists())

    def test_a_document_with_an_id_reads_by_it_and_its_versions_accept_it(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- id:: doc\n\n- a\n")})
        notebook_id = self.notebook.pk

        document = notes.read(self.owner, self.readme, depth=1)
        notes.call(
            self.owner,
            [{"op": "setContent", "target": self.readme, "content": "- id:: doc\n\n- a2\n"}],
            {document["ref"]: document["version"]},
        )

        self.assertEqual(document["ref"], f"{notebook_id}_doc")
        self.assertEqual(
            notes.read(self.owner, self.readme, depth=0, content=True)["ref"], f"{notebook_id}_doc"
        )
        self.assertEqual(store.read(self.notebook, "README.md").content, b"- id:: doc\n\n- a2\n")

    def test_a_version_stated_by_an_id_the_document_lost_since_is_stale(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- id:: doc\n\n- a\n")})
        document = notes.read(self.owner, self.readme, depth=0, content=True)
        store.commit(self.notebook, self.owner, "", {"README.md": (document["version"], b"- a\n")})

        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(
                self.owner,
                [{"op": "setContent", "target": self.readme, "content": "- b\n"}],
                {document["ref"]: document["version"]},
            )

        self.assertEqual(refusal.exception.code, "FAILED_PRECONDITION")
        self.assertEqual(
            refusal.exception.versions,
            {self.readme: store.read(self.notebook, "README.md").blob_hash},
        )

    def read_notes(self):
        document = notes.read(self.owner, self.readme, depth=1)
        return [child["ref"] for child in document["children"]], document["version"]

    def saved_over(self, content=b"- a\n- b\n"):
        """The references of a document's notes and the version they were read at, which a call
        setting the second note's text to `b2` has since replaced."""
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content)})
        refs, read = self.read_notes()
        notes.call(self.owner, [{"op": "setText", "target": refs[1], "text": "b2"}])
        return refs, read

    def test_operations_on_notes_apply_to_the_document_as_it_is_whatever_version_was_read(self):
        (a, b, c), read = self.saved_over(b"- a\n- b\n- c\n")

        result = notes.call(
            self.owner,
            [
                {"op": "setText", "target": a, "text": "a2"},
                {"op": "setText", "target": b, "text": "b3"},
                {"op": "ensureId", "target": c},
                {"op": "ensureId", "target": self.readme},
            ],
            {self.readme: read},
        )

        note_id, document_id = result["results"][2]["id"], result["results"][3]["id"]
        self.assertEqual(
            store.read(self.notebook, "README.md").content,
            f"- id:: {document_id}\n\n- a2\n- b3\n- c\n    - id:: {note_id}\n".encode(),
        )

    def test_set_content_from_an_earlier_version_applies_replacements_but_not_whole_content(self):
        _, read = self.saved_over()

        with self.assertRaises(notes.Refusal) as refusal:
            self.set_content("- a2\n- b2\n", read)
        notes.call(
            self.owner,
            [
                {
                    "op": "setContent",
                    "target": self.readme,
                    "replacements": [{"old": "- a", "new": "- a2"}],
                }
            ],
            {self.readme: read},
        )

        self.assertEqual(refusal.exception.code, "FAILED_PRECONDITION")
        self.assertEqual(store.read(self.notebook, "README.md").content, b"- a2\n- b2\n")

    def test_fields_an_operation_doesnt_take_are_refused(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        [a], _ = self.read_notes()
        replacements = [{"old": "a", "new": "z"}]
        operations = [
            {"op": "setText", "target": a, "text": "b", "replacements": replacements},
            {
                "op": "setContent",
                "target": self.readme,
                "content": "- b\n",
                "replacements": replacements,
            },
            {
                "op": "setContent",
                "target": self.readme,
                "replacements": replacements,
                "contentEncoding": "utf8",
            },
            {"op": "insert", "parent": self.readme, "text": "- b", "contentEncoding": "utf8"},
            {"op": "delete", "target": a, "position": "first"},
            {"op": "setText", "target": a, "text": "b", "withChildren": True},
        ]

        for operation in operations:
            with self.subTest(operation), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, [operation])
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")
        with self.assertRaisesMessage(notes.Refusal, "parent: setText doesn't take it."):
            notes.call(self.owner, [{"op": "setText", "target": a, "text": "b", "parent": "me"}])
        self.assertEqual(store.read(self.notebook, "README.md").content, b"- a\n")

    def test_read_refuses_content_of_a_note_that_isnt_a_document(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        [a], _ = self.read_notes()

        for ref in ("me", self.notebook.pk, a):
            with self.subTest(ref), self.assertRaises(notes.Refusal) as refusal:
                notes.read(self.owner, ref, content=True)
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_set_content_keeps_the_references_of_the_notes_it_continues(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n- b\n- c\n- d\n")})
        (a, b, c, d), read = self.read_notes()

        self.set_content("- a\n- b, edited\n- d\n- c\n", read)

        self.assertEqual(self.read_notes()[0], [a, b, d, c])

    def test_a_note_set_content_removed_keeps_its_reference_gone_when_its_text_returns(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n- b\n")})
        (_, b), read = self.read_notes()
        [change] = self.set_content("- a\n", read)["changes"]
        self.set_content("- a\n- b\n", change["version"])

        self.assertNotIn(b, self.read_notes()[0])

    def test_a_save_landing_during_an_unversioned_operation_refuses_it(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        ([a], read) = self.read_notes()
        call = source.open_call(self.owner, self.notebook.pk)
        store.commit(self.notebook, self.owner, "", {"README.md": (read, b"- a\n- b\n")})

        with self.assertRaises(notes.Refusal) as refusal:
            call.run(
                [
                    {"op": "setText", "target": self.notebook.pk, "text": "Renamed"},
                    {"op": "setText", "target": a, "text": "a2"},
                ],
                False,
            )

        self.assertEqual(
            (refusal.exception.code, refusal.exception.index, refusal.exception.versions),
            (
                "FAILED_PRECONDITION",
                1,
                {self.readme: store.read(self.notebook, "README.md").blob_hash},
            ),
        )

    def test_inserted_notes_take_further_operations_by_the_references_returned(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        inserted = notes.call(
            self.owner, [{"op": "insert", "parent": self.readme, "markdown": "- b\n- c\n"}]
        )
        [b, c] = inserted["results"][0]["refs"]

        notes.call(
            self.owner,
            [
                {"op": "move", "target": c, "parent": self.readme, "position": "first"},
                {"op": "delete", "target": b},
            ],
        )
        unchanged = notes.call(
            self.owner, [{"op": "move", "target": c, "parent": self.readme, "position": "first"}]
        )

        self.assertEqual(store.read(self.notebook, "README.md").content, b"- c\n- a\n")
        self.assertEqual((unchanged["changes"], unchanged["revision"]), ([], None))

    def test_a_sibling_outside_the_parents_source_or_an_account_position_is_refused(self):
        other = Notebook.objects.create(name="Other", owner=self.owner)
        sibling = {"position": "after", "sibling": f"{other.pk}/README.md/x"}
        for operation, field in (
            ({"parent": self.readme, **sibling, "text": "- b\n"}, "sibling"),
            ({**sibling, "text": "- b\n"}, "sibling"),
            ({"kind": "notebook", "text": "Plan", "position": "first"}, "position"),
        ):
            with self.subTest(operation=operation), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, [{"op": "insert", **operation}])
            self.assertEqual(
                (
                    refusal.exception.code,
                    refusal.exception.index,
                    str(refusal.exception)[: len(field)],
                ),
                ("INVALID_ARGUMENT", 0, field),
            )

    def test_a_read_of_a_version_changed_meanwhile_keeps_no_tree(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})
        document = notes.read(self.owner, self.readme, depth=1)
        [child] = document["children"]
        stale = source.open_call(self.owner, self.notebook.pk)
        stale.tree.reading("README.md")
        notes.call(self.owner, [{"op": "setText", "target": child["ref"], "text": "a2"}])

        stale.note_at("README.md").read(1)

        [edited] = notes.read(self.owner, self.readme, depth=1)["children"]
        self.assertEqual(edited["ref"], child["ref"])

    def test_a_notebook_holds_its_readme_which_reads_empty_until_saved(self):
        node = notes.read(self.owner, self.notebook.pk, depth=1)

        self.assertEqual(node["operations"], ["read", "delete", "setText"])
        [document] = node["children"]
        self.assertEqual(
            (document["ref"], document["kind"], document["text"], document["version"]),
            (self.readme, "document", "README", None),
        )
        self.assertEqual(
            document["operations"], ["read", "insert", "setListType", "setContent", "ensureId"]
        )
        self.assertEqual(notes.read(self.owner, self.readme, content=True)["content"], "")

    def test_the_first_save_creates_the_readme_and_a_stale_one_is_refused(self):
        self.set_content("- a\n", None)

        self.assertEqual(store.read(self.notebook, "README.md").content, b"- a\n")
        with self.assertRaises(notes.Refusal) as refusal:
            self.set_content("- mine\n", None)
        current = store.read(self.notebook, "README.md").blob_hash
        self.assertEqual(
            (refusal.exception.code, refusal.exception.versions),
            ("FAILED_PRECONDITION", {self.readme: current}),
        )

    def test_a_save_after_a_concurrent_deletion_finds_the_notebook_missing(self):
        changes = source.Tree.changes

        def deleted_meanwhile(tree):
            Notebook.objects.filter(pk=self.notebook.pk).delete()
            return changes(tree)

        with (
            mock.patch.object(source.Tree, "changes", deleted_meanwhile),
            self.assertRaises(notes.Refusal) as refusal,
        ):
            self.set_content("- a\n", None)
        self.assertEqual(refusal.exception.code, "NOT_FOUND")

    def test_a_rename_after_a_concurrent_deletion_finds_the_notebook_missing(self):
        call = source.open_call(self.owner, self.notebook.pk)
        Notebook.objects.filter(pk=self.notebook.pk).delete()

        with self.assertRaises(notes.Refusal) as refusal:
            call.run([{"op": "setText", "target": self.notebook.pk, "text": "Renamed"}], False)

        self.assertEqual(refusal.exception.code, "NOT_FOUND")
        self.assertFalse(Notebook.objects.filter(pk=self.notebook.pk).exists())

    def test_a_call_reading_content_a_live_save_dropped_meanwhile_is_refused(self):
        store.commit(
            self.notebook, self.owner, "", {"README.md": (None, b"- a\n")}, continuing=True
        )
        listed = store.read(self.notebook, "README.md").blob_hash
        call = source.open_call(self.owner, self.notebook.pk, {self.readme: listed})
        store.commit(
            self.notebook, self.owner, "", {"README.md": (listed, b"- b\n")}, continuing=True
        )

        with self.assertRaises(notes.Refusal) as refusal:
            call.run(
                [
                    {
                        "op": "setContent",
                        "target": self.readme,
                        "replacements": [{"old": "a", "new": "c"}],
                    }
                ],
                False,
            )

        self.assertEqual(refusal.exception.code, "FAILED_PRECONDITION")
        self.assertEqual(store.read(self.notebook, "README.md").content, b"- b\n")

    def test_read_lists_a_documents_outline_notes_and_bodies(self):
        content = "- id:: doc\n\n# Trip\n\nIntro\n\n- [x] pack:: bags\n    > a body\n    - id:: k3x9\n    - socks\n"
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content.encode())})
        notebook_id = self.notebook.pk

        by_cache_id = re.compile(rf"{notebook_id}_(?!doc$|k3x9$)[A-Za-z0-9]+")
        refs = {}

        def shape(node):
            children = [shape(child) for child in node.get("children", [])]
            ref = node["ref"]
            if by_cache_id.fullmatch(ref):
                refs[node["text"]] = ref
                ref = "<cache ID>"
            return (ref, node["kind"], node["text"], children)

        self.assertEqual(
            shape(notes.read(self.owner, self.readme, depth=4)),
            (
                f"{notebook_id}_doc",
                "document",
                "README",
                [
                    (
                        "<cache ID>",
                        "outlineNote",
                        "Trip",
                        [
                            ("<cache ID>", "body", "Intro", []),
                            (
                                f"{notebook_id}_k3x9",
                                "outlineNote",
                                "pack:: bags",
                                [
                                    ("<cache ID>", "body", "a body", []),
                                    ("<cache ID>", "outlineNote", "socks", []),
                                ],
                            ),
                        ],
                    ),
                ],
            ),
        )
        self.assertEqual(len(set(refs.values())), 4)
        for ref, text in (
            (refs["socks"], "socks"),
            (f"{notebook_id}_k3x9", "pack:: bags"),
        ):
            with self.subTest(ref=ref):
                node = notes.read(self.owner, ref, depth=0)
                self.assertEqual(
                    (node["text"], node["operations"]),
                    (
                        text,
                        [
                            "read",
                            "insert",
                            "move",
                            "delete",
                            "setText",
                            "setListType",
                            "setChecked",
                            "ensureId",
                        ],
                    ),
                )
                self.assertEqual(node["version"], store.read(self.notebook, "README.md").blob_hash)

    def test_an_id_two_notes_come_to_share_names_the_first_though_both_had_cache_ids(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n- b\n")})
        notes.read(self.owner, self.readme, depth=1)
        twins = b"- a\n    - id:: twin\n- b\n    - id:: twin\n"
        version = store.version(self.notebook, "README.md")
        store.commit(self.notebook, self.owner, "", {"README.md": (version, twins)})

        refs = [child["ref"] for child in notes.read(self.owner, self.readme, depth=1)["children"]]

        self.assertEqual([notes.read(self.owner, ref)["text"] for ref in refs], ["a", "b"])
        self.assertEqual(notes.read(self.owner, f"{self.notebook.pk}_twin")["text"], "a")

    def test_insert_and_read_give_a_new_note_the_same_reference(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n")})

        result = notes.call(self.owner, [{"op": "insert", "parent": self.readme, "text": "b"}])

        inserted = result["results"][0]["ref"]
        children = notes.read(self.owner, self.readme, depth=1)["children"]
        self.assertEqual(inserted, children[1]["ref"])
        self.assertRegex(inserted, rf"^{self.notebook.pk}_[A-Za-z0-9]+$")

    def test_the_documents_id_names_the_document_over_a_note_holding_it(self):
        store.commit(self.notebook, self.owner, "", {"README.md": (None, b"- a\n- b\n")})
        [_, b] = notes.read(self.owner, self.readme, depth=1)["children"]
        taken = b["ref"].split("_", 1)[1]
        content = f"- id:: {taken}\n\n- a\n- b\n    - id:: {taken}\n".encode()
        version = store.version(self.notebook, "README.md")
        store.commit(self.notebook, self.owner, "", {"README.md": (version, content)})

        [_, after] = notes.read(self.owner, self.readme, depth=1)["children"]

        self.assertEqual(notes.read(self.owner, b["ref"])["kind"], "document")
        self.assertNotEqual(after["ref"], b["ref"])
        self.assertEqual(notes.read(self.owner, after["ref"])["text"], "b")

    def test_a_reference_no_note_holds_is_not_found(self):
        content = b"- a\n    - id:: twin\n- b\n"
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content)})
        notebook_id = self.notebook.pk
        for ref in (
            f"{notebook_id}/README.md/k3x9",
            f"{notebook_id}/README.md/0/0",
            f"{notebook_id}_k3x9",
        ):
            with self.subTest(ref=ref), self.assertRaises(notes.Refusal) as refusal:
                notes.read(self.owner, ref)
            self.assertEqual(refusal.exception.code, "NOT_FOUND")

    def test_a_reference_too_long_to_name_a_note_is_refused(self):
        with self.assertRaises(notes.Refusal) as refusal:
            notes.read(self.owner, f"{self.notebook.pk}/README.md/{'9' * 5000}")
        self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_notes_sharing_an_id_are_listed_by_cache_id_and_the_id_names_the_first(self):
        content = b"- a\n    - id:: twin\n- b\n    - id:: twin\n"
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content)})
        notebook_id = self.notebook.pk

        children = notes.read(self.owner, self.readme, depth=1)["children"]

        [first, second] = [child["ref"] for child in children]
        self.assertEqual(first, f"{notebook_id}_twin")
        self.assertRegex(second, rf"^{notebook_id}_(?!twin$)[A-Za-z0-9]+$")
        self.assertEqual(notes.read(self.owner, first)["text"], "a")
        self.assertEqual(notes.read(self.owner, second)["text"], "b")

    def test_reading_a_document_parses_it_a_fixed_number_of_times_whatever_its_ids(self):
        content = "".join(f"- note {i}\n    - id:: n{i}\n" for i in range(5)).encode()
        store.commit(self.notebook, self.owner, "", {"README.md": (None, content)})

        with mock.patch.object(source.text_format, "read", wraps=source.text_format.read) as read:
            children = notes.read(self.owner, self.readme, depth=1)["children"]

        self.assertEqual(len(children), 5)
        self.assertLessEqual(read.call_count, 2)

    def test_a_document_holds_only_utf8_text(self):
        binary = {"content": "/wA=", "contentEncoding": "base64"}

        for operation in (
            {"op": "setContent", "target": self.readme, **binary},
            {"op": "insert", "parent": "me", "kind": "notebook", "text": "Bytes", **binary},
        ):
            with self.subTest(op=operation["op"]), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, [operation], {self.readme: None})
            self.assertEqual(
                (refusal.exception.code, str(refusal.exception)),
                ("INVALID_ARGUMENT", "content: a document is UTF-8 text."),
            )
        self.assertFalse(Notebook.objects.filter(name="Bytes").exists())

    def test_a_notebook_adds_and_renames_no_files(self):
        self.set_content("- a\n", None)

        for operation in (
            {"op": "insert", "parent": self.notebook.pk, "kind": "document", "text": "Plan"},
            {"op": "setText", "target": self.readme, "text": "Plan"},
            {"op": "delete", "target": self.readme, "withChildren": True},
        ):
            with self.subTest(op=operation["op"]), self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, [operation])
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_deleting_a_notebook_deletes_its_history(self):
        store.commit(
            self.notebook, self.owner, "", {"README.md": (None, b"- a\n    - id:: k3x9\n")}
        )
        delete = {"op": "delete", "target": self.notebook.pk, "withChildren": True}

        with self.assertRaises(notes.Refusal):
            notes.call(self.owner, [{**delete, "withChildren": False}])
        with self.assertRaises(notes.Refusal) as refusal:
            notes.call(self.owner, [delete, {"op": "setText", "target": self.notebook.pk}])
        self.assertEqual(refusal.exception.index, 1)
        preview = notes.call(self.owner, [delete], dry_run=True)
        self.assertTrue(Notebook.objects.filter(pk=self.notebook.pk).exists())

        result = notes.call(self.owner, [delete])

        self.assertEqual(preview["changes"], result["changes"])
        self.assertEqual(result["results"], [{"ref": self.notebook.pk}])
        self.assertEqual(result["changes"], [{"ref": self.notebook.pk, "change": "deleted"}])
        self.assertFalse(Notebook.objects.filter(pk=self.notebook.pk).exists())
        self.assertFalse(GitObject.objects.exists())
