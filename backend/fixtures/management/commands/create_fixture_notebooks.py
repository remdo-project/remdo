import json
import sys

from django.core.management.base import BaseCommand

from fixtures.development import create_fixture_notebooks


class Command(BaseCommand):
    help = (
        "Internal fixture setup: create the notebooks a JSON list on stdin describes, holding "
        "fixture READMEs."
    )
    # Fixture READMEs together outgrow the size of one command-line argument.
    stealth_options = ("stdin",)

    def handle(self, **options):
        create_fixture_notebooks(json.load(options.get("stdin", sys.stdin.buffer)))
