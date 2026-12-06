from unittest import mock

from accounts.models import User
from django.test import TestCase

from . import text_format

SOURCE = """\
# Trip

* [ ] Book flights
    - id:: k3x9
    > Seats 14A.
- Hotel
"""


class TextFormatApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = User.objects.create_user("owner@example.test", "Owner-password-123")

    def setUp(self):
        self.client.force_login(self.user)

    def post(self, kind, body):
        return self.client.post(f"/api/text-format/{kind}", body, content_type="application/json")

    def refused(self, tree, **body):
        """The reply to writing `tree`, which mustn't reach the writer."""
        with mock.patch.object(text_format, "write", side_effect=AssertionError("wrote")) as write:
            response = self.post("write", {"tree": tree, **body})
        write.assert_not_called()
        return response

    def test_only_signed_in_users_reach_the_format(self):
        self.client.logout()

        self.assertEqual(self.post("read", {"text": ""}).status_code, 403)
        self.assertEqual(
            self.post("write", {"tree": {"id": None, "children": []}}).status_code, 403
        )

    def test_read_gives_the_tree(self):
        result = self.post("read", {"text": SOURCE}).json()

        heading = result["tree"]["children"][0]
        flights, hotel = heading["children"]
        self.assertEqual(heading["marker"], {"kind": "heading", "level": 1})
        self.assertEqual((flights["checkbox"], flights["id"]), ("open", "k3x9"))
        self.assertEqual(
            flights["children"][0]["blocks"],
            [[{"kind": "text", "text": "Seats 14A.", "marks": []}]],
        )
        self.assertEqual(hotel["runs"], [{"kind": "text", "text": "Hotel", "marks": []}])

    def test_write_keeps_the_sources_spelling_for_notes_it_leaves_alone(self):
        tree = self.post("read", {"text": SOURCE}).json()["tree"]
        tree["children"][0]["children"][1]["runs"][0]["text"] = "Hotel in Alfama"

        result = self.post("write", {"tree": tree, "source": SOURCE}).json()

        self.assertEqual(result["text"], SOURCE.replace("- Hotel", "- Hotel in Alfama"))

    def test_write_without_a_source_gives_canonical_spelling(self):
        tree = self.post("read", {"text": SOURCE}).json()["tree"]

        text = self.post("write", {"tree": tree}).json()["text"]

        self.assertIn("- [ ] Book flights", text)
        self.assertNotIn("* [ ]", text)

    def test_write_refuses_what_isnt_an_outline_tree(self):
        self.assertEqual(self.post("write", {"tree": {"children": [{}]}}).status_code, 400)

    def test_write_says_whether_the_text_reads_back_as_the_tree(self):
        def faithful(tree):
            return self.post("write", {"tree": tree}).json()["faithful"]

        bodies = (
            "# Trip\n\nFour **days**, see [map](https://example.com).\n\n```\ncode\n```\n\n- a\n"
        )
        self.assertTrue(faithful(self.post("read", {"text": bodies}).json()["tree"]))
        self.assertTrue(faithful(chain(199)[0]))
        # The reader drops the text of a note nested deeper.
        self.assertFalse(faithful(chain(200)[0]))
        # The writer numbers b 1000000000, which CommonMark doesn't read as a list item.
        numbered = {**outline(), "marker": {"kind": "number", "start": 999_999_999}}
        unnumbered = {**outline(), "marker": {"kind": "number", "start": None}}
        self.assertFalse(faithful({"id": None, "children": [numbered, unnumbered]}))

    def test_write_counts_text_the_format_spells_its_own_way_as_read_back(self):
        def faithful(*runs):
            tree = {"id": None, "children": [{**outline(), "runs": list(runs)}, outline()]}
            return self.post("write", {"tree": tree}).json()["faithful"]

        def text(value, *marks):
            return {"kind": "text", "text": value, "marks": list(marks)}

        self.assertTrue(faithful(text("Flights ")))
        self.assertTrue(faithful(text("Flights\u00a0")))
        self.assertTrue(faithful(text("a"), {"kind": "break"}))
        self.assertTrue(faithful(text("a ", "bold"), text("b")))

    def test_write_counts_a_body_the_format_spells_its_own_way_as_read_back(self):
        body = {
            "kind": "body",
            "blocks": [[{"kind": "text", "text": "c ", "marks": []}, {"kind": "break"}]],
            "cacheId": None,
        }
        breaks = {"kind": "body", "blocks": [[{"kind": "break"}]], "cacheId": None}
        for child in (body, breaks):
            tree = {"id": None, "children": [{**outline(), "children": [child]}]}
            self.assertTrue(self.post("write", {"tree": tree}).json()["faithful"], child)

    def test_write_refuses_a_tree_nested_past_what_it_can_hold(self):
        self.assertEqual(self.post("write", {"tree": chain(5000)[0]}).status_code, 400)

    def test_write_refuses_text_of_the_wrong_type(self):
        for text in (5, None):
            runs = [{"kind": "text", "text": text, "marks": []}]
            tree = {"id": None, "children": [{**outline(), "runs": runs}]}
            self.assertEqual(self.post("write", {"tree": tree}).status_code, 400, text)

    def test_write_refuses_a_tree_whose_indentation_passes_the_file_limit(self):
        tree, deepest = chain(198)
        deepest.extend(outline() for _ in range(15_000))

        self.assertEqual(self.refused(tree).json(), {"tree": "Over the file limit."})

    def test_write_counts_each_line_break_in_a_notes_strings_toward_the_file_limit(self):
        breaks = "x\n" * 15_000
        link = {"kind": "link", "href": f"https://a/{breaks}", "runs": []}
        hard_breaks = [{"kind": "break"} for _ in range(15_000)]
        for runs in ([{"kind": "verbatim", "text": breaks}], [link], hard_breaks):
            tree, deepest = chain(198)
            deepest.append({**outline(), "runs": runs})

            response = self.refused(tree)
            self.assertEqual(response.json(), {"tree": "Over the file limit."}, runs[0]["kind"])

    def test_write_counts_the_sources_kept_lines_toward_the_file_limit(self):
        # One note spelled over many lines, which the writer would keep indented to its new depth.
        source = "- " + "\n  ".join(["a"] * 15_000) + "\n"
        tree, deepest = chain(198)
        deepest.extend(self.post("read", {"text": source}).json()["tree"]["children"])

        response = self.refused(tree, source=source)
        self.assertEqual(response.json(), {"tree": "Over the file limit."})

    def test_write_counts_list_numbers_toward_the_file_limit(self):
        start = int("9" * 2000)
        numbered = {**outline(), "marker": {"kind": "number", "start": start}}
        continued = {**outline(), "marker": {"kind": "number", "start": None}}
        tree = {"id": None, "children": [numbered, *(continued for _ in range(6000))]}

        self.assertEqual(self.refused(tree).json(), {"tree": "Over the file limit."})

    def test_write_refuses_a_marker_number_that_isnt_one(self):
        for marker in (
            {"kind": "heading", "level": "1"},
            {"kind": "heading", "level": 7},
            {"kind": "heading", "level": 10**9},
            {"kind": "number", "start": "5"},
        ):
            tree = {"id": None, "children": [{**outline(), "marker": marker}]}
            self.assertEqual(self.refused(tree).status_code, 400, marker)


def outline():
    return {
        "kind": "outline",
        "marker": {"kind": "bullet"},
        "checkbox": None,
        "name": None,
        "runs": [],
        "id": None,
        "cacheId": None,
        "children": [],
    }


def chain(depth):
    """A tree of `depth` notes each nested in the last, and the deepest one's children."""
    tree = {"id": None, "children": []}
    children = tree["children"]
    for _ in range(depth):
        child = {**outline(), "runs": [{"kind": "text", "text": "x", "marks": []}]}
        children.append(child)
        children = child["children"]
    return tree, children
