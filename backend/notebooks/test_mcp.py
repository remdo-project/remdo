import json
from unittest.mock import patch

from accounts.models import User
from asgiref.sync import sync_to_async
from django.conf import settings
from django.db import DatabaseError
from django.test import TransactionTestCase, override_settings
from mcp_server.test_server import McpClient
from notes import service as note_service

from . import store
from .models import Notebook

NOTE_TOOLS = {
    "read_note",
    "insert_note",
    "move_note",
    "delete_note",
    "set_note_text",
    "set_note_list_type",
    "set_note_checked",
    "set_note_content",
    "ensure_note_id",
}


class NotebookMcpTests(McpClient, TransactionTestCase):
    def setUp(self):
        super().setUp()
        # These tests commit for real, and the notice would reach whatever hub the
        # environment's port block serves, such as a developer's running stack.
        self.enterContext(patch("notes.service.notify_document_list_changed"))

    async def tool_names(self):
        response = await self.request({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        return {tool["name"] for tool in response.json()["result"]["tools"]}

    async def call_json(self, name, arguments):
        result = await self.call(name, arguments)
        self.assertFalse(result.get("isError"), result)
        return json.loads(result["content"][0]["text"])

    async def test_every_user_sees_the_note_tools_alone(self):
        self.assertEqual(NOTE_TOOLS, await self.tool_names())

    async def test_listed_tools_have_distinct_titles(self):
        response = await self.request({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        titles = [tool["title"] for tool in response.json()["result"]["tools"]]

        self.assertCountEqual(titles, set(titles))

    async def test_an_agent_creates_reads_and_changes_a_document(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n"}
        )
        [notebook] = inserted["results"]
        account = await self.call_json("read_note", {"depth": 2})
        self.assertEqual(account["ref"], "me")
        [listed] = [child for child in account["children"] if child["ref"] == notebook["ref"]]
        [readme] = listed["children"]
        document = await self.call_json("read_note", {"ref": readme["ref"], "content": True})
        self.assertEqual((document["kind"], document["content"]), ("document", "- a\n"))

        edit = {
            "target": document["ref"],
            "content": "- b\n",
            "expected": {document["ref"]: document["version"]},
        }
        await self.call_json("set_note_content", edit)
        stale = self.error_text(await self.call("set_note_content", edit))

        current = (await sync_to_async(self.read)(notebook["ref"], "README.md")).blob_hash
        self.assertEqual(
            stale,
            "FAILED_PRECONDITION: 'README.md' changed since it was read. "
            f'Current versions: {{"{document["ref"]}": "{current}"}}',
        )

    async def test_an_agent_reads_the_notes_matching_a_query(self):
        await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n- bee\n"}
        )

        account = await self.call_json("read_note", {"query": "bee", "limit": 1})

        [listed] = account["children"]
        [readme] = listed["children"]
        [hit] = readme["children"]
        self.assertTrue(hit["matched"])
        self.assertEqual(hit["text"], "bee")
        self.assertFalse(account["moreMatches"])
        for limits in ({"limit": 51}, {"limit": 0}, {"childLimit": 11}):
            with self.subTest(**limits):
                refused = await self.call("read_note", {"query": "bee", **limits})
                self.assertIn("Input validation error", self.error_text(refused))

    async def test_an_agent_sets_a_list_type_and_checks_notes(self):
        [notebook] = (
            await self.call_json(
                "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n    - b\n"}
            )
        )["results"]
        readme = f"{notebook['ref']}/README.md"
        [a] = (await self.call_json("read_note", {"ref": readme}))["children"]

        dry_run = await self.call_json(
            "set_note_list_type", {"target": a["ref"], "listType": "check", "dryRun": True}
        )
        await self.call_json("set_note_list_type", {"target": readme, "listType": "number"})
        await self.call_json("set_note_checked", {"target": a["ref"], "checked": True})
        checked = (await sync_to_async(self.read)(notebook["ref"], "README.md")).content
        await self.call_json("set_note_checked", {"target": a["ref"], "checked": False})

        self.assertEqual(dry_run["results"], [{"ref": a["ref"]}])
        unchecked = (await sync_to_async(self.read)(notebook["ref"], "README.md")).content
        self.assertEqual(checked, b"1. ~~a~~\n    - ~~b~~\n")
        self.assertEqual(unchecked, b"1. a\n    - b\n")

    async def test_an_agent_links_a_note_and_edits_it_by_its_id(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n- b\n"}
        )
        [notebook] = inserted["results"]
        document = await self.call_json(
            "read_note", {"ref": f"{notebook['ref']}/README.md", "runs": True}
        )
        [first, _] = document["children"]
        self.assertEqual(first["runs"], [{"kind": "text", "text": "a", "marks": []}])

        ensured = await self.call_json("ensure_note_id", {"target": first["ref"]})
        [result] = ensured["results"]
        await self.call_json("set_note_text", {"target": result["ref"], "text": "a, linked"})

        content = (await sync_to_async(self.read)(notebook["ref"], "README.md")).content
        self.assertEqual(content.decode(), f"- a, linked\n    - id:: {result['id']}\n- b\n")
        self.assertEqual(result["ref"], f"{notebook['ref']}_{result['id']}")

    async def test_an_agent_inserts_moves_and_deletes_notes(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n"}
        )
        [notebook] = inserted["results"]
        readme = f"{notebook['ref']}/README.md"

        notes = await self.call_json("insert_note", {"parent": readme, "markdown": "- b\n- c\n"})
        [b, c] = notes["results"][0]["refs"]
        await self.call_json("move_note", {"target": c, "parent": readme, "position": "first"})
        await self.call_json("delete_note", {"target": b})

        content = (await sync_to_async(self.read)(notebook["ref"], "README.md")).content
        self.assertEqual(content.decode(), "- c\n- a\n")

    async def test_an_agent_inserts_one_note_given_its_text(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n"}
        )
        [notebook] = inserted["results"]

        await self.call_json(
            "insert_note", {"parent": f"{notebook['ref']}/README.md", "text": "Scope"}
        )

        content = (await sync_to_async(self.read)(notebook["ref"], "README.md")).content
        self.assertEqual(content.decode(), "- a\n- Scope\n")

    async def test_results_link_notebooks_and_their_notes(self):
        inserted = await self.call_json("insert_note", {"kind": "notebook", "text": "Plan"})
        [notebook] = inserted["results"]

        def url(ref):
            return f"{settings.APP_ORIGIN}/n/{ref}"

        readme = f"{notebook['ref']}/README.md"
        notes = await self.call_json("insert_note", {"parent": readme, "markdown": "- a\n- b\n"})
        [added] = notes["results"]
        account = await self.call_json("read_note", {"depth": 3})
        [listed] = [child for child in account["children"] if child["ref"] == notebook["ref"]]
        [document] = listed["children"]
        dry_run = await self.call_json(
            "insert_note", {"parent": readme, "markdown": "- c\n", "dryRun": True}
        )
        deleted = await self.call_json("delete_note", {"target": added["refs"][0]})

        added_urls = [url(ref) for ref in added["refs"]]
        self.assertEqual(notebook["url"], url(notebook["ref"]))
        self.assertEqual(added["urls"], added_urls)
        self.assertNotIn("url", account)
        self.assertEqual(listed["url"], url(notebook["ref"]))
        self.assertNotIn("url", document)
        self.assertEqual([child["url"] for child in document["children"]], added_urls)
        self.assertNotIn("urls", dry_run["results"][0])
        self.assertNotIn("url", deleted["results"][0])

    async def test_a_tool_with_nothing_to_change_succeeds_without_a_revision(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n"}
        )
        readme = f"{inserted['results'][0]['ref']}/README.md"
        [a] = (await self.call_json("read_note", {"ref": readme}))["children"]

        unchanged = await self.call_json("set_note_text", {"target": a["ref"], "text": "a"})

        self.assertEqual((unchanged["changes"], unchanged["revision"]), ([], None))

    async def test_a_tool_runs_only_its_own_operation(self):
        result = await self.call("insert_note", {"op": "delete", "kind": "notebook", "text": "x"})

        self.assertTrue(self.error_text(result).startswith("INVALID_ARGUMENT: "))

    async def test_set_note_content_refuses_a_version_with_replacements_which_dont_check_it(self):
        inserted = await self.call_json(
            "insert_note", {"kind": "notebook", "text": "Plan", "content": "- a\n"}
        )
        readme = f"{inserted['results'][0]['ref']}/README.md"
        edit = {"target": readme, "replacements": [{"old": "a", "new": "b"}]}

        refused = await self.call("set_note_content", {**edit, "expected": {readme: "stale"}})
        await self.call_json("set_note_content", edit)

        self.assertTrue(self.error_text(refused).startswith("INVALID_ARGUMENT: expected: "))

    async def test_an_agent_creates_a_notebook(self):
        await self.call_json("insert_note", {"kind": "notebook", "text": "Team"})

        account = await self.call_json("read_note", {})
        self.assertEqual([child["text"] for child in account["children"]], ["My notebook", "Team"])

    async def test_other_users_notebooks_read_and_change_as_missing_ones(self):
        other = await sync_to_async(User.objects.create_user)("other@example.test")
        theirs = await sync_to_async(Notebook.objects.create)(name="Theirs", owner=other)
        await sync_to_async(store.commit)(theirs, other, "", {store.README: (None, b"- Private\n")})
        [private] = (await sync_to_async(note_service.read)(other, f"{theirs.pk}/README.md"))[
            "children"
        ]

        async def outcomes(notebook_id, note_ref):
            return [
                await self.call("read_note", {"ref": notebook_id}),
                await self.call(
                    "insert_note", {"parent": f"{notebook_id}/README.md", "text": "Lost"}
                ),
                await self.call("set_note_text", {"target": note_ref, "text": "Lost"}),
                await self.call("set_note_text", {"target": notebook_id, "text": "Lost"}),
            ]

        missing = await outcomes("missingdoc", "missingdoc_note")
        for result in missing:
            self.assertTrue(self.error_text(result).startswith("NOT_FOUND: "), result)
        self.assertEqual(await outcomes(theirs.pk, private["ref"]), missing)
        stored = await sync_to_async(self.read)(theirs.pk, "README.md")
        self.assertEqual(stored.content, b"- Private\n")
        account = await self.call_json("read_note", {})
        self.assertNotIn(theirs.pk, [child["ref"] for child in account["children"]])

    async def test_a_new_notebook_reads_as_empty_without_storing_its_document(self):
        [notebook] = (await self.call_json("insert_note", {"kind": "notebook", "text": "New"}))[
            "results"
        ]
        readme = f"{notebook['ref']}/README.md"

        self.assertEqual((await self.call_json("read_note", {"ref": readme}))["children"], [])
        missing = self.error_text(
            await self.call("insert_note", {"parent": f"{notebook['ref']}_missing", "text": "x"})
        )

        self.assertTrue(missing.startswith("NOT_FOUND: "), missing)
        self.assertIsNone((await sync_to_async(self.read)(notebook["ref"], "README.md")).content)

    async def test_deeply_nested_notes_are_stored_and_read(self):
        markdown = "".join(
            f"{'  ' * depth}- {'Leaf' if depth == 189 else 'Parent'}\n" for depth in range(190)
        )
        [notebook] = (
            await self.call_json(
                "insert_note", {"kind": "notebook", "text": "Deep", "content": markdown}
            )
        )["results"]

        document = await self.call_json(
            "read_note", {"ref": f"{notebook['ref']}/README.md", "depth": 1}
        )

        [top] = document["children"]
        self.assertEqual((top["text"], top["hasChildren"]), ("Parent", True))
        stored = await sync_to_async(self.read)(notebook["ref"], "README.md")
        self.assertEqual(stored.content.decode(), markdown)

    @override_settings(SENTRY_DSN="https://public@errors.example.test/1")
    async def test_failures_remdo_caused_are_reported_and_client_errors_are_not(self):
        with patch("sentry_sdk.capture_exception") as capture:
            with patch("notes.service.read", side_effect=DatabaseError):
                unavailable = await self.call("read_note", {})
            invalid = await self.call("read_note", {"ref": "missing"})

        self.assertTrue(self.error_text(unavailable).startswith("UNAVAILABLE: "))
        self.assertTrue(self.error_text(invalid).startswith("NOT_FOUND: "))
        [[reported], _] = capture.call_args
        self.assertEqual(capture.call_count, 1)
        self.assertIsInstance(reported.__cause__, DatabaseError)

    async def test_a_write_that_fails_before_committing_is_unavailable_not_unconfirmed(self):
        notebook = await sync_to_async(Notebook.objects.create)(name="Trip", owner=self.user)
        readme = f"{notebook.pk}/README.md"

        with patch("notebooks.store.commit", side_effect=DatabaseError):
            result = await self.call(
                "set_note_content",
                {"target": readme, "content": "- a\n", "expected": {readme: None}},
            )

        self.assertTrue(self.error_text(result).startswith("UNAVAILABLE: "), result)
        document = await self.call_json("read_note", {"ref": readme, "content": True})
        self.assertEqual(document["content"], "")

    def read(self, notebook_id, path):
        return store.read(Notebook.objects.get(pk=notebook_id), path)
