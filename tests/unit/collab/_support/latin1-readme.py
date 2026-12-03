"""Replace the README of the workspace `workspace_id` names with Latin-1 bytes, as git could
bring a file in."""

from workspaces import store
from workspaces.models import Workspace

workspace = Workspace.objects.get(pk=workspace_id)  # noqa: F821
version = store.version(workspace, "README.md")
store.commit(workspace, workspace.owner, "", {"README.md": (version, b"- caf\xe9\n")})
