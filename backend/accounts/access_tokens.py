"""Access tokens: credentials that let Git clone and fetch the notebooks a user can open."""

import hashlib
import secrets

from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.shortcuts import redirect, render
from django.utils import timezone
from django.utils.dateformat import format as format_date
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AccessToken, User

# Lets secret scanners recognize a leaked token.
PREFIX = "remdo_pat_"
LIMIT = 10
# The new token reaches the page after the redirect in a short-lived cookie, never on the server.
CREATED_COOKIE = "remdo_token_created"
CREATED_MAX_AGE = 60


def _created_salt(user):
    # Another account signed in to the same browser can't read the cookie.
    return f"{CREATED_COOKIE}:{user.pk}"


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


@transaction.atomic
def issue(user, name):
    """Create a token for `user` and return it: the only time it can be read. Return None when
    `user` already holds the most tokens allowed."""
    # Serializes a user's issues, so concurrent ones can't pass the limit together.
    User.objects.select_for_update().get(pk=user.pk)
    if AccessToken.objects.filter(user=user).count() >= LIMIT:
        return None
    token = PREFIX + secrets.token_urlsafe(32)
    AccessToken.objects.create(
        user=user,
        # PostgreSQL text can't hold NUL.
        name=name.replace("\0", "").strip()[: AccessToken._meta.get_field("name").max_length]
        or f"Access token · {format_date(timezone.localdate(), 'j M Y')}",
        digest=_digest(token),
    )
    return token


def user_for(token):
    """The active user a token belongs to, or None; records the use."""
    now = timezone.now()
    found = (
        AccessToken.objects.select_related("user")
        .filter(digest=_digest(token), user__is_active=True)
        .first()
    )
    if found is None:
        return None
    # The page shows the day of last use, so one write a day is enough.
    if found.last_used_at is None or timezone.localdate(found.last_used_at) < timezone.localdate(
        now
    ):
        AccessToken.objects.filter(pk=found.pk).update(last_used_at=now)
    return found.user


@never_cache
@login_required
@require_http_methods(["GET", "POST"])
def access_tokens(request):
    tokens = AccessToken.objects.filter(user=request.user)
    if request.method == "POST":
        response = redirect(request.path)
        if "revoke" in request.POST:
            if request.POST["revoke"].isdecimal():
                tokens.filter(pk=request.POST["revoke"]).delete()
        elif created := issue(request.user, request.POST.get("name", "")):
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
        "accounts/access_tokens.html",
        {
            "tokens": tokens,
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


class CreatedAccessTokenSerializer(serializers.Serializer):
    token = serializers.CharField()


@method_decorator(never_cache, name="dispatch")
class AccessTokenCreateView(APIView):
    # A delegated access token must not mint a credential that outlives the app's revocation.
    authentication_classes = [SessionAuthentication]

    @extend_schema(
        request=None,
        responses={
            201: CreatedAccessTokenSerializer,
            409: OpenApiResponse(description="The user already holds the most tokens allowed."),
        },
    )
    def post(self, request):
        token = issue(request.user, "")
        if token is None:
            return Response(status=status.HTTP_409_CONFLICT)
        return Response({"token": token}, status=status.HTTP_201_CREATED)
