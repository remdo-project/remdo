import dataclasses
import json
import re
from pathlib import Path

import yaml
from django.test import SimpleTestCase
from markdown_it.common.utils import MD_TRIM_CHARS

from . import text_format

REPO = Path(__file__).resolve().parents[2]
HOSTILE = """\
- id\\:: x
- \\# not a heading
- 1\\. not a number
- \\> not a quote
- \\*not emphasis\\*
- \\[not a link\\](y)
- ends in a backslash \\\\
- foo\\:: not a name
- name:: a named note
- a `code` span and `` ` `` backticks
- **bold *both* bold** and ~~struck~~
- <u>under</u> and **<u>both</u>**
- [link **bold**](note:abc) and [9 Jul 2026](date:2026-07-09)
- **bold [around](note:abc) a link**
- an ![image](x.png) here
- an <https://example.com> autolink
- a & ampersand < angle
    - id:: abc
3. starts at three
4. four
- back to bullets
    1. nested number
    - nested bullet after number
- [ ] open
- [x] done
    > body line one
    >
    > body line three
    - child after body
    > body after child
- a [reference link][ref] here

[ref]: https://example.com/ref
"""


def _rendered(source):
    """markdown-it's HTML with inline markup kept and whitespace dropped, to compare two texts."""
    html = text_format._markdown.render(source)
    html = re.sub(r"<(/?)(strong|em|s|u|code)>", lambda m: f"\x01{m[1]}{m[2]}\x02", html)
    # A date's label is presentation, so a date link compares by its target alone.
    html = re.sub(r'<a href="(date:[^"]*)">.*?</a>', lambda m: f"\x01a {m[1]}\x02", html)
    html = re.sub(r'<a href="([^"]*)">', lambda m: f"\x01a {m[1]}\x02", html).replace(
        "</a>", "\x01/a\x02"
    )
    html = re.sub(r'<img src="([^"]*)"[^>]*>', lambda m: f"\x01img {m[1]}\x02", html)
    return re.sub(r"\s+", "", re.sub(r"<[^>]+>", "", html))


def _tree(document):
    """A document's reading, leaving out outline notes' lines as written, which writing respells."""

    def note(node):
        fields = {f.name: getattr(node, f.name) for f in dataclasses.fields(node) if f.compare}
        if node.kind == "outline":
            del fields["source"]
        fields["children"] = [note(child) for child in node.children]
        return fields

    return document.id, [note(child) for child in document.children]


class EditorTextTests(SimpleTestCase):
    def test_the_shared_cases(self):
        # noteText and bodyText run the same cases (src/headless/outline-tree/outline-tree.spec.ts).
        cases = yaml.safe_load((REPO / "tests/fixtures/outline-tree/text.yaml").read_text("utf8"))
        for case in cases:
            with self.subTest(case["text"]):
                note = {**case["note"], "cacheId": None}
                if note["kind"] == "outline":
                    note.update(marker={"kind": "bullet"}, checkbox=None, id=None, children=[])
                source = text_format.write(text_format.from_json({"id": None, "children": [note]}))

                [read] = text_format.read(source).children

                self.assertEqual(text_format.editor_text(read), case["text"])


def _reread_runs(runs):
    """`runs`, given as text and marks, written as a note and read back."""
    runs = [text_format.Run("text", text, tuple(sorted(marks))) for text, *marks in runs]
    note = text_format.Note("outline", marker=("bullet",), runs=runs)
    [back] = text_format.read(text_format.write(text_format.Document(None, [note]))).children
    return [(run.text, run.marks) for run in back.runs]


