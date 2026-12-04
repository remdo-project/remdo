import json
import sys

from accounts.models import User
from django.core.management.base import BaseCommand
from django.db import transaction
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember


class Command(BaseCommand):
    help = (
        "Internal fixture setup: create the workspaces a JSON list on stdin describes, holding "
        "fixture READMEs, and print IDs in input order."
    )
    # Fixture READMEs together outgrow the size of one command-line argument.
    stealth_options = ("stdin",)

    @transaction.atomic
    def handle(self, **options):
        workspaces = json.load(options.get("stdin", sys.stdin))
        emails = {fixture["email"] for fixture in workspaces}
        emails.update(email for fixture in workspaces for email in fixture.get("members", []))
        users = {user.email: user for user in User.objects.filter(email__in=emails)}
        ids = []
        for fixture in workspaces:
            owner = users[fixture["email"]]
            workspace = Workspace.objects.create(owner=owner, name=fixture["name"])
            store.commit(workspace, owner, "", {store.README: (None, fixture["readme"].encode())})
            WorkspaceMember.objects.bulk_create(
                WorkspaceMember(workspace=workspace, user=users[email])
                for email in fixture.get("members", [])
            )
            ids.append(workspace.pk)
        self.stdout.write(json.dumps(ids))
