from pathlib import Path
from unittest import mock

import yaml
from accounts.models import User
from django.test import TestCase
from notes import service as notes

from . import search, source, store, text_format
from .models import Notebook, NotebookMember

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/note-search/cases.yaml"


def notebook(owner, name, files):
    created = Notebook.objects.create(name=name, owner=owner)
    store.commit(created, owner, "", {path: (None, text.encode()) for path, text in files.items()})
    return created


def walk(node):
    yield node
    for child in node.get("children", []):
        yield from walk(child)


def matched(node):
    return [each for each in walk(node) if each.get("matched")]


class SearchTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")
        cls.other = User.objects.create_user("other@example.test")

    def notebook(self, name, files, owner=None):
        return notebook(owner or self.owner, name, files)

    def found(self, query, ref="me", **options):
        return notes.read(self.owner, ref, query=query, **options)

    def note(self, ref):
        """The parsed note a read node's reference names."""
        return source.open_call(self.owner, ref.split("_", 1)[0]).note(ref, "ref").note

    def shown(self, node):
        """The text and bodies' text the editor shows for a matched node."""
        note = self.note(node["ref"])
        return {"text": text_format.editor_text(note), "body": search._body(note)}

    def texts(self, query, **options):
        return [self.shown(node)["text"] for node in matched(self.found(query, **options))]

    def test_shared_cases(self):
        for case in yaml.safe_load(CASES.read_text()):
            with self.subTest(case["name"]):
                notebook = self.notebook("Cases", {"README.md": case["document"]})
                wanted = [m if isinstance(m, dict) else {"text": m} for m in case["matches"]]
                hits = [self.shown(node) for node in matched(self.found(case["query"]))]
                self.assertEqual(
                    [{key: hit[key] for key in match} for hit, match in zip(hits, wanted)], wanted
                )
                self.assertEqual(len(hits), len(wanted))
                notebook.delete()

    def test_documents_whose_text_spells_a_match_differently_are_still_searched(self):
        # Each token appears in the note's text but not as one run of the file's characters.
        document = (
            "- a **bold**word\n"
            "- x\\*y and &lt;tag&gt;\n"
            "- <u>under</u>line\n"
            "- due [tomorrow](date:2026-01-05)\n"
            "- x[soon](date:2026-01-05)\n"
            "- `<u>code` and &amp without a semicolon\n"
        )
        self.notebook("Spelled", {"README.md": document})
        for query, text in [
            ("boldword", "a boldword"),
            ("x*y", "x*y and <tag>"),
            ("<tag>", "x*y and <tag>"),
            ("underline", "underline"),
            ("due jan", "due 5 Jan 2026"),
            ("x5", "x5 Jan 2026"),
            ("<u>code", "<u>code and &amp without a semicolon"),
            ("&amp", "<u>code and &amp without a semicolon"),
        ]:
            with self.subTest(query):
                self.assertEqual(self.texts(query), [text])

    def test_a_date_link_spelled_otherwise_still_matches_its_label(self):
        for document in (
            '- due [t](date:2026-01-05 "title")\n',
            "- due [t](<date:2026-01-05>)\n",
            "- due [a\\]b](date:2026-01-05)\n",
            "- due [t][d]\n\n[d]: date:2026-01-05\n",
        ):
            with self.subTest(document):
                notebook = self.notebook("Dated", {"README.md": document})
                self.assertEqual(self.texts("jan"), ["due 5 Jan 2026"])
                notebook.delete()

    def test_a_query_across_a_link_matches_the_link_as_shown(self):
        for document, query in (
            ("- foo[bar](https://example.com)baz\n", "barbaz"),
            ('- foo[bar](https://example.com "title")baz\n', "barbaz"),
            ("- foo[bar][ref]baz\n\n[ref]: https://example.com\n", "barbaz"),
            ("- foo[b [a] r](https://example.com)baz\n", "rbaz"),
        ):
            with self.subTest(document):
                notebook = self.notebook("Linked", {"README.md": document})
                self.assertEqual(len(matched(self.found(query))), 1)
                notebook.delete()

    def test_a_note_kept_as_written_matches_its_source(self):
        # Test documents can't hold an autolink, so the shared cases leave it out.
        self.notebook("Personal", {"README.md": "- see <https://example.com/page>\n"})

        self.assertEqual(self.texts("example.com/page"), ["see <https://example.com/page>"])

    def test_a_match_comes_with_its_ancestors_bodies_and_first_children(self):
        document = (
            "- plan\n"
            "    - id:: k3x9\n"
            "    - [x] step\n"
            "        > first line\n"
            "        > second line\n"
            "        1. one\n"
            "        1. two\n"
            "        - three\n"
            "    - other\n"
        )
        notebook = self.notebook("Personal", {"README.md": document})

        root = self.found("step")

        [listed] = root["children"]
        self.assertEqual((listed["ref"], listed["text"]), (notebook.pk, "Personal"))
        self.assertNotIn("outlineChildCount", listed)
        [readme] = listed["children"]
        self.assertEqual(readme["outlineChildCount"], 1)
        [plan] = readme["children"]
        self.assertEqual((plan["ref"], plan["outlineChildCount"]), (f"{notebook.pk}_k3x9", 2))
        self.assertNotIn("matched", plan)
        [step] = plan["children"]
        self.assertTrue(step["matched"])
        self.assertEqual((step["checked"], step["outlineChildCount"]), (True, 3))
        self.assertEqual(step["runs"], [{"kind": "text", "text": "step", "marks": []}])
        body, one, two = step["children"]
        self.assertEqual(
            body["blocks"], [[{"kind": "text", "text": "first line second line", "marks": []}]]
        )
        self.assertEqual(
            [(child["marker"]["number"], child["hasChildren"]) for child in (one, two)],
            [(1, False), (2, False)],
        )
        self.assertEqual(self.shown(step), {"text": "step", "body": "first line second line"})
        self.assertFalse(root["moreMatches"])

    def test_a_match_shows_as_many_first_children_as_asked(self):
        self.notebook("Personal", {"README.md": "- match\n    - a\n    - b\n    - c\n"})

        [hit] = matched(self.found("match", childLimit=0))

        self.assertEqual((hit["children"], hit["outlineChildCount"]), ([], 3))

    def test_a_match_previews_its_first_children_whether_or_not_they_lead_to_matches(self):
        self.notebook("Personal", {"README.md": "- top\n    - inner top\n    - b\n    - c\n"})

        [outer, inner] = matched(self.found("top"))

        self.assertEqual(len(outer["children"]), 2)
        self.assertIs(outer["children"][0], inner)

    def test_a_notebook_refused_after_its_first_match_leaves_the_limit_to_the_others(self):
        self.notebook("A", {"README.md": "- match a1\n- match a2\n"})
        self.notebook("B", {"README.md": "- match b\n"})
        real = source.TextNote.read

        def refuse_a1(note, depth, content=False):
            if "a1" in note.text:
                note.call.refuse("FAILED_PRECONDITION", "changed while read")
            return real(note, depth, content)

        with mock.patch.object(source.TextNote, "read", refuse_a1):
            root = self.found("match", limit=1)

        self.assertEqual([self.shown(node)["text"] for node in matched(root)], ["match b"])
        self.assertFalse(root["moreMatches"])

    def test_a_note_without_an_id_is_named_by_the_cache_id_its_url_uses(self):
        notebook = self.notebook("Personal", {"README.md": "- alpha\n- beta\n"})

        [hit] = matched(self.found("beta"))

        document = source.open_call(self.owner, notebook.pk).note_at("README.md")
        [_, beta] = document.parsed.children
        self.assertEqual(hit["ref"], f"{notebook.pk}_{document.node_of(beta)['cacheId']}")

    def test_matches_follow_the_account_lists_order_then_document_order(self):
        self.notebook("Beta", {"README.md": "- match b1\n- match b2\n"})
        self.notebook("Alpha", {"README.md": "- match a1\n"})

        self.assertEqual(self.texts("match"), ["match a1", "match b1", "match b2"])

    def test_a_match_under_a_match_shows_beneath_it_and_counts(self):
        self.notebook("Personal", {"README.md": "- match a\n    - match b\n- match c\n"})

        root = self.found("match", limit=2)

        [outer] = matched(root)[:1]
        self.assertEqual(
            [self.shown(node)["text"] for node in matched(root)], ["match a", "match b"]
        )
        self.assertTrue(outer["children"][0]["matched"])
        self.assertTrue(root["moreMatches"])

    def test_at_most_the_limit_and_whether_more_match(self):
        self.notebook("A", {"README.md": "".join(f"- match {n}\n" for n in range(3))})
        self.notebook("B", {"README.md": "".join(f"- match {n}\n" for n in range(3, 6))})

        root = self.found("match")

        self.assertEqual(
            [self.shown(node)["text"] for node in matched(root)], [f"match {n}" for n in range(5)]
        )
        self.assertTrue(root["moreMatches"])
        self.assertFalse(self.found("match 5")["moreMatches"])
        self.assertEqual(len(matched(self.found("match", limit=2))), 2)

    def test_only_notebooks_the_user_can_access_but_the_excluded_one(self):
        shared = self.notebook("Shared", {"README.md": "- match shared\n"}, owner=self.other)
        NotebookMember.objects.create(notebook=shared, user=self.owner)
        self.notebook("Private", {"README.md": "- match private\n"}, owner=self.other)
        open_one = self.notebook("Open", {"README.md": "- match open\n"})

        self.assertEqual(self.texts("match"), ["match open", "match shared"])
        self.assertEqual(self.texts("match", exclude=open_one.pk), ["match shared"])

    def test_the_excluded_notebook_is_left_out_from_any_start(self):
        open_one = self.notebook("Open", {"README.md": "- match\n"})

        for start in (open_one.pk, f"{open_one.pk}/README.md"):
            with self.subTest(start):
                root = self.found("match", start, exclude=open_one.pk)
                self.assertEqual((root["children"], root["moreMatches"]), ([], False))

    def test_a_notebook_matches_by_name_without_its_notes(self):
        trip = self.notebook("Kraków trip", {"README.md": "- Sights\n    - Wawel\n"})
        self.notebook("Bakery plan", {"README.md": "- Opening\n"})

        root = self.found("KRAKÓW")

        [named] = root["children"]
        self.assertEqual((named["ref"], named["matched"]), (trip.pk, True))
        self.assertNotIn("children", named)
        self.assertFalse(root["moreMatches"])

    def test_a_notebook_matching_by_name_shows_its_notes_matches_beneath_it(self):
        self.notebook("Plans", {"README.md": "- plans for spring\n- autumn\n"})

        [named] = self.found("plans")["children"]

        self.assertTrue(named["matched"])
        self.assertEqual(
            [self.shown(node)["text"] for node in matched(named)[1:]], ["plans for spring"]
        )

    def test_notebooks_match_by_name_past_the_limit_without_counting(self):
        self.notebook("A plan", {"README.md": "".join(f"- plan {n}\n" for n in range(6))})
        late = self.notebook("Z plan", {"README.md": "- other\n"})

        root = self.found("plan")

        notebooks = [node for node in matched(root) if node["kind"] == "notebook"]
        outline = [node for node in matched(root) if node["kind"] == "outlineNote"]
        self.assertEqual([node["text"] for node in notebooks], ["A plan", "Z plan"])
        self.assertEqual(len(outline), 5)
        self.assertTrue(root["moreMatches"])
        self.assertEqual(root["children"][-1]["ref"], late.pk)

    def test_the_excluded_notebook_and_the_start_do_not_match_by_name(self):
        trip = self.notebook("Trip", {"README.md": "- Sights\n"})

        self.assertEqual(self.found("trip", exclude=trip.pk)["children"], [])
        self.assertEqual(self.found("trip", trip.pk)["children"], [])

    def test_a_query_without_tokens_matches_nothing(self):
        self.notebook("Personal", {"README.md": "- alpha\n"})

        root = self.found("  ")

        self.assertEqual((root["ref"], root["children"], root["moreMatches"]), ("me", [], False))

    def test_a_read_with_a_query_starts_at_a_notebook_or_document_but_not_a_note(self):
        notebook = self.notebook("Personal", {"README.md": "- match\n"})

        self.assertEqual(len(matched(self.found("match", notebook.pk))), 1)
        self.assertEqual(len(matched(self.found("match", f"{notebook.pk}/README.md"))), 1)
        [hit] = matched(self.found("match"))
        with self.assertRaises(notes.Refusal) as refusal:
            self.found("match", hit["ref"])
        self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_options_only_a_query_takes_are_refused_without_one_and_depth_and_content_with_one(
        self,
    ):
        notebook = self.notebook("Personal", {"README.md": "- match\n"})
        readme = f"{notebook.pk}/README.md"

        for options in ({"exclude": notebook.pk}, {"limit": 3}, {"childLimit": 1}):
            with self.subTest(options), self.assertRaises(notes.Refusal) as refusal:
                notes.read(self.owner, readme, **options)
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")
        for options in ({"depth": 3}, {"content": True}):
            with self.subTest(options), self.assertRaises(notes.Refusal) as refusal:
                self.found("match", readme, **options)
            self.assertEqual(refusal.exception.code, "INVALID_ARGUMENT")

    def test_a_start_leading_to_no_match_gives_no_count(self):
        notebook = self.notebook("Personal", {"README.md": "- alpha\n"})

        root = self.found("beta", f"{notebook.pk}/README.md")

        self.assertEqual(root["children"], [])
        self.assertNotIn("outlineChildCount", root)

    def test_a_document_that_cant_match_is_not_read(self):
        self.notebook("Personal", {"README.md": "- alpha\n"})

        with mock.patch.object(source.Tree, "reading") as reading:
            root = self.found("beta")

        reading.assert_not_called()
        self.assertEqual(root["children"], [])

    def test_a_notebook_whose_file_goes_while_read_leaves_the_others(self):
        self.notebook("A", {"README.md": "- match a\n"})
        self.notebook("B", {"README.md": "- match b\n"})
        real = store.contents

        def first_vanishes(notebook, hashes):
            return {} if notebook.name == "A" else real(notebook, hashes)

        with mock.patch.object(store, "contents", first_vanishes):
            self.assertEqual(self.texts("match"), ["match b"])


class MultiFileSearchTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")

    def setUp(self):
        self.enterContext(mock.patch.object(source.NotebookCall, "single_file", False))

    def test_every_document_by_path_and_no_plain_file(self):
        files = {
            "notes/b.md": "- match in b\n",
            "a.md": "- match in a\n",
            "match.txt": "- match in a plain file\n",
        }
        notebook(self.owner, "Personal", files)

        [listed] = notes.read(self.owner, "me", query="match")["children"]

        a, folder = listed["children"]
        self.assertEqual((a["text"], folder["kind"]), ("a", "folder"))
        self.assertEqual([child["text"] for child in folder["children"]], ["b"])
        self.assertEqual(len(matched(listed)), 2)

    def test_the_excluded_notebook_is_left_out_from_its_folders(self):
        personal = notebook(self.owner, "Personal", {"notes/b.md": "- match in b\n"})

        root = notes.read(self.owner, f"{personal.pk}/notes", query="match", exclude=personal.pk)

        self.assertEqual(root["children"], [])


class SearchApiTests(TestCase):
    def test_signed_in_users_read_their_notebooks_matches_over_http(self):
        owner = User.objects.create_user("owner@example.test")
        personal = notebook(owner, "Personal", {"README.md": "- match\n"})
        url = "/api/notes/me"

        self.assertEqual(self.client.get(url, {"query": "match"}).status_code, 403)
        self.client.force_login(owner)
        response = self.client.get(url, {"query": "match"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(matched(response.json())), 1)
        excluded = self.client.get(url, {"query": "match", "exclude": personal.pk}).json()
        self.assertEqual((excluded["children"], excluded["moreMatches"]), ([], False))
        for limits in ({"limit": 51}, {"childLimit": 11}):
            with self.subTest(**limits):
                too_many = self.client.get(url, {"query": "match", **limits})
                self.assertEqual(too_many.status_code, 400)
