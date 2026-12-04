from pathlib import Path

import yaml
from accounts.models import User
from django.test import SimpleTestCase, TestCase

from . import models, outline_tree, text_format

REPO = Path(__file__).resolve().parents[2]


def tree_of(text):
    return text_format.to_json(text_format.read(text))


def notes_of(tree):
    return list(outline_tree.in_order(tree["children"]))


class MatchTests(SimpleTestCase):
    """Matching a read tree's notes to a base tree's, as Apply matches them."""

    def test_the_shared_cases(self):
        # The same cases run on Apply (src/headless/outline-tree/outline-tree.spec.ts).
        cases = yaml.safe_load((REPO / "tests/fixtures/outline-tree/match.yaml").read_text("utf8"))
        for case in cases:
            with self.subTest(case["name"]):
                base = tree_of(case["base"])
                for index, note in enumerate(notes_of(base)):
                    note["cacheId"] = note.get("id") or f"n{index}"
                ids = [note["cacheId"] for note in notes_of(base)]

                read = tree_of(case["read"])
                read["id"] = case.get("documentId")
                matched = outline_tree.match(read, base)

                taken = [note["cacheId"] for note in notes_of(matched)]
                self.assertEqual(
                    [ids.index(cache_id) if cache_id in ids else None for cache_id in taken],
                    case["takes"],
                )
                self.assertEqual(len(set(taken)), len(taken))

    def test_a_cache_id_two_base_notes_hold_stays_with_the_first(self):
        base = tree_of("- a\n- b\n")
        for note in base["children"]:
            note["cacheId"] = "same"

        matched = outline_tree.match(tree_of("- a\n- b\n"), base)

        first, second = (note["cacheId"] for note in matched["children"])
        self.assertEqual(first, "same")
        self.assertNotIn(second, (None, "same"))

    def test_a_note_never_takes_the_documents_id_as_its_cache_id(self):
        tree = tree_of("- id:: k1\n\n- a\n")
        tree["children"][0]["cacheId"] = "k1"

        [note] = outline_tree.match(tree)["children"]

        self.assertNotIn(note["cacheId"], (None, "k1"))

    def test_a_tree_without_a_base_gets_new_cache_ids(self):
        matched = outline_tree.match(tree_of("- a\n    > body\n"))

        self.assertTrue(all(note["cacheId"] for note in notes_of(matched)))


def with_cache_ids(text):
    tree = tree_of(text)
    for index, note in enumerate(notes_of(tree)):
        note["cacheId"] = note.get("id") or f"n{index}"
    return tree


def cache_ids(tree):
    return [note["cacheId"] for note in notes_of(tree)]


class TrackTests(SimpleTestCase):
    def test_the_shared_cases(self):
        # The same cases run on trackCacheIds (src/headless/outline-tree/track.spec.ts).
        cases = yaml.safe_load((REPO / "tests/fixtures/outline-tree/track.yaml").read_text("utf8"))
        for case in cases:
            with self.subTest(case["name"]):
                base = with_cache_ids(case["base"])
                ids = cache_ids(base)

                taken = cache_ids(outline_tree.track(base, tree_of(case["read"])))

                self.assertEqual(
                    [None if each is None else ids.index(each) for each in taken], case["takes"]
                )

    def test_unchanged_notes_keep_their_cache_ids_between_edits_too_far_apart_to_compare(self):
        count = 2100
        # Every tenth note is empty, so unchanged notes share content too.
        texts = ["" if index % 10 == 5 else f"n{index}" for index in range(count)]
        base = with_cache_ids("".join(f"- {text}\n" for text in texts))
        edited = ["first, edited", *texts[1:-1], "last, edited"]

        tracked = outline_tree.track(base, tree_of("".join(f"- {text}\n" for text in edited)))

        self.assertEqual(cache_ids(tracked)[1:-1], [f"n{index}" for index in range(1, count - 1)])


class CurrentTreeTests(SimpleTestCase):
    def test_a_row_tree_that_reads_as_the_file_is_the_current_tree(self):
        tree = outline_tree.match(tree_of("- a\n"))

        self.assertIs(outline_tree.current(tree, tree_of("- a\n")), tree)

    def test_a_file_edited_since_the_row_tree_keeps_the_cache_ids_of_the_notes_it_continues(self):
        tree = outline_tree.match(tree_of("- a\n- b\n    - child\n- c\n"))

        current = outline_tree.current(tree, tree_of("- a\n- b, edited\n- c\n    - child\n"))

        a, b, child, c = cache_ids(tree)
        self.assertEqual(
            outline_tree.stripped(current), tree_of("- a\n- b, edited\n- c\n    - child\n")
        )
        self.assertEqual(cache_ids(current), [a, b, c, child])


class KeptTreeTests(TestCase):
    def test_a_workspace_deleted_meanwhile_keeps_no_tree(self):
        workspace = models.Workspace.objects.create(
            name="Gone", owner=User.objects.create_user("owner@example.test")
        )
        models.Workspace.objects.filter(pk=workspace.pk).delete()

        with self.assertRaises(models.Workspace.DoesNotExist):
            outline_tree.kept(workspace, tree_of("- a\n"), None)

        self.assertFalse(models.DocumentState.objects.exists())