class RoundTripTests(SimpleTestCase):
    def assert_round_trips(self, source, name):
        written = text_format.write(text_format.read(source))
        reread = text_format.read(written)
        self.assertEqual(_tree(reread), _tree(text_format.read(source)), name)
        self.assertEqual(text_format.write(reread), written, name)
        self.assertEqual(_rendered(written), _rendered(source), name)

    def test_fixtures_and_repository_documents_read_back_as_written(self):
        files = sorted(REPO.glob("tests/fixtures/*.md")) + sorted(REPO.glob("docs/**/*.md"))
        self.assertTrue(files)
        for path in files:
            with self.subTest(path=str(path.relative_to(REPO))):
                self.assert_round_trips(path.read_text(encoding="utf8"), path.name)

    def test_escapes_marks_links_and_bodies_read_back_as_written(self):
        self.assert_round_trips(HOSTILE, "hostile")

    def test_marks_ending_inside_another_or_across_it_read_back_as_written(self):
        for source in (
            "- ***a** b*\n",
            "- ~~**a** b~~\n",
            "- **<u>a</u>**<u> b</u>\n",
            "- **b<u>c d</u>**<u> e</u>\n",
            "- *~~<u>a</u>~~*<u>f</u>\n",
        ):
            with self.subTest(source=source):
                self.assertEqual(text_format.write(text_format.read(source)), source)
        bold, italic, strike, underline = "bold", "italic", "strike", "underline"
        for runs in (
            [("d", bold, strike), ("a", bold, italic, strike), ("f g", italic, strike)],
            [("h d", italic, strike, underline), ("e", strike)],
            [("d", italic, strike), ("b c", bold, strike), (" h", bold)],
            [
                ("h", bold, italic, underline),
                (" ", bold, underline),
                ("h", bold, strike, underline),
                (" ", strike, underline),
                ("h", italic, strike, underline),
            ],
            [("b c", bold, italic), ("   ", italic), ("e", bold, italic, strike, underline)],
        ):
            with self.subTest(runs=runs):
                written = _reread_runs(runs)
                self.assertEqual(written, [(text, tuple(sorted(marks))) for text, *marks in runs])

    def test_marks_crossing_at_a_space_keep_their_letters(self):
        # Strike over "b c" crosses bold over "c d", which Markdown can't nest: the space after
        # "c" loses bold rather than a delimiter reading as literal text.
        written = _reread_runs([("a ",), ("b ", "strike"), ("c", "bold", "strike"), (" d", "bold")])
        self.assertEqual(
            written,
            [
                ("a ", ()),
                ("b ", ("strike",)),
                ("c", ("bold", "strike")),
                (" ", ()),
                ("d", ("bold",)),
            ],
        )

    def test_ignored_and_invalid_id_lines_are_dropped(self):
        written = text_format.write(
            text_format.read(
                "- twice\n    - id:: first\n    - id:: second\n- bad\n    - id:: two words\n"
            )
        )
        self.assertEqual(written, "- twice\n    - id:: first\n- bad\n")

    def test_an_id_ending_in_a_character_outside_the_format_whitespace_is_invalid(self):
        self.assertIsNone(text_format.read("- a\n    - id:: k3x9\u0085\n").children[0].id)

    def test_canonical_spelling(self):
        cases = {
            "* a\n* b\n": "- a\n- b\n",
            "1. a\n1. b\n": "1. a\n2. b\n",
            "- a\n  continued\n": "- a continued\n",
            "- __bold__ and _it_\n": "- **bold** and *it*\n",
            "- ** bold **\n": "- \\*\\* bold \\*\\*\n",
            "- **bold **after\n": "- \\*\\*bold \\*\\*after\n",
            "# Title #\n": "# Title\n",
        }
        for source, expected in cases.items():
            with self.subTest(source=source):
                self.assertEqual(text_format.write(text_format.read(source)), expected)


