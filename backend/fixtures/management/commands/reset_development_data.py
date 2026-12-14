import sqlite3
from contextlib import closing

from accounts.models import User
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from fixtures.development import (
    DEVELOPMENT_USERS,
    create_fixture_notebooks,
    development_notebooks,
)


class Command(BaseCommand):
    help = "Reset development server data to a known state."
    # Django's model checks open the database before handle() can recover it.
    requires_system_checks = []

    def add_arguments(self, parser):
        parser.add_argument(
            "--force", action="store_true", help="Discard the entire local SQLite database first."
        )

    def handle(self, force, **options):
        if force and connection.vendor != "sqlite":
            raise CommandError("--force only rebuilds a local SQLite database.")

        notebooks = development_notebooks()
        if force:
            # SQLite's reset mode handles corrupt files and respects database locks.
            with closing(sqlite3.connect(connection.settings_dict["NAME"], autocommit=True)) as db:
                db.setconfig(sqlite3.SQLITE_DBCONFIG_RESET_DATABASE, True)
                db.execute("VACUUM")

        try:
            call_command("transition_notebooks", verbosity=0)
            call_command("migrate", interactive=False, verbosity=0)
            with transaction.atomic():
                emails = [user["email"] for user in DEVELOPMENT_USERS.values()]
                User.objects.filter(email__in=emails).delete()
                call_command("setup_development_users")
                create_fixture_notebooks(notebooks)
        except Exception as exc:
            if force or connection.vendor != "sqlite":
                raise
            raise CommandError(
                f"{exc}\nIf the local data is old or damaged, discard all of it with"
                " pnpm run dev:data-reset --force."
            ) from exc
        self.stdout.write(f"Seeded {len(notebooks)} fixture notebooks.")
