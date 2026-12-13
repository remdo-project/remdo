import re
from pathlib import Path

import yaml
from django.test import TestCase
from notes import service as notes

from .test_operation_cases import SeededCases

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/note-read/cases.yaml"


class ReadCaseTests(SeededCases, TestCase):
    """The shared Read cases, read through the notes API from the notebook's file."""

    def shown(self, node, workspace, ids):
        """`node` as the cases show it: references by README.md, a written ID or cache, and no
        versions."""
        shown = {key: value for key, value in node.items() if key != "version"}
        ref = node["ref"].removeprefix(f"{workspace.pk}")
        shown["ref"] = (
            "README.md" if ref == "/README.md" else ref[1:] if ref[1:] in ids else "cache"
        )
        if "children" in node:
            shown["children"] = [self.shown(child, workspace, ids) for child in node["children"]]
        return shown

    def test_cases(self):
        for case in yaml.safe_load(CASES.read_text()):
            with self.subTest(case["name"]):
                workspace, refs, _ = self.seeded(case["source"])
                [ref] = refs[case["target"]]
                read = notes.read(
                    self.owner, ref, depth=case["depth"], runs=case.get("runs", False)
                )
                ids = set(re.findall(r"id:: (\w+)", case["source"]))
                self.assertEqual(self.shown(read, workspace, ids), case["read"])
