from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from documents.notices import (
    notify_access_changed,
    notify_document_list_changed,
    notify_link_changed,
)
from documents.serializers import ShareDocumentErrorSerializer
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import exceptions, generics, permissions
from rest_framework.response import Response

from .models import (
    CAN_VIEW,
    LINK_KEY_HEADER,
    OWNER,
    Workspace,
    WorkspaceMember,
    link_key,
    opened_by_link,
)
from .serializers import (
    NO_ACCOUNT,
    LinkedNotebookSerializer,
    NotebookLinkSerializer,
    NotebookMemberSerializer,
    NotebookSharingSerializer,
    SetNotebookLinkSerializer,
    ShareNotebookSerializer,
)
from .source import APPS_CAN_VIEW


class WorkspacesView(generics.GenericAPIView):
    permission_classes = [permissions.IsAuthenticated]

    # Other users' workspaces are missing, as note operations refuse them.
    def get_queryset(self):
        return Workspace.objects.accessible_to(self.request.user)


@method_decorator(never_cache, name="dispatch")
class WorkspaceSharingListView(generics.ListAPIView, WorkspacesView):
    serializer_class = NotebookSharingSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("owner").prefetch_related("members__user")


@method_decorator(never_cache, name="dispatch")
class WorkspaceShareView(WorkspacesView):
    lookup_url_kwarg = "notebook_id"
    serializer_class = ShareNotebookSerializer

    @extend_schema(
        responses={
            200: NotebookMemberSerializer,
            400: ShareDocumentErrorSerializer,
            429: OpenApiResponse(description="Too many lookups; try again later."),
        }
    )
    def post(self, request, *args, **kwargs):
        workspace = self.get_object()
        if workspace.owner_id != request.user.pk:
            raise exceptions.PermissionDenied("Only the notebook's owner adds members.")
        if workspace.role != OWNER:
            raise exceptions.PermissionDenied(APPS_CAN_VIEW)
        serializer = self.get_serializer(
            data=request.data, context={**self.get_serializer_context(), "workspace": workspace}
        )
        if not serializer.is_valid():
            no_account = any(
                error.code == NO_ACCOUNT for error in serializer.errors.get("email", [])
            )
            return Response(
                {**serializer.errors, **({"noAccount": True} if no_account else {})}, 400
            )
        role = serializer.validated_data["role"]
        member, created = WorkspaceMember.objects.get_or_create(
            workspace=workspace, user=serializer.validated_data["email"], defaults={"role": role}
        )
        changed = not created and member.role != role
        if changed:
            member.role = role
            member.save(update_fields=["role"])
            notify_access_changed(workspace.pk, member.user_id)
        if created or changed:
            notify_document_list_changed({workspace.owner_id, member.user_id})
        return Response(NotebookMemberSerializer(member).data)


@method_decorator(never_cache, name="dispatch")
class WorkspaceLinkView(WorkspacesView):
    lookup_url_kwarg = "notebook_id"
    serializer_class = SetNotebookLinkSerializer

    def owned(self):
        workspace = self.get_object()
        if workspace.owner_id != self.request.user.pk:
            raise exceptions.PermissionDenied("Only the notebook's owner sets its link.")
        if workspace.role != OWNER:
            raise exceptions.PermissionDenied(APPS_CAN_VIEW)
        return workspace

    def replace_key(self, workspace, key):
        revoked = bool(workspace.link_key)
        workspace.link_key = key
        workspace.save(update_fields=["link_key"])
        if revoked:
            notify_link_changed(workspace.pk)
        notify_document_list_changed({workspace.owner_id})

    @extend_schema(responses={200: NotebookLinkSerializer})
    def put(self, request, *args, **kwargs):
        """Set the link's role; turning it on issues a new key."""
        workspace = self.owned()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        viewable = serializer.validated_data["role"] == CAN_VIEW
        if viewable != bool(workspace.link_key):
            self.replace_key(workspace, link_key() if viewable else "")
        return Response(NotebookLinkSerializer(workspace).data)

    @extend_schema(request=None, responses={200: NotebookLinkSerializer})
    def post(self, request, *args, **kwargs):
        """Reset the link: issue a new key, so the old one opens nothing."""
        workspace = self.owned()
        if not workspace.link_key:
            raise exceptions.ValidationError("The link has No access.")
        self.replace_key(workspace, link_key())
        return Response(NotebookLinkSerializer(workspace).data)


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
        workspace = opened_by_link(notebook_id, request.headers.get(LINK_KEY_HEADER, ""))
        if workspace is None:
            raise exceptions.NotFound()
        return Response(self.get_serializer(workspace).data)
