from allauth.core import ratelimit
from django.contrib.auth import get_user_model
from documents.serializers import DocumentContactSerializer
from drf_spectacular.utils import extend_schema_field
from rest_framework import exceptions, serializers

from .models import Workspace, WorkspaceMember


class WorkspaceMemberSerializer(serializers.ModelSerializer):
    workspaceId = serializers.CharField(source="workspace_id", read_only=True)
    memberUserId = serializers.CharField(source="user_id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.get_full_name", read_only=True)

    class Meta:
        model = WorkspaceMember
        fields = ["workspaceId", "memberUserId", "email", "name"]


class WorkspaceSharingSerializer(serializers.ModelSerializer):
    sharedBy = serializers.SerializerMethodField(method_name="get_shared_by", allow_null=True)
    members = serializers.SerializerMethodField()

    @extend_schema_field(DocumentContactSerializer(allow_null=True))
    def get_shared_by(self, workspace):
        if workspace.owner_id == self.context["request"].user.pk:
            return None
        return DocumentContactSerializer(workspace.owner).data

    @extend_schema_field(WorkspaceMemberSerializer(many=True))
    def get_members(self, workspace):
        if workspace.owner_id != self.context["request"].user.pk:
            return []
        return WorkspaceMemberSerializer(workspace.members.all(), many=True).data

    class Meta:
        model = Workspace
        fields = ["id", "sharedBy", "members"]


class ShareWorkspaceSerializer(serializers.Serializer):
    email = serializers.EmailField()

    def validate_email(self, value):
        # Each lookup reveals whether an address has an account on this server.
        if not ratelimit.consume(self.context["request"], action="share_lookup"):
            raise exceptions.Throttled()
        try:
            user = get_user_model().objects.get(email=value.lower())
        except get_user_model().DoesNotExist:
            raise serializers.ValidationError("No account with this email exists on this server.")
        if user.pk == self.context["request"].user.pk:
            raise serializers.ValidationError("You already own this workspace.")
        return user
