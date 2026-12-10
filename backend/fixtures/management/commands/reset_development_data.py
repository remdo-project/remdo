import sqlite3
from contextlib import closing

from accounts.models import User
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from fixtures.development import DEVELOPMENT_USERS, development_notebooks

from .create_fixture_workspaces import create_fixture_workspaces


class Command(BaseCommand):
    help = "Reset development server data to a known state."
    # Django's model checks open the database before handle() can recover it.
    requires_system_checks = []

    def add_arguments(self, parser):
        parser.add_argument(
            "--force", action="store_true", help="Discard the entire local SQLite database first."
        )

    def handle(self, force, **options):
        if settings.SETTINGS_MODULE != "remdo.development":
            raise CommandError("The data reset requires development settings.")
        if force and connection.vendor != "sqlite":
            raise CommandError("--force only rebuilds a local SQLite database.")

        notebooks = development_notebooks()
        if force:
            # SQLite's reset mode handles corrupt files and respects database locks.
            with closing(sqlite3.connect(connection.settings_dict["NAME"], autocommit=True)) as db:
                db.setconfig(sqlite3.SQLITE_DBCONFIG_RESET_DATABASE, True)
                db.execute("VACUUM")

        try:
            call_command("migrate", interactive=False, verbosity=0)
        except Exception as exc:
            if force or connection.vendor != "sqlite":
                raise
            raise CommandError(
                f"{exc}\nTo discard all local SQLite data, run pnpm run dev:data-reset --force."
            ) from exc

        with transaction.atomic():
            emails = [user["email"] for user in DEVELOPMENT_USERS.values()]
            User.objects.filter(email__in=emails).delete()
            call_command("setup_development_users")
            create_fixture_workspaces(notebooks)
        self.stdout.write(f"Seeded {len(notebooks)} fixture notebooks.")
