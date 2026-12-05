"""Replace the README of the notebook `notebook_id` names with Latin-1 bytes, as git could
bring a file in."""

from workspaces import store
from workspaces.models import Workspace

notebook = Workspace.objects.get(pk=notebook_id)  # noqa: F821
version = store.version(notebook, "README.md")
store.commit(notebook, notebook.owner, "", {"README.md": (version, b"- caf\xe9\n")})
