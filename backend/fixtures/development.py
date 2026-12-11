import json
from pathlib import Path

from accounts.models import User
from django.db import transaction
from workspaces import store
from workspaces.models import Workspace, WorkspaceMember

FIXTURE_MESSAGE = "Seed a development fixture"

DEVELOPMENT_USERS = json.loads(Path(__file__).with_name("development-users.json").read_text())


def development_notebooks():
    root = Path(__file__).resolve().parents[2] / "tests/fixtures"
    fixtures = {
        path: path.read_text(encoding="utf-8", newline="")
        for directory in (root, root / "perf")
        for path in sorted(directory.glob("*.md"))
    }
    notebooks = [
        {"email": user["email"], "name": f"fixture: {path.stem}", "readme": readme}
        for user in DEVELOPMENT_USERS.values()
        for path, readme in fixtures.items()
    ]
    for owner, members in (
        ("admin", {"user": "edit", "guest": "view"}),
        ("admin", {"user": "view"}),
        ("user", {"admin": "view"}),
    ):
        roles = ", ".join(f"{user} can {role}" for user, role in members.items())
        notebooks.append(
            {
                "email": DEVELOPMENT_USERS[owner]["email"],
                "name": f"shared: {roles}",
                "readme": fixtures[root / "tree.md"],
                "members": [
                    {"email": DEVELOPMENT_USERS[user]["email"], "role": role}
                    for user, role in members.items()
                ],
            }
        )
    return notebooks


@transaction.atomic
def create_fixture_workspaces(workspaces):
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
            WorkspaceMember(workspace=workspace, user=users[member["email"]], role=member["role"])
            for member in fixture.get("members", [])
        )
