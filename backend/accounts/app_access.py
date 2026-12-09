"""What a user's connected apps can do: every notebook the user can open, or limited by notebook."""

from django.db import transaction
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import extend_schema
from rest_framework import exceptions, serializers
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from workspaces.models import APP_ROLES, CAN_EDIT, CAN_VIEW, NO_ACCESS, Workspace
from workspaces.views import WorkspacesView

from .delegated import connected_apps
from .models import AppNotebook, User

ROLE_LABELS = dict(APP_ROLES)
RANK = [NO_ACCESS, CAN_VIEW, CAN_EDIT]


def _capped(role, own_role):
    """An app role capped by the user's own role in the notebook."""
    return CAN_VIEW if role == CAN_EDIT and own_role == CAN_VIEW else role


def roles_above_base(user, own_role):
    """The roles a listed notebook can give apps: above the base, never above the user's."""
    top = CAN_VIEW if own_role == CAN_VIEW else CAN_EDIT
    return RANK[RANK.index(user.apps_other_role) + 1 : RANK.index(top) + 1]


def listed_notebooks(user):
    """The user's listed notebooks, each with `capped`, its app role now, and `notebook_name`,
    None for one the user can no longer open."""
    open_ = {notebook.pk: notebook for notebook in Workspace.objects.accessible_to(user)}
    listed = list(AppNotebook.objects.filter(user=user))
    for entry in listed:
        notebook = open_.get(entry.notebook_id)
        entry.notebook_name = notebook and notebook.name
        entry.capped = _capped(entry.role, notebook.own_role) if notebook else NO_ACCESS
    return listed


def _count(number):
    return f"{number} notebook" if number == 1 else f"{number} notebooks"


def reach(user):
    """What the user's apps can do, as a clause after "they" or "it"."""
    if user.apps_edit_all:
        return "can view and edit every notebook you can open, including new ones"
    capped = [entry.capped for entry in listed_notebooks(user)]
    edit, view = capped.count(CAN_EDIT), capped.count(CAN_VIEW)
    if user.apps_other_role == CAN_VIEW:
        rest = "view every other notebook" if edit else "view every notebook"
        return f"can {'edit ' + _count(edit) + ' and ' if edit else ''}{rest} you can open, including new ones"
    parts = [f"edit {_count(edit)}" if edit else "", f"view {_count(view)}" if view else ""]
    if not edit and not view:
        return "can't reach any of your notebooks"
    return f"can {' and '.join(part for part in parts if part)}, and no other notebook, including new ones"


def set_edit_all(user, on):
    User.objects.filter(pk=user.pk).update(apps_edit_all=on)


@transaction.atomic
def set_other_role(user, role):
    User.objects.filter(pk=user.pk).update(apps_other_role=role)
    # A listed notebook gives apps more than the others, so one that no longer does goes.
    if role == CAN_VIEW:
        AppNotebook.objects.filter(user=user, role=CAN_VIEW).delete()


def set_notebook_role(user, notebook, role):
    """Give apps `role` in a notebook the user can open: the base role removes it from the list.

    Returns whether the role was one the notebook can give apps.
    """
    if role == user.apps_other_role:
        AppNotebook.objects.filter(user=user, notebook=notebook).delete()
        return True
    if role not in roles_above_base(user, notebook.own_role):
        return False
    AppNotebook.objects.update_or_create(user=user, notebook=notebook, defaults={"role": role})
    return True


def notebook_role(user, notebook):
    """The role apps have now in a notebook the user can open."""
    if user.apps_edit_all:
        return _capped(CAN_EDIT, notebook.own_role)
    entry = AppNotebook.objects.filter(user=user, notebook=notebook).first()
    return _capped(entry.role, notebook.own_role) if entry else user.apps_other_role


class NotebookAppAccessSerializer(serializers.Serializer):
    allNotebooks = serializers.BooleanField(
        read_only=True, help_text="Whether apps can edit every notebook the user can open."
    )
    role = serializers.ChoiceField(APP_ROLES, help_text="What apps can do here now.")
    roles = serializers.ListField(
        child=serializers.ChoiceField(APP_ROLES),
        read_only=True,
        help_text="The roles this notebook can give apps, none while they can edit all notebooks.",
    )
    apps = serializers.ListField(
        child=serializers.CharField(), read_only=True, help_text="The connected apps' names."
    )


def _state(user, notebook):
    return {
        "allNotebooks": user.apps_edit_all,
        "role": notebook_role(user, notebook),
        "roles": []
        if user.apps_edit_all
        else [user.apps_other_role, *roles_above_base(user, notebook.own_role)],
        "apps": [client.name for client in connected_apps(user)],
    }


@method_decorator(never_cache, name="dispatch")
class NotebookAppAccessView(WorkspacesView):
    """What the user's apps can do in a notebook, which a connected app can't change."""

    authentication_classes = [SessionAuthentication]
    lookup_url_kwarg = "notebook_id"
    serializer_class = NotebookAppAccessSerializer

    def get(self, request, notebook_id):
        return Response(_state(request.user, self.get_object()))

    @extend_schema(responses={200: NotebookAppAccessSerializer})
    def post(self, request, notebook_id):
        notebook = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        role = serializer.validated_data["role"]
        if request.user.apps_edit_all or not set_notebook_role(request.user, notebook, role):
            raise exceptions.ValidationError({"role": "Apps can't get this role here."})
        return Response(_state(User.objects.get(pk=request.user.pk), notebook))
