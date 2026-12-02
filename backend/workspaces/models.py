import secrets
import string

from django.conf import settings
from django.db import models

WORKSPACE_NAME_MAX_LENGTH = 200
PATH_MAX_LENGTH = 200
FILE_MAX_BYTES = 10 * 1024 * 1024
# Mirrors createUniqueNoteId in src/domain/notes/ids.ts.
WORKSPACE_ID_ALPHABET = "".join(
    char for char in string.ascii_letters + string.digits if char not in "0OIl"
)
WORKSPACE_ID_LENGTH = 10


def workspace_id():
    return "".join(secrets.choice(WORKSPACE_ID_ALPHABET) for _ in range(WORKSPACE_ID_LENGTH))


class Workspace(models.Model):
    id = models.CharField(primary_key=True, max_length=20, default=workspace_id, editable=False)
    name = models.CharField(max_length=WORKSPACE_NAME_MAX_LENGTH)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)
    # The commit ID of the latest revision: the workspace repository's only branch.
    head = models.CharField(max_length=40, null=True, blank=True)
    # Only the head can be open, taking a live document's further saves until it is sealed.
    head_open = models.BooleanField(default=False)

    class Meta:
        ordering = ["created_at", "id"]
        permissions = [("use_workspaces", "Can use workspaces")]


class GitObject(models.Model):
    """A blob, tree or commit of a workspace's Git repository, keyed by its object ID."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="+")
    oid = models.CharField(max_length=40)
    type = models.PositiveSmallIntegerField()
    data = models.BinaryField()
    # Written by the open head, so a later save it takes can drop it again.
    provisional = models.BooleanField(default=False)

    class Meta:
        default_permissions = ()
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "oid"], name="one_object_per_workspace_oid"
            )
        ]
        # Every save looks these up, and they are the open head's few rows among all of history.
        indexes = [
            models.Index(
                fields=["workspace"],
                condition=models.Q(provisional=True),
                name="provisional_objects",
            )
        ]


class WorkspaceFile(models.Model):
    """A file of the head revision and its blob's object ID, indexed for reads."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="files")
    path = models.CharField(max_length=PATH_MAX_LENGTH)
    blob = models.CharField(max_length=40)

    class Meta:
        default_permissions = ()
        constraints = [
            models.UniqueConstraint(
                fields=["workspace", "path"], name="one_file_per_workspace_path"
            ),
        ]


class DocumentState(models.Model):
    """A workspace document's Yjs state, cached beside the file it was saved as."""

    workspace = models.OneToOneField(
        Workspace, primary_key=True, on_delete=models.CASCADE, related_name="+"
    )
    state = models.BinaryField()
    # The blob ID of the README version the state builds on; null when it builds on a missing
    # file. Not a reference, so replaced content can be dropped while the row still names it.
    version = models.CharField(max_length=64, null=True, blank=True)
    # The document's outline tree, with the cache IDs its text omits: the tree a save wrote, or
    # what a note operation or Read made it since. It is current while it reads as the file.
    tree = models.JSONField(null=True, blank=True)

    class Meta:
        default_permissions = ()


class DocumentBase(models.Model):
    """The tree, with cache IDs, of a version of a workspace's document that a caller was given,
    so an operation stating that version can tell which notes changed since."""

    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="+")
    version = models.CharField(max_length=64)
    tree = models.JSONField()
    given_at = models.DateTimeField(auto_now=True)

    class Meta:
        default_permissions = ()
        constraints = [
            models.UniqueConstraint(fields=["workspace", "version"], name="one_base_per_version"),
        ]
