"""Access tokens: credentials that let Git clone and fetch, as their user, every notebook the user
can open or just one."""

import hashlib
import secrets

from django.db import models, transaction
from django.utils import timezone
from django.utils.dateformat import format as format_date
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response
from rest_framework.views import APIView
from workspaces.models import Workspace
from workspaces.views import WorkspacesView

from .models import AccessToken, User

# Lets secret scanners recognize a leaked token.
PREFIX = "remdo_pat_"
LIMIT = 50


def _digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


@transaction.atomic
def issue(user, name, notebook_id=None):
    """Create a token for `user` reaching the notebook `notebook_id`, or every notebook when None,
    and return it: the only time it can be read. Return None when `user` can't open that notebook
    or already holds the most tokens allowed."""
    # Serializes a user's issues, so concurrent ones can't pass the limit together.
    User.objects.select_for_update().get(pk=user.pk)
    if AccessToken.objects.filter(user=user).count() >= LIMIT:
        return None
    notebook = None
    if notebook_id is not None:
        # PostgreSQL text can't hold NUL, so no notebook ID does.
        if "\0" in notebook_id:
            return None
        notebook = Workspace.objects.accessible_to(user).filter(pk=notebook_id).first()
        if notebook is None:
            return None
    token = PREFIX + secrets.token_urlsafe(32)
    AccessToken.objects.create(
        user=user,
        # PostgreSQL text can't hold NUL.
        name=name.replace("\0", "").strip()[: AccessToken._meta.get_field("name").max_length]
        or f"Access token · {format_date(timezone.localdate(), 'j M Y')}",
        digest=_digest(token),
        notebook=notebook,
    )
    return token


def authenticate(token):
    """The token of an active user matching `token`, or None."""
    return (
        AccessToken.objects.select_related("user")
        .filter(digest=_digest(token), user__is_active=True)
        .first()
    )


def read(access_token, notebook_id):
    """The notebook `notebook_id` if `access_token` reaches it, recording the use, or None."""
    notebook = notebooks(access_token).filter(pk=notebook_id).first()
    now = timezone.now()
    # The page shows the day of last use, so one write a day is enough.
    if notebook is not None and (
        access_token.last_used_at is None
        or timezone.localdate(access_token.last_used_at) < timezone.localdate(now)
    ):
        AccessToken.objects.filter(pk=access_token.pk).update(last_used_at=now)
    return notebook


def reaching(user, notebook):
    """The tokens of `user` that reach `notebook`, one they can open."""
    return AccessToken.objects.filter(
        models.Q(notebook=None) | models.Q(notebook=notebook), user=user
    )


def notebooks(access_token):
    """The notebooks `access_token` reaches: those in its scope that its user can open now."""
    reachable = Workspace.objects.accessible_to(access_token.user)
    if access_token.notebook_id is not None:
        reachable = reachable.filter(pk=access_token.notebook_id)
    return reachable


class CreatedAccessTokenSerializer(serializers.Serializer):
    token = serializers.CharField()


class NotebookAccessTokenSerializer(serializers.ModelSerializer):
    notebookId = serializers.CharField(source="notebook_id", allow_null=True, read_only=True)
    lastUsedAt = serializers.DateTimeField(source="last_used_at", allow_null=True, read_only=True)

    class Meta:
        model = AccessToken
        fields = ["id", "name", "notebookId", "lastUsedAt"]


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


@method_decorator(never_cache, name="dispatch")
class NotebookAccessTokenListView(WorkspacesView):
    """The user's tokens that reach a notebook, for a client that can't show a token again."""

    authentication_classes = [SessionAuthentication]
    lookup_url_kwarg = "notebook_id"

    @extend_schema(responses={200: NotebookAccessTokenSerializer(many=True)})
    def get(self, request, notebook_id):
        tokens = reaching(request.user, self.get_object())
        return Response(NotebookAccessTokenSerializer(tokens, many=True).data)
