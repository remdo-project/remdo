from pathlib import Path

import yaml
from accounts.models import User
from django.test import TestCase
from notes import service as notes

from . import store
from .models import Notebook

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/note-operations"
NEW = "<new>"


class SeededCases:
    """Shared cases run on a notebook seeded with each case's document."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")

    def refs(self, notebook):
        """Each note's reference by its text, from a read, with the document as README.md."""
        document = notes.read(self.owner, f"{notebook.pk}/README.md", depth=100)
        refs = {"README.md": [document["ref"]]}
        pending = list(document["children"])
        while pending:
            note = pending.pop()
            refs.setdefault(note["text"], []).append(note["ref"])
            pending.extend(note["children"])
        return refs, document["version"]

    def seeded(self, text):
        """A notebook whose document holds `text`, its notes' references by text, and its version."""
        notebook = Notebook.objects.create(name="Cases", owner=self.owner)
        store.commit(notebook, self.owner, "", {"README.md": (None, text.encode())})
        return notebook, *self.refs(notebook)


class OperationCaseTests(SeededCases, TestCase):
    """The shared operation cases, run on the notebook source's note operations."""

    def run_case(self, case):
        notebook, refs, version = self.seeded(case["before"])
        operations = []
        for operation in case["operations"]:
            named = {}
            for field in ("target", "parent", "sibling", "through"):
                if field in operation:
                    [named[field]] = refs[operation[field]]
            operations.append({**operation, **named})
        expected = {f"{notebook.pk}/README.md": version}

        if "refused" in case:
            with self.assertRaises(notes.Refusal) as refusal:
                notes.call(self.owner, operations, expected)
            self.assertEqual(refusal.exception.code, case["refused"])
            if "message" in case:
                self.assertEqual(str(refusal.exception), case["message"])
            self.assertEqual(store.read(notebook, "README.md").content.decode(), case["before"])
            return
        result = notes.call(self.owner, operations, expected)
        after = case["after"]
        if NEW in after:
            [new_id] = {r["id"] for r in result["results"] if "id" in r}
            after = after.replace(NEW, new_id)
        self.assertEqual(store.read(notebook, "README.md").content.decode(), after)
        for got, wanted in zip(result["results"], case.get("results", []), strict=False):
            self.assertEqual({key: got[key] for key in wanted}, wanted)

    def test_cases(self):
        for path in sorted(CASES.glob("*.yaml")):
            for case in yaml.safe_load(path.read_text()):
                with self.subTest(f"{path.stem}: {case['name']}"):
                    self.run_case(case)

    def test_a_later_operation_resolves_ids_in_the_text_an_earlier_one_wrote(self):
        notebook, refs, version = self.seeded("- a\n    - id:: k3x9\n- b\n    - id:: k3x9\n")

        notes.call(
            self.owner,
            [
                {"op": "ensureId", "target": refs["b"][0]},
                {"op": "setText", "target": f"{notebook.pk}_k3x9", "text": "a, edited"},
            ],
            {f"{notebook.pk}/README.md": version},
        )

        text = store.read(notebook, "README.md").content.decode()
        self.assertTrue(text.startswith("- a, edited\n    - id:: k3x9\n- b\n"))

    def test_a_moved_body_that_joins_the_body_before_it_is_given_as_that_body(self):
        notebook, refs, version = self.seeded("- n\n    > a\n- m\n    > b\n")

        result = notes.call(
            self.owner,
            [{"op": "move", "target": refs["b"][0], "parent": refs["n"][0]}],
            {f"{notebook.pk}/README.md": version},
        )

        self.assertEqual(result["results"], [{"ref": refs["a"][0]}])
