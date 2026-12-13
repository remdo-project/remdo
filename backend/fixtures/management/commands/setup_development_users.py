from django.core.management import call_command
from django.core.management.base import BaseCommand

from fixtures.development import DEVELOPMENT_USERS


class Command(BaseCommand):
    help = "Create missing development accounts."

    def handle(self, **options):
        for user in DEVELOPMENT_USERS.values():
            call_command("provision_user", **user)
