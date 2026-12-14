import io

from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.migrations.recorder import MigrationRecorder
from django.test import TestCase


class NotebooksTransitionTests(TestCase):
    def records(self):
        return set(MigrationRecorder.Migration.objects.values_list("app", "name"))

    def test_a_database_at_the_notebooks_schema_is_left_alone(self):
        before = self.records()

        call_command("migrate", verbosity=0)

        self.assertEqual(self.records(), before)

    def test_a_database_at_any_other_workspaces_state_is_refused(self):
        MigrationRecorder.Migration.objects.create(app="workspaces", name="0012_member_role")
        before = self.records()

        with self.assertRaisesMessage(CommandError, "neither the workspaces schema"):
            call_command("migrate", verbosity=0)

        self.assertEqual(self.records(), before)

    def test_previewing_migrations_leaves_a_workspaces_database_alone(self):
        MigrationRecorder.Migration.objects.create(app="workspaces", name="0012_member_role")
        before = self.records()

        call_command("migrate", plan=True, stdout=io.StringIO())
        call_command("migrate", check_unapplied=True, verbosity=0)

        self.assertEqual(self.records(), before)
