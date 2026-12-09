from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from documents.notices import notify_access_changed, notify_document_list_changed
from documents.serializers import ShareDocumentErrorSerializer
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import exceptions, generics, permissions
from rest_framework.response import Response

from .models import OWNER, Workspace, WorkspaceMember
from .serializers import (
    NotebookMemberSerializer,
    NotebookSharingSerializer,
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
        serializer.is_valid(raise_exception=True)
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