class ReadingTests(SimpleTestCase):
    def test_any_text_reads(self):
        for source in (
            "",
            "no final newline",
            "- a\r\n- b\r\n",
            "-\ta\n\t- b\n",
            "".join("    " * depth + f"- level {depth}\n" for depth in range(60)),
            "- - nested on one line\n",
            "<div>\n\nhtml\n</div>\n",
            "```\n- not a list\n```\n",
        ):
            with self.subTest(source=source[:30]):
                text_format.write(text_format.read(source))

    def test_content_nested_past_the_parsers_limit_is_kept_as_a_body(self):
        source = "".join("    " * depth + f"- level {depth}\n" for depth in range(260))
        notes, depth = text_format.read(source).children, 0
        while notes and notes[-1].kind == "outline":
            depth += 1
            notes = notes[-1].children
        self.assertGreater(depth, 100)
        self.assertIn("level 259", "\n".join(notes[-1].source))

    def test_deep_nesting_keeps_every_note(self):
        source = "".join("    " * depth + f"- level {depth}\n" for depth in range(60))
        notes = text_format.read(source).children
        depth = 0
        while notes:
            depth += 1
            notes = notes[0].children
        self.assertEqual(depth, 60)

    def test_notes_carry_their_lines_as_written(self):
        document = text_format.read(
            "- id:: doc\n\n# Trip\n\nIntro\n\n* [x] pack:: bags\n    > body\n    - id:: k3x9\n"
        )
        [heading] = document.children
        body, pack = heading.children
        self.assertEqual((document.id, heading.text, body.text), ("doc", "# Trip", "Intro"))
        self.assertEqual(
            (pack.text, pack.checkbox, pack.name, pack.id),
            ("* [x] pack:: bags", "checked", "pack", "k3x9"),
        )
        self.assertEqual([child.text for child in pack.children], ["body"])

    def test_a_notes_first_id_line_decides_its_id(self):
        cases = {
            "- a\n    - id:: two words\n    - id:: good\n": None,
            "- a\n    - [ ] id:: boxed\n": "boxed",
            "- a\n    - id:: a\\_b\n": None,
            "- a\n    - id:: &#120;\n": "x",
            "- a\n    - id:: a/b\n": None,
        }
        for source, expected in cases.items():
            with self.subTest(source=source):
                [note] = text_format.read(source).children
                self.assertEqual((note.id, note.children), (expected, []))

    def test_a_date_reads_as_its_date_with_the_canonical_label(self):
        written = text_format.write(text_format.read("- due [Jan 1](date:2026-07-09)\n"))
        self.assertEqual(written, "- due [9 Jul 2026](date:2026-07-09)\n")
        invalid = "- [x](date:2026-13-40)\n"
        self.assertEqual(text_format.write(text_format.read(invalid)), invalid)

    def test_front_matter_is_the_documents_first_body(self):
        source = "---\ntitle: Trip\n---\n\n# Trip\n"
        document = text_format.read(source)
        self.assertEqual(document.children[0].source, ["---", "title: Trip", "---"])
        self.assertEqual(text_format.write(document), source)

    def test_text_that_markdown_it_would_respell_is_kept(self):
        cases = {
            "- line one\\\n  line two\n": "- line one\\\n    line two\n",
            "- [x](file:///tmp/a) and [y](javascript:void)\n": None,
            "- [x](café.md)\n": None,
            "# foo \\#\n": None,
            "[a]: http://x\n\n- note\n": None,
            "0. zero\n1. one\n": None,
            "1. a\n\n3) b\n": "1. a\n3) b\n",
            "- ` a`\n": None,
            "- `  a  `\n": None,
        }
        for source, expected in cases.items():
            with self.subTest(source=source):
                written = text_format.write(text_format.read(source))
                self.assertEqual(written, expected or source)
                self.assertEqual(text_format.write(text_format.read(written)), written)

    def test_a_numbered_list_after_numbered_notes_starts_again(self):
        source = "1. a\n2. b\n\n1) c\n"
        notes = text_format.read(source).children
        self.assertEqual(
            [note.marker for note in notes], [("number", None), ("number", None), ("number", 1)]
        )
        self.assertEqual(text_format.write(text_format.read(source)), "1. a\n2. b\n1) c\n")

    def test_a_note_named_after_a_property_keeps_its_text_and_children(self):
        note = text_format.Note(
            "outline",
            marker=("bullet",),
            name="id",
            runs=[text_format.Run("text", "x")],
            children=[
                text_format.Note("outline", marker=("bullet",), runs=[text_format.Run("text", "c")])
            ],
        )
        written = text_format.write(text_format.Document(children=[note]))
        self.assertEqual(written, "- id\\:: x\n    - c\n")
        document = text_format.read(written)
        self.assertEqual(document.id, None)
        [read] = document.children
        self.assertEqual(
            (
                read.name,
                [run.text for run in read.runs],
                [child.runs[0].text for child in read.children],
            ),
            (None, ["id:: x"], ["c"]),
        )

    def test_a_body_line_keeps_its_trailing_whitespace(self):
        source = "- a\n    > broken  \n    > line\n"
        self.assertEqual(text_format.write(text_format.read(source)), source)

    def test_a_body_line_after_a_hard_break_reads_as_text(self):
        for line in ("=", "- x", "# x", ":--|--", "|---|"):
            with self.subTest(line=line):
                body = [{"kind": "text", "text": "a|b", "marks": []}, {"kind": "break"}]
                body.append({"kind": "text", "text": line, "marks": []})
                tree = {
                    "id": None,
                    "children": [{"kind": "body", "blocks": [body], "cacheId": None}],
                }
                written = text_format.write(text_format.from_json(tree))
                self.assertEqual(text_format.to_json(text_format.read(written)), tree)

    def test_the_markdown_between_a_bodys_paragraphs_is_one_block_as_written(self):
        source = "- a\n    > ```\n    > x\n    >\n    >\n    > y\n    > ```\n    >\n    > | t |\n    > |---|\n    >\n    > p\n"
        [body] = text_format.to_json(text_format.read(source))["children"][0]["children"]
        self.assertEqual(
            body["blocks"],
            [
                [{"kind": "verbatim", "text": "```\nx\n\n\ny\n```\n\n| t |\n|---|"}],
                [{"kind": "text", "text": "p", "marks": []}],
            ],
        )
        tree = text_format.to_json(text_format.read(source))
        self.assertEqual(text_format.write(text_format.from_json(tree)), source)

    def test_a_body_paragraph_keeps_its_marks_and_breaks_through_writing(self):
        bold = {"kind": "text", "text": "a", "marks": ["bold"]}
        plain = {"kind": "text", "text": "x", "marks": []}
        for block in ([bold, {"kind": "break"}, plain], [bold, {"kind": "break"}, bold]):
            with self.subTest(block=block):
                tree = {
                    "id": None,
                    "children": [{"kind": "body", "blocks": [block], "cacheId": None}],
                }
                written = text_format.write(text_format.from_json(tree))
                self.assertEqual(text_format.to_json(text_format.read(written)), tree)

    def test_hard_breaks_in_a_row_read_as_one(self):
        [body] = text_format.to_json(text_format.read("a\\\n\\\nb\n"))["children"]
        self.assertEqual(
            body["blocks"],
            [
                [
                    {"kind": "text", "text": "a", "marks": []},
                    {"kind": "break"},
                    {"kind": "text", "text": "b", "marks": []},
                ]
            ],
        )

    def test_a_numbered_list_keeps_a_first_number_other_than_one(self):
        source = "- parent\n\n    3. three\n    4. four\n"
        [note] = text_format.read(source).children
        self.assertEqual(
            [child.marker for child in note.children], [("number", 3), ("number", None)]
        )
        self.assertEqual(text_format.write(text_format.read(source)), source)

    def test_a_block_on_a_list_items_marker_line_is_its_child(self):
        cases = {
            "- # heading\n": ("body", ["# heading"]),
            "- > quote\n": ("body", ["quote"]),
            "- - nested\n": ("outline", ["- nested"]),
            "-\n  below\n": ("body", ["below"]),
        }
        for source, (kind, lines) in cases.items():
            with self.subTest(source=source):
                [note] = text_format.read(source).children
                [child] = note.children
                self.assertEqual((note.source, child.kind, child.source), (["-"], kind, lines))

    def test_a_setext_heading_carries_its_underline(self):
        [heading] = text_format.read("Title\n=====\n").children
        self.assertEqual(heading.source, ["Title", "====="])

    def test_a_note_after_a_first_property_line_keeps_its_number(self):
        [note] = text_format.read("3. id:: x\n4. four\n").children
        self.assertEqual(note.marker, ("number", 4))

    def test_everything_between_headings_and_list_items_is_one_body(self):
        cases = {
            "- a\n\n  paragraph\n\n  > quote\n": [["paragraph", "", "quote"]],
            "- a\n    > one\n    >\n    > two\n": [["one", "", "two"]],
            "- a\n    >\n    > one\n    >\n": [["one"]],
            "- a\n    > one\n    two\n": [["one", "two"]],
            "intro\n\nmore\n\n> kept quote\n": [["intro", "", "more", "", "> kept quote"]],
            "# T\n\n> - x\n> - y\n": [["> - x", "> - y"]],
            "# T\n\nbefore\n\n- id:: x\n\nafter\n": [["before", "", "after"]],
            "before\n\n- id:: two words\n\nafter\n": [["before", "", "after"]],
            "a\n\n\n\nb\n": [["a", "", "b"]],
        }
        for source, bodies in cases.items():
            with self.subTest(source=source):
                notes = text_format.read(source).children
                owner = notes[0] if notes[0].kind == "outline" else None
                children = owner.children if owner else notes
                self.assertEqual([child.source for child in children], bodies)
                written = text_format.write(text_format.read(source))
                self.assertEqual(_tree(text_format.read(written)), _tree(text_format.read(source)))

    def test_an_id_line_holding_more_than_its_property_is_a_note(self):
        for source, kept in {
            "before\n\n- id:: x\n\n  more\n\nafter\n": "more",
            "before\n\n- id:: x\nafter\n": "id::xafter",
            "- id:: x\n  - child\n": "child",
        }.items():
            with self.subTest(source=source):
                document = text_format.read(source)
                self.assertIsNone(document.id)
                self.assertIn(kept, _rendered(text_format.write(document)))
                self.assertEqual(_rendered(text_format.write(document)), _rendered(source))

    def test_an_indented_top_level_body_stays_where_it_is(self):
        source = "  - b\n  > q\n"
        written = text_format.write(text_format.read(source))
        self.assertEqual(written, "- b\n\n> q\n")
        self.assertEqual(text_format.write(text_format.read(written)), written)

    def test_an_id_is_written_before_a_body_that_ends_in_an_open_fence(self):
        document = text_format.read("  - id:: y\n```\n")
        written = text_format.write(document)
        self.assertEqual(written, "- id:: y\n\n```\n")
        self.assertEqual(text_format.read(written).id, "y")

    def test_front_matter_stays_before_the_id(self):
        source = "---\ntitle: Trip\n---\n\n- id:: doc\n\nIntro\n"
        self.assertEqual(text_format.write(text_format.read(source)), source)


