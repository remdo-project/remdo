import json
import sys

from accounts.models import User
from django.core.management.base import BaseCommand
from django.db import transaction
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember

FIXTURE_MESSAGE = "Seed a development fixture"


class Command(BaseCommand):
    help = (
        "Internal fixture setup: create the workspaces a JSON list on stdin describes, holding "
        "fixture READMEs."
    )
    # Fixture READMEs together outgrow the size of one command-line argument.
    stealth_options = ("stdin",)

    @transaction.atomic
    def handle(self, **options):
        workspaces = json.load(options.get("stdin", sys.stdin.buffer))
        emails = {fixture["email"] for fixture in workspaces}
        emails.update(
            member["email"] for fixture in workspaces for member in fixture.get("members", [])
        )
        users = {user.email: user for user in User.objects.filter(email__in=emails)}
        for fixture in workspaces:
            owner = users[fixture["email"]]
            fields = {"id": fixture["id"]} if "id" in fixture else {}
            workspace = Workspace.objects.create(owner=owner, name=fixture["name"], **fields)
            readme = fixture["readme"].encode()
            store.commit(workspace, owner, FIXTURE_MESSAGE, {store.README: (None, readme)})
            WorkspaceMember.objects.bulk_create(
                WorkspaceMember(
                    workspace=workspace, user=users[member["email"]], role=member["role"]
                )
                for member in fixture.get("members", [])
            )
