import re
from pathlib import Path

import yaml
from accounts.models import User
from django.test import TestCase
from notes import service as notes

from . import store
from .models import Workspace

CASES = Path(__file__).resolve().parents[2] / "tests/fixtures/note-read/cases.yaml"


class ReadCaseTests(TestCase):
    """The shared Read cases, read through the notes API from the notebook's file."""

    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user("owner@example.test")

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
                workspace = Workspace.objects.create(name="Cases", owner=self.owner)
                store.commit(
                    workspace, self.owner, "", {"README.md": (None, case["source"].encode())}
                )
                ref = f"{workspace.pk}/README.md"
                if case["target"] != "README.md":
                    document = notes.read(self.owner, ref, depth=100)
                    pending = list(document["children"])
                    while pending:
                        note = pending.pop()
                        if note["text"] == case["target"]:
                            ref = note["ref"]
                        pending.extend(note.get("children", []))
                read = notes.read(
                    self.owner, ref, depth=case["depth"], runs=case.get("runs", False)
                )
                ids = set(re.findall(r"id:: (\w+)", case["source"]))
                self.assertEqual(self.shown(read, workspace, ids), case["read"])