class OutlineTreeTests(SimpleTestCase):
    """The tree Node converts to and from Yjs, checked against the fixture its tests also use."""

    fixture = REPO / "tests/fixtures/outline-tree/document"
    source = fixture.with_suffix(".md").read_text(encoding="utf8")
    tree = json.loads(fixture.with_suffix(".json").read_text(encoding="utf8"))

    def test_a_document_reads_as_the_shared_tree(self):
        self.assertEqual(text_format.to_json(text_format.read(self.source)), self.tree)

    def test_runs_node_didnt_normalize_are_written_as_the_format_reads_them(self):
        def text(value, *marks):
            return {"kind": "text", "text": value, "marks": list(marks)}

        brk = {"kind": "break"}
        tree = text_format.to_json(text_format.read("- x\n- y\n"))
        first, second = tree["children"]
        first["runs"] = [text(" a ", "bold"), text("b ")]
        blocks = [
            [text("c"), brk],
            [brk],
            [text("d"), brk, text(" - e")],
            [text("f"), brk, text(" "), brk, text("g")],
            [text("h"), brk, text("\u00a0i")],
        ]
        second["children"] = [{"kind": "body", "blocks": blocks, "cacheId": None}]

        written = text_format.write(text_format.from_json(tree))

        self.assertEqual(
            written,
            "- **a** b\n- y\n    > c\n    >\n    > d\\\n    > \\- e\n    >\n    > f\\\n    > g\n"
            "    >\n    > h\\\n    > \u00a0i\n",
        )
        first["runs"] = [text("a", "bold"), text(" b")]
        second["children"][0]["blocks"] = [
            [text("c")],
            [text("d"), brk, text("- e")],
            [text("f"), brk, text("g")],
            [text("h"), brk, text("\u00a0i")],
        ]
        self.assertEqual(text_format.to_json(text_format.read(written)), tree)

    def test_the_test_document_reads_as_its_shared_tree(self):
        fixture = REPO / "tests/fixtures/outline-tree/test-document"
        self.assertEqual(
            text_format.to_json(text_format.read(fixture.with_suffix(".md").read_text("utf8"))),
            json.loads(fixture.with_suffix(".json").read_text("utf8")),
        )

    def test_the_shared_tree_writes_as_its_document(self):
        self.assertEqual(text_format.write(text_format.from_json(self.tree)), self.source)

    def test_runs_normalize_as_the_shared_cases_say(self):
        cases = json.loads((REPO / "tests/fixtures/outline-tree/runs.json").read_text("utf8"))
        for case in cases:
            with self.subTest(runs=case["runs"]):
                runs = [text_format._run_from_json(run) for run in case["runs"]]
                normalized = text_format._as_read(runs)
                self.assertEqual(
                    [text_format._run_json(run) for run in normalized], case["normalized"]
                )

    def test_a_body_keeps_whitespace_outside_the_set_and_other_spaces_after_a_hard_break(self):
        # The editor reads the same body (src/headless/outline-tree/outline-tree.spec.ts).
        tree = text_format.to_json(
            text_format.read("- n\n    > a\\\n    > \u3000b\\\n    > \ufeff\\\n    > c\n")
        )

        [body] = tree["children"][0]["children"]
        text = [
            {"kind": "text", "text": each, "marks": []} for each in ("a", "\u3000b", "\ufeff", "c")
        ]
        brk = {"kind": "break"}
        self.assertEqual(body["blocks"], [[text[0], brk, text[1], brk, text[2], brk, text[3]]])

    def test_a_quoted_body_keeps_other_spaces_after_its_marker_and_on_a_lazy_line(self):
        tree = text_format.to_json(
            text_format.read("- n\n    > a\\\n    >\u3000b\\\n    \u3000c\n")
        )

        [body] = tree["children"][0]["children"]
        lines = [
            {"kind": "text", "text": each, "marks": []} for each in ("a", "\u3000b", "\u3000c")
        ]
        brk = {"kind": "break"}
        self.assertEqual(body["blocks"], [[lines[0], brk, lines[1], brk, lines[2]]])

    def test_a_verbatim_note_keeps_its_lines_and_their_hard_breaks(self):
        # The editor reads the same notes (src/headless/outline-tree/outline-tree.spec.ts).
        for text, runs in [
            ("- a\\\n  \u3000b\n", [{"kind": "verbatim", "text": "a\\\n\u3000b"}]),
            ("- a  \n  b\n", [{"kind": "verbatim", "text": "a  \nb"}]),
            ("- <http://x>\\\n  b\n", [{"kind": "verbatim", "text": "<http://x>\\\nb"}]),
            ("- ![x](y)  \n  b\n", [{"kind": "verbatim", "text": "![x](y)  \nb"}]),
        ]:
            with self.subTest(text=text):
                tree = text_format.to_json(text_format.read(text))
                self.assertEqual(tree["children"][0]["runs"], runs)
                tree["children"][0]["cacheId"] = None
                written = text_format.write(text_format.from_json(tree))
                self.assertEqual(text_format.to_json(text_format.read(written)), tree)

    def test_a_verbatim_note_joins_lines_without_a_hard_break_past_spaces_and_tabs_only(self):
        # The editor reads the same note (src/headless/outline-tree/outline-tree.spec.ts).
        source = "- <http://x>\\\\\n  \u3000b \n  \tc\n"
        [note] = text_format.to_json(text_format.read(source))["children"]
        self.assertEqual(note["runs"], [{"kind": "verbatim", "text": "<http://x>\\\\ \u3000b  c"}])

    def test_text_across_lines_is_not_written_as_a_hard_break(self):
        tree = text_format.to_json(text_format.read("- x\n"))
        tree["children"][0]["runs"] = [{"kind": "text", "text": "a  \nb", "marks": []}]

        written = text_format.write(text_format.from_json(tree))

        [note] = text_format.to_json(text_format.read(written))["children"]
        self.assertEqual(note["runs"], [{"kind": "text", "text": "a b", "marks": []}])

    def test_a_name_may_hold_a_line_separator(self):
        [note] = text_format.to_json(text_format.read("- a\u2028b:: c\n"))["children"]
        self.assertEqual(
            (note["name"], note["runs"]), ("a\u2028b", [{"kind": "text", "text": "c", "marks": []}])
        )

    def test_whitespace_is_what_the_parser_trims(self):
        # Normalized runs read back from their text only while the parser trims the same set.
        self.assertEqual(set(text_format.WHITESPACE), set(MD_TRIM_CHARS))

    def test_normalized_runs_read_back_from_the_text_written_for_them(self):
        # The parser applies its own whitespace at mark and text edges; normalized runs must agree.
        cases = json.loads((REPO / "tests/fixtures/outline-tree/runs.json").read_text("utf8"))
        for case in cases:
            with self.subTest(runs=case["normalized"]):
                tree = text_format.to_json(text_format.read("- x\n"))
                tree["children"][0]["runs"] = case["normalized"]
                text = text_format.write(text_format.from_json(tree))
                [note] = text_format.to_json(text_format.read(text))["children"]
                self.assertEqual(note["runs"], case["normalized"])

    def test_cache_ids_survive_the_json(self):
        document = text_format.Document(
            children=[
                text_format.Note("body", ["text"], cache_id="b1"),
                text_format.Note("outline", runs=[text_format.Run("text", "a")], cache_id="n1"),
            ]
        )
        tree = text_format.to_json(document)
        self.assertEqual([note["cacheId"] for note in tree["children"]], ["b1", "n1"])
        self.assertEqual(text_format.to_json(text_format.from_json(tree)), tree)


