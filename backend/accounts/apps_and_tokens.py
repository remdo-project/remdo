"""The Apps and tokens page: everything that acts as a user, from connected apps to access tokens."""

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods
from workspaces.models import CAN_VIEW, NO_ACCESS, Workspace

from . import app_access
from .access_tokens import LIMIT, issue
from .delegated import connected_apps, disconnect
from .models import AccessToken

# The new token reaches the page after the redirect in a short-lived cookie, never on the server.
CREATED_COOKIE = "remdo_token_created"
CREATED_MAX_AGE = 60


def _created_salt(user):
    # Another account signed in to the same browser can't read the cookie.
    return f"{CREATED_COOKIE}:{user.pk}"


def _list_notebook(request):
    notebook = Workspace.objects.accessible_by_id(request.user, request.POST["app_notebook"])
    role = request.POST.get("app_role", "")
    if notebook is None:
        messages.error(request, "Nothing was added: you can't open that notebook.")
    elif request.user.apps_edit_all:
        messages.error(request, "Nothing was added: apps can already edit all notebooks.")
    elif role not in app_access.roles_above_base(request.user, notebook.role):
        messages.error(request, f"Apps can't get more access to “{notebook.name}” than you have.")
    else:
        app_access.set_notebook_role(request.user, notebook, role)


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def apps_and_tokens(request):
    tokens = AccessToken.objects.filter(user=request.user).select_related("notebook")
    if request.method == "POST":
        response = redirect(request.path)
        if "client" in request.POST:
            disconnect(request.user, request.POST["client"])
        elif "revoke" in request.POST:
            if request.POST["revoke"].isdecimal():
                tokens.filter(pk=request.POST["revoke"]).delete()
        elif "apps_edit_all" in request.POST:
            app_access.set_edit_all(request.user, request.POST["apps_edit_all"] == "on")
        elif "apps_other_view" in request.POST:
            app_access.set_other_role(
                request.user, CAN_VIEW if request.POST["apps_other_view"] == "on" else NO_ACCESS
            )
        elif "app_notebook_remove" in request.POST:
            if request.POST["app_notebook_remove"].isdecimal():
                request.user.app_notebooks.filter(pk=request.POST["app_notebook_remove"]).delete()
        elif "app_notebook" in request.POST:
            _list_notebook(request)
        elif not (
            created := issue(
                request.user, request.POST.get("name", ""), request.POST.get("notebook") or None
            )
        ):
            # At the limit the page itself says so.
            if tokens.count() < LIMIT:
                messages.error(request, "No token was created: you can't open that notebook.")
        else:
            response.set_signed_cookie(
                CREATED_COOKIE,
                created,
                salt=_created_salt(request.user),
                max_age=CREATED_MAX_AGE,
                path=request.path,
                secure=settings.SESSION_COOKIE_SECURE,
                httponly=True,
                samesite="Strict",
            )
        return response
    notebooks = list(Workspace.objects.accessible_to(request.user).order_by("name", "pk"))
    limited = not request.user.apps_edit_all
    app_notebooks = app_access.listed_notebooks(request.user) if limited else []
    listed = {entry.notebook_id for entry in app_notebooks}
    response = render(
        request,
        "accounts/apps_and_tokens.html",
        {
            "clients": connected_apps(request.user),
            "app_reach": app_access.reach(request.user, app_notebooks),
            "app_notebooks": app_notebooks,
            "app_addable": [
                notebook
                for notebook in notebooks
                if limited
                and notebook.pk not in listed
                and app_access.roles_above_base(request.user, notebook.role)
            ],
            "tokens": tokens,
            "notebooks": notebooks,
            "reachable": {notebook.pk for notebook in notebooks},
            "created": request.get_signed_cookie(
                CREATED_COOKIE,
                default=None,
                salt=_created_salt(request.user),
                max_age=CREATED_MAX_AGE,
            ),
            "limit": LIMIT,
        },
    )
    response.delete_cookie(CREATED_COOKIE, path=request.path, samesite="Strict")
    return response
