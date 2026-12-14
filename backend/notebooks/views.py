from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import exceptions, generics, permissions
from rest_framework.response import Response

from .models import (
    CAN_VIEW,
    LINK_KEY_HEADER,
    OWNER,
    Notebook,
    NotebookMember,
    link_key,
    opened_by_link,
)
from .notices import notify_access_changed, notify_document_list_changed, notify_link_changed
from .serializers import (
    NO_ACCOUNT,
    LinkedNotebookSerializer,
    NotebookLinkSerializer,
    NotebookMemberSerializer,
    NotebookSharingSerializer,
    SetNotebookLinkSerializer,
    ShareNotebookErrorSerializer,
    ShareNotebookSerializer,
)
from .source import APPS_CAN_VIEW


class NotebooksView(generics.GenericAPIView):
    permission_classes = [permissions.IsAuthenticated]

    # Other users' notebooks are missing, as note operations refuse them.
    def get_queryset(self):
        return Notebook.objects.accessible_to(self.request.user)

    def owned(self, refusal):
        notebook = self.get_object()
        if notebook.owner_id != self.request.user.pk:
            raise exceptions.PermissionDenied(refusal)
        if notebook.role != OWNER:
            raise exceptions.PermissionDenied(APPS_CAN_VIEW)
        return notebook


@method_decorator(never_cache, name="dispatch")
class NotebookSharingListView(generics.ListAPIView, NotebooksView):
    serializer_class = NotebookSharingSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("owner").prefetch_related("members__user")


@method_decorator(never_cache, name="dispatch")
class NotebookShareView(NotebooksView):
    lookup_url_kwarg = "notebook_id"
    serializer_class = ShareNotebookSerializer

    @extend_schema(
        responses={
            200: NotebookMemberSerializer,
            400: ShareNotebookErrorSerializer,
            429: OpenApiResponse(description="Too many lookups; try again later."),
        }
    )
    def post(self, request, *args, **kwargs):
        notebook = self.owned("Only the notebook's owner adds members.")
        serializer = self.get_serializer(
            data=request.data, context={**self.get_serializer_context(), "notebook": notebook}
        )
        if not serializer.is_valid():
            no_account = any(
                error.code == NO_ACCOUNT for error in serializer.errors.get("email", [])
            )
            return Response(
                {**serializer.errors, **({"noAccount": True} if no_account else {})}, 400
            )
        role = serializer.validated_data["role"]
        member, created = NotebookMember.objects.get_or_create(
            notebook=notebook, user=serializer.validated_data["email"], defaults={"role": role}
        )
        changed = not created and member.role != role
        if changed:
            member.role = role
            member.save(update_fields=["role"])
            notify_access_changed(notebook.pk, member.user_id)
        if created or changed:
            notify_document_list_changed({notebook.owner_id, member.user_id})
        return Response(NotebookMemberSerializer(member).data)


@method_decorator(never_cache, name="dispatch")
class NotebookMemberView(NotebooksView):
    lookup_url_kwarg = "notebook_id"
    serializer_class = None

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, notebook_id, member_user_id):
        """Remove a member, closing their connections; removing a non-member changes nothing."""
        notebook = self.owned("Only the notebook's owner removes members.")
        user_id = int(member_user_id)
        removed, _ = NotebookMember.objects.filter(notebook=notebook, user_id=user_id).delete()
        if removed:
            notify_access_changed(notebook.pk, user_id)
            notify_document_list_changed({notebook.owner_id, user_id})
        return Response(status=204)


SETS_LINK = "Only the notebook's owner sets its link."


@method_decorator(never_cache, name="dispatch")
class NotebookLinkView(NotebooksView):
    lookup_url_kwarg = "notebook_id"
    serializer_class = SetNotebookLinkSerializer

    def store_key(self, notebook, key, *, was_on):
        """Store `key` if the link is still on, or still off, as `was_on` says, whatever key a
        concurrent change stored since the read; report whether it did."""
        rows = Notebook.objects.filter(pk=notebook.pk)
        rows = rows.exclude(link_key="") if was_on else rows.filter(link_key="")
        stored = rows.update(link_key=key)
        try:
            notebook.refresh_from_db(fields=["link_key"])
        except Notebook.DoesNotExist:
            raise exceptions.NotFound() from None
        if stored:
            if was_on:
                notify_link_changed(notebook.pk)
            notify_document_list_changed({notebook.owner_id})
        return stored

    @extend_schema(responses={200: NotebookLinkSerializer})
    def put(self, request, *args, **kwargs):
        """Set the link's role; turning it on issues a new key."""
        notebook = self.owned(SETS_LINK)
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["role"] == CAN_VIEW:
            # Only a link still off takes a key, so concurrent requests to turn it on issue one.
            self.store_key(notebook, link_key(), was_on=False)
        else:
            self.store_key(notebook, "", was_on=True)
        return Response(NotebookLinkSerializer(notebook).data)

    @extend_schema(
        request=None,
        responses={
            200: NotebookLinkSerializer,
            400: OpenApiResponse({"type": "array", "items": {"type": "string"}}),
        },
    )
    def post(self, request, *args, **kwargs):
        """Reset the link: issue a new key, so the old one opens nothing."""
        notebook = self.owned(SETS_LINK)
        if not self.store_key(notebook, link_key(), was_on=True):
            raise exceptions.ValidationError("The link has No access.")
        return Response(NotebookLinkSerializer(notebook).data)


@method_decorator(never_cache, name="dispatch")
class LinkedNotebookView(generics.GenericAPIView):
    permission_classes = [permissions.AllowAny]
    serializer_class = LinkedNotebookSerializer

    @extend_schema(
        parameters=[
            OpenApiParameter(
                LINK_KEY_HEADER, OpenApiTypes.STR, OpenApiParameter.HEADER, required=True
            )
        ],
        responses={200: LinkedNotebookSerializer, 404: OpenApiResponse(description="No link.")},
    )
    def get(self, request, notebook_id):
        """The notebook its link opens, for anyone holding the link."""
        notebook = opened_by_link(notebook_id, request.headers.get(LINK_KEY_HEADER, ""))
        if notebook is None:
            raise exceptions.NotFound()
        return Response(self.get_serializer(notebook).data)
