"""Access tokens: credentials that let Git clone and fetch the notebooks a user can open."""

import hashlib
import secrets

from django.db import transaction
from django.utils import timezone
from django.utils.dateformat import format as format_date
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import AccessToken, User

# Lets secret scanners recognize a leaked token.
PREFIX = "remdo_pat_"
LIMIT = 10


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
