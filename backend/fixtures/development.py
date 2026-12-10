import json
from pathlib import Path

DEVELOPMENT_USERS = json.loads(Path(__file__).with_name("development-users.json").read_text())


def development_notebooks():
    fixtures = {
        path.stem: path.read_text(encoding="utf-8", newline="")
        for path in sorted((Path(__file__).resolve().parents[2] / "tests/fixtures").glob("*.md"))
    }
    notebooks = [
        {"email": user["email"], "name": f"fixture: {name}", "readme": readme}
        for user in DEVELOPMENT_USERS.values()
        for name, readme in fixtures.items()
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
                "readme": fixtures["tree"],
                "members": [
                    {"email": DEVELOPMENT_USERS[user]["email"], "role": role}
                    for user, role in members.items()
                ],
            }
        )
    return notebooks