class WriteTests(SimpleTestCase):
    """Writing a tree as an edit of a document's file (docs/architecture.md, under Outline tree)."""

    def test_the_write_cases(self):
        cases = yaml.safe_load((REPO / "tests/fixtures/outline-tree/write.yaml").read_text("utf8"))
        for case in cases:
            with self.subTest(case["name"]):
                tree = text_format.read(case["tree"])
                self.assertEqual(text_format.write(tree, case["file"]), case["written"])

    def test_changing_one_note_changes_only_its_own_lines(self):
        for name in ("test-document", "document"):
            source = (REPO / f"tests/fixtures/outline-tree/{name}.md").read_text("utf8")
            lines = text_format.lines_of(source)
            notes = list(_notes(text_format.read(source)))
            for index, note in enumerate(notes):
                if note.span is None:
                    continue
                with self.subTest(document=name, note=note.source[0]):
                    document = text_format.read(source)
                    changed = list(_notes(document))[index]
                    if changed.kind == "body":
                        changed.source = [*changed.source, "changed"]
                    else:
                        changed.runs = [*changed.runs, text_format.Run("text", " changed")]
                    written = text_format.lines_of(text_format.write(document, source))
                    # Blank lines before it may go, and its children may be re-indented.
                    before = note.span[0]
                    while before > 0 and not lines[before - 1].strip():
                        before -= 1
                    later = notes[index + 1 + len(list(_notes(note))) :]
                    after = next((n.span[0] for n in later if n.span), len(lines))
                    self.assertEqual(written[:before], lines[:before])
                    self.assertEqual(written[len(written) - (len(lines) - after) :], lines[after:])

    def test_a_tree_note_keeps_its_lines_while_its_runs_read_as_the_files(self):
        source = "* **bold** a\n* b\n"
        document = text_format.read(source)
        bold = ("bold",)
        Run = text_format.Run
        document.children[0].runs = [
            Run("text", "bo", bold),
            Run("text", "ld", bold),
            Run("text", " a "),
        ]
        document.children[1].runs = [Run("text", "b2")]

        self.assertEqual(text_format.write(document, source), "* **bold** a\n- b2\n")

    def test_a_tree_whose_kept_lines_wouldnt_read_as_it_takes_canonical_spelling(self):
        source = "* a [link][ref]\n* b\n\n[ref]: https://example.com\n"
        document = text_format.read(source)
        document.children.pop()

        self.assertEqual(text_format.write(document, source), text_format.write(document))

    def test_an_edit_reads_as_the_canonical_text_even_where_writing_that_again_wouldnt(self):
        document = text_format.read("\t- e\n- id:: k1\n")
        canonical = text_format.write(document)

        written = text_format.write(document, "- x\n")

        self.assertEqual(
            text_format.to_json(text_format.read(written)),
            text_format.to_json(text_format.read(canonical)),
        )


def _notes(parent):
    for note in parent.children:
        yield note
        yield from _notes(note)
