"""The Apps and tokens page: everything that acts as a user, from connected apps to access tokens."""

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods
from workspaces.models import Workspace

from .access_tokens import LIMIT, issue
from .delegated import connected_apps, disconnect
from .models import AccessToken

# The new token reaches the page after the redirect in a short-lived cookie, never on the server.
CREATED_COOKIE = "remdo_token_created"
CREATED_MAX_AGE = 60


def _created_salt(user):
    # Another account signed in to the same browser can't read the cookie.
    return f"{CREATED_COOKIE}:{user.pk}"


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def apps_and_tokens(request):
    tokens = AccessToken.objects.filter(user=request.user).select_related("notebook")
    notebooks = Workspace.objects.accessible_to(request.user).order_by("name", "pk")
    if request.method == "POST":
        response = redirect(request.path)
        if "client" in request.POST:
            disconnect(request.user, request.POST["client"])
        elif "revoke" in request.POST:
            if request.POST["revoke"].isdecimal():
                tokens.filter(pk=request.POST["revoke"]).delete()
        else:
            notebook_id = request.POST.get("notebook", "")
            notebook = notebooks.filter(pk=notebook_id).first() if notebook_id else None
            # A notebook the user can't open, as after losing access, creates nothing.
            created = (
                issue(request.user, request.POST.get("name", ""), notebook)
                if notebook or not notebook_id
                else None
            )
            if created:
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
    response = render(
        request,
        "accounts/apps_and_tokens.html",
        {
            "clients": connected_apps(request.user),
            "tokens": tokens,
            "notebooks": notebooks,
            "reachable": set(notebooks.values_list("pk", flat=True)),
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
