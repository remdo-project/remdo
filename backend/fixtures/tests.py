import io
import json
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from accounts.models import User
from allauth.account.models import EmailAddress
from django.core.management import call_command
from django.db import IntegrityError
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember


class DevelopmentUsersTests(TestCase):
    def test_startup_creates_roles_and_preserves_existing_accounts_and_documents(self):
        call_command("setup_development_users")
        admin = User.objects.get(email="admin@example.test")
        user = User.objects.get(email="user@example.test")
        self.assertTrue(admin.is_staff and admin.is_superuser)
        self.assertFalse(user.is_staff or user.is_superuser)
        self.assertTrue(admin.check_password("admin-password-1234"))
        self.assertTrue(user.check_password("user-password-1234"))
        self.assertTrue(EmailAddress.objects.filter(user=admin, verified=True).exists())
        workspace = Workspace.objects.create(owner=admin, name="Keep")
        admin.set_password("changed-password")
        admin.is_staff = admin.is_superuser = False
        admin.save()

        call_command("setup_development_users")

        admin.refresh_from_db()
        self.assertTrue(admin.check_password("changed-password"))
        self.assertFalse(admin.is_staff or admin.is_superuser)
        self.assertTrue(Workspace.objects.filter(pk=workspace.pk, owner=admin).exists())
        self.assertEqual(User.objects.count(), 3)


class DevelopmentResetTests(TransactionTestCase):
    def test_restores_fixtures_and_preserves_unrelated_work(self):
        call_command("setup_development_users")
        admin = User.objects.get(email="admin@example.test")
        admin.is_staff = admin.is_superuser = False
        admin.save()
        workspace = Workspace.objects.create(owner=admin, name="Replace")
        other = User.objects.create_user("other@example.test", "other-password")
        preserved = Workspace.objects.create(owner=other, name="Keep")

        self.client.force_login(admin)
        call_command("reset_development_data", stdout=io.StringIO())

        replacement = User.objects.get(email="admin@example.test")
        self.assertNotEqual(replacement.pk, admin.pk)
        self.assertTrue(replacement.is_staff and replacement.is_superuser)
        self.assertFalse(Workspace.objects.filter(pk=workspace.pk).exists())
        self.assertTrue(Workspace.objects.filter(pk=preserved.pk, owner=other).exists())

        self.assertEqual(self.client.get("/api/current-user").status_code, 403)
        fixtures = Path(__file__).resolve().parents[2] / "tests/fixtures"
        expected = {f"fixture: {p.stem}": p.read_bytes() for p in fixtures.glob("*.md")}
        expected.update(
            {f"fixture: {p.stem}": p.read_bytes() for p in (fixtures / "perf").glob("*.md")}
        )
        self.assertIn("fixture: journal-10k", expected)
        for name in ("Admin", "User", "Guest"):
            notebooks = Workspace.objects.filter(
                owner__first_name=name, name__startswith="fixture: "
            )
            self.assertEqual(
                {n.name: store.read(n, store.README).content for n in notebooks}, expected
            )
        self.assertCountEqual(
            WorkspaceMember.objects.values_list(
                "workspace__name", "workspace__owner__first_name", "user__first_name", "role"
            ),
            [
                ("shared: user can edit, guest can view", "Admin", "User", "edit"),
                ("shared: user can edit, guest can view", "Admin", "Guest", "view"),
                ("shared: user can view", "Admin", "User", "view"),
                ("shared: admin can view", "User", "Admin", "view"),
            ],
        )


class OfflineResetTests(SimpleTestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.database = Path(directory.name) / "django.sqlite3"
        self.env = {
            "DJANGO_SETTINGS_MODULE": "remdo.development",
            "DATA_DIR": directory.name,
            "APP_ORIGIN": "http://localhost:4000",
            "COLLAB_SERVER_PORT": "4004",
            "AUTH_SECRET": "offline-test-auth-secret",
            "COLLAB_INTERNAL_SECRET": "offline-test-collab-secret",
            "PATH": "",
        }

    def reset(self, *args, **env):
        manage = Path(__file__).resolve().parents[1] / "manage.py"
        return subprocess.run(
            [sys.executable, manage, "reset_development_data", *args],
            env=self.env | env,
            text=True,
            capture_output=True,
        )

    def test_initializes_a_fresh_database_and_recovers_an_unreadable_one(self):
        fresh = self.reset()
        self.assertEqual(fresh.returncode, 0, fresh.stderr)
        broken = b"incompatible development data" * 50
        self.database.write_bytes(broken)

        result = self.reset()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--force", result.stderr)
        self.assertEqual(self.database.read_bytes(), broken)

        rebuilt = self.reset("--force")
        self.assertEqual(rebuilt.returncode, 0, rebuilt.stderr)
        with closing(sqlite3.connect(self.database)) as db:
            (count,) = db.execute(
                "SELECT COUNT(*) FROM workspaces_workspace WHERE name = 'fixture: tree'"
            ).fetchone()
            self.assertEqual(count, 3)

    def test_suggests_a_full_reset_when_migrated_data_no_longer_fits_the_schema(self):
        self.assertEqual(self.reset().returncode, 0)
        with closing(sqlite3.connect(self.database, autocommit=True)) as db:
            db.execute("ALTER TABLE workspaces_workspace RENAME COLUMN name TO title")

        result = self.reset()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("--force", result.stderr)

    def test_full_reset_requires_a_local_database(self):
        result = self.reset("--force", DATABASE_URL="postgresql://localhost/unused")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("only rebuilds a local SQLite", result.stderr)
        self.assertFalse(self.database.exists())


class FixtureWorkspacesTests(TestCase):
    def test_failed_batch_does_not_leave_partial_workspaces(self):
        owner = User.objects.create_user("fixtures@example.test", "test-password")
        existing = Workspace.objects.create(owner=owner, id="existing", name="Keep")
        with self.assertRaises(IntegrityError):
            call_command(
                "create_fixture_workspaces",
                stdin=io.StringIO(
                    json.dumps(
                        [
                            {"email": owner.email, "id": "fresh", "name": "New", "readme": ""},
                            {
                                "email": owner.email,
                                "id": existing.id,
                                "name": "Collision",
                                "readme": "",
                            },
                        ]
                    )
                ),
            )
        self.assertFalse(Workspace.objects.filter(pk="fresh").exists())
        existing.refresh_from_db()
        self.assertEqual(existing.name, "Keep")

    def test_creates_workspaces_holding_their_readme_and_members(self):
        owner = User.objects.create_user("owner@example.test", "test-password")
        member = User.objects.create_user("member@example.test", "test-password")
        call_command(
            "create_fixture_workspaces",
            stdin=io.StringIO(
                json.dumps(
                    [
                        {"email": owner.email, "name": "fixture: flat", "readme": "- note1\n"},
                        {
                            "email": owner.email,
                            "name": "Shared",
                            "readme": "- shared\n",
                            "members": [{"email": member.email, "role": "view"}],
                        },
                    ]
                )
            ),
        )

        flat, shared = (Workspace.objects.get(name=name) for name in ("fixture: flat", "Shared"))
        self.assertEqual(flat.owner, owner)
        self.assertEqual(store.read(flat, store.README).content, b"- note1\n")
        self.assertEqual(list(shared.members.values_list("user", "role")), [(member.pk, "view")])
