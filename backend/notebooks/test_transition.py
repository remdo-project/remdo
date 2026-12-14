from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.migrations.recorder import MigrationRecorder
from django.test import TestCase


class NotebooksTransitionTests(TestCase):
    def records(self):
        return set(MigrationRecorder.Migration.objects.values_list("app", "name"))

    def test_a_database_at_the_notebooks_schema_is_left_alone(self):
        before = self.records()

        call_command("transition_notebooks")

        self.assertEqual(self.records(), before)

    def test_a_database_at_any_other_workspaces_state_is_refused(self):
        MigrationRecorder.Migration.objects.create(app="workspaces", name="0012_member_role")
        before = self.records()

        with self.assertRaisesMessage(CommandError, "neither the workspaces schema"):
            call_command("transition_notebooks")

        self.assertEqual(self.records(), before)
