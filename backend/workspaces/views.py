from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from documents.notices import notify_document_list_changed
from documents.serializers import ShareDocumentErrorSerializer
from drf_spectacular.utils import OpenApiResponse, extend_schema
from notes.views import CanUseWorkspaces
from rest_framework import exceptions, generics, permissions
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from .models import Workspace, WorkspaceMember
from .serializers import (
    ShareWorkspaceSerializer,
    WorkspaceMemberSerializer,
    WorkspaceSharingSerializer,
)


class WorkspacesView(generics.GenericAPIView):
    permission_classes = [permissions.IsAuthenticated, CanUseWorkspaces]

    # Other users' workspaces are missing, as note operations refuse them.
    def get_queryset(self):
        return Workspace.objects.accessible_to(self.request.user)


@method_decorator(never_cache, name="dispatch")
class WorkspaceSharingListView(generics.ListAPIView, WorkspacesView):
    serializer_class = WorkspaceSharingSerializer

    def get_queryset(self):
        return super().get_queryset().select_related("owner").prefetch_related("members__user")


@method_decorator(never_cache, name="dispatch")
class WorkspaceShareView(WorkspacesView):
    lookup_url_kwarg = "workspace_id"
    serializer_class = ShareWorkspaceSerializer
    # Each attempt reveals whether an address has an account on this server.
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "workspace_member"

    @extend_schema(
        responses={
            200: WorkspaceMemberSerializer,
            400: ShareDocumentErrorSerializer,
            429: OpenApiResponse(description="Too many additions; retry after Retry-After."),
        }
    )
    def post(self, request, *args, **kwargs):
        workspace = self.get_object()
        if workspace.owner_id != request.user.pk:
            raise exceptions.PermissionDenied("Only the workspace's owner adds members.")
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        member, created = WorkspaceMember.objects.get_or_create(
            workspace=workspace, user=serializer.validated_data["email"]
        )
        if created:
            notify_document_list_changed({workspace.owner_id, member.user_id})
        return Response(WorkspaceMemberSerializer(member).data)
