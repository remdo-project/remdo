import secrets
import string

from django.conf import settings
from django.db import models
from django.db.models.functions import Coalesce
from django.utils.crypto import constant_time_compare

WORKSPACE_NAME_MAX_LENGTH = 200
PATH_MAX_LENGTH = 200
FILE_MAX_BYTES = 10 * 1024 * 1024
# Mirrors createUniqueNoteId in src/domain/notes/ids.ts.
WORKSPACE_ID_ALPHABET = "".join(
    char for char in string.ascii_letters + string.digits if char not in "0OIl"
)
WORKSPACE_ID_LENGTH = 10
# 128 bits, so guessing a link is as hopeless as guessing a session.
LINK_KEY_LENGTH = 22


def workspace_id(length=WORKSPACE_ID_LENGTH):
    return "".join(secrets.choice(WORKSPACE_ID_ALPHABET) for _ in range(length))


def link_key():
    return workspace_id(LINK_KEY_LENGTH)


OWNER = "owner"
CAN_EDIT = "edit"
CAN_VIEW = "view"
NO_ACCESS = "none"
MEMBER_ROLES = [(CAN_VIEW, "Can view"), (CAN_EDIT, "Can edit")]
NOTEBOOK_ROLES = [(OWNER, "Owner"), *MEMBER_ROLES]
LINK_ROLES = [(NO_ACCESS, "No access"), (CAN_VIEW, "Can view")]
APP_BASE_ROLES = [(NO_ACCESS, "No access"), (CAN_VIEW, "Can view")]
APP_ROLES = [*APP_BASE_ROLES, (CAN_EDIT, "Can edit")]


class WorkspaceQuerySet(models.QuerySet):
    def accessible_to(self, user):
        """The workspaces the user owns or is a member of, each with the user's `role`.

        Through a limited connected app, the user's app access caps them: a workspace apps can't
        reach is left out, and one they can view has the role Can view, its `own_role` the user's.
        """
        member_role = WorkspaceMember.objects.filter(
            workspace=models.OuterRef("pk"), user=user
        ).values("role")
        own_role = models.Case(
            models.When(owner=user, then=models.Value(OWNER)),
            default=models.Subquery(member_role),
        )
        workspaces = self.filter(
            models.Q(owner=user)
            | models.Q(pk__in=WorkspaceMember.objects.filter(user=user).values("workspace"))
        )
        if not user.apps_limited:
            return workspaces.annotate(role=own_role)
        from accounts.models import AppNotebook

        listed = AppNotebook.objects.filter(user=user, notebook=models.OuterRef("pk")).order_by()
        return (
            workspaces.alias(
                app_role=Coalesce(
                    models.Subquery(listed.values("role")), models.Value(user.apps_other_role)
                )
            )
            .exclude(app_role=NO_ACCESS)
            .annotate(own_role=own_role)
            .annotate(
                role=models.Case(
                    models.When(app_role=CAN_VIEW, then=models.Value(CAN_VIEW)),
                    default=models.F("own_role"),
                )
            )
        )

    def accessible_by_id(self, user, workspace_id):
        """The workspace with this ID that `accessible_to` gives the user, or None."""
        # PostgreSQL text can't hold NUL, so no workspace ID does.
        if "\0" in workspace_id:
            return None
        return self.accessible_to(user).filter(pk=workspace_id).first()


class Workspace(models.Model):
    objects = WorkspaceQuerySet.as_manager()

    id = models.CharField(primary_key=True, max_length=20, default=workspace_id, editable=False)
    name = models.CharField(max_length=WORKSPACE_NAME_MAX_LENGTH)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)
    # The commit ID of the latest revision: the workspace repository's only branch.
    head = models.CharField(max_length=40, null=True, blank=True)
    # Only the head can be open, taking a live document's further saves until it is sealed.
    head_open = models.BooleanField(default=False)
    # Opens the notebook read-only to anyone holding it; empty while its link has No access.
    link_key = models.CharField(max_length=LINK_KEY_LENGTH, blank=True, default="")

    class Meta:
        ordering = ["created_at", "id"]

    def audience(self):
        return {self.owner_id, *self.members.values_list("user_id", flat=True)}

    @property
    def link_role(self):
        return CAN_VIEW if self.link_key else NO_ACCESS


LINK_KEY_HEADER = "X-Remdo-Link-Key"


def link_opens(workspace, key):
    return bool(workspace.link_key) and constant_time_compare(workspace.link_key, key)


def opened_by_link(workspace_id, key):
    """The workspace whose link `key` opens it, or None alike for a wrong key, a link with No
    access, and a missing workspace."""
    workspace = Workspace.objects.select_related("owner").filter(pk=workspace_id).first()
    return workspace if workspace and link_opens(workspace, key) else None


class WorkspaceMember(models.Model):
    workspace = models.ForeignKey(Workspace, on_delete=models.CASCADE, related_name="members")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    role = models.CharField(max_length=4, choices=MEMBER_ROLES, default=CAN_EDIT)

    class Meta:
        ordering = ["id"]
        default_permissions = ()
        constraints = [
            models.UniqueConstraint(fields=["workspace", "user"], name="one_member_per_workspace")
        ]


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


class DocumentState(models.Model):
    """A workspace document's Yjs state, cached beside the file it was saved as."""

    workspace = models.OneToOneField(
        Workspace, primary_key=True, on_delete=models.CASCADE, related_name="+"
    )
    state = models.BinaryField()
    # The blob ID of the README version the state builds on; null when it builds on a missing
    # file, and empty when it builds on none because a save other than a load's left a tree that
    # doesn't read back as the file. Not a reference, so replaced content can be dropped while the
    # row still names it.
    version = models.CharField(max_length=64, null=True, blank=True)
    # The document's outline tree, with the cache IDs its text omits: the tree a save wrote, or
    # what a note operation or Read made it since. It is current while it reads as the file.
    tree = models.JSONField(null=True, blank=True)

    class Meta:
        default_permissions = ()
