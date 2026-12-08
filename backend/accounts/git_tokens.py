"""Git tokens: credentials that let Git clone and fetch the notebooks a user can open."""

import hashlib
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.shortcuts import redirect, render
from django.utils import timezone
from django.utils.dateformat import format as format_date
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods

from .models import GitToken

LIFETIME = timedelta(days=365)
# Lets secret scanners recognize a leaked token.
PREFIX = "remdo_git_"
LIMIT = 10
# The new token reaches the page after the redirect in a short-lived cookie, never on the server.
CREATED_COOKIE = "remdo_git_token_created"
CREATED_MAX_AGE = 60


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


def issue(user, name):
    """Create a token for `user` and return it: the only time it can be read. Return None when
    `user` already holds the most tokens allowed."""
    if GitToken.objects.filter(user=user).count() >= LIMIT:
        return None
    token = PREFIX + secrets.token_urlsafe(32)
    GitToken.objects.create(
        user=user,
        name=name.strip()[: GitToken._meta.get_field("name").max_length]
        or f"Git token · {format_date(timezone.localdate(), 'j M Y')}",
        digest=_digest(token),
        expires_at=timezone.now() + LIFETIME,
    )
    return token


def user_for(token):
    """The active user an unexpired token belongs to, or None; records the use."""
    now = timezone.now()
    found = (
        GitToken.objects.select_related("user")
        .filter(digest=_digest(token), expires_at__gt=now, user__is_active=True)
        .first()
    )
    if found is None:
        return None
    # The page shows the day of last use, so one write a day is enough.
    if found.last_used_at is None or timezone.localdate(found.last_used_at) < timezone.localdate(
        now
    ):
        GitToken.objects.filter(pk=found.pk).update(last_used_at=now)
    return found.user


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def git_tokens(request):
    tokens = GitToken.objects.filter(user=request.user)
    if request.method == "POST":
        response = redirect(request.path)
        if "revoke" in request.POST:
            if request.POST["revoke"].isdecimal():
                tokens.filter(pk=request.POST["revoke"]).delete()
        elif created := issue(request.user, request.POST.get("name", "")):
            response.set_signed_cookie(
                CREATED_COOKIE,
                created,
                salt=CREATED_COOKIE,
                max_age=CREATED_MAX_AGE,
                path=request.path,
                secure=settings.SESSION_COOKIE_SECURE,
                httponly=True,
                samesite="Strict",
            )
        return response
    response = render(
        request,
        "accounts/git_tokens.html",
        {
            "tokens": tokens,
            "created": request.get_signed_cookie(
                CREATED_COOKIE, default=None, salt=CREATED_COOKIE, max_age=CREATED_MAX_AGE
            ),
            "limit": LIMIT,
            "now": timezone.now(),
        },
    )
    response.delete_cookie(CREATED_COOKIE, path=request.path, samesite="Strict")
    return response
