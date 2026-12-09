from allauth.core import ratelimit
from django.contrib.auth import get_user_model
from documents.serializers import DocumentContactSerializer
from drf_spectacular.utils import extend_schema_field
from rest_framework import exceptions, serializers

from .models import CAN_EDIT, MEMBER_ROLES, NOTEBOOK_ROLES, Workspace, WorkspaceMember


class NotebookMemberSerializer(serializers.ModelSerializer):
    notebookId = serializers.CharField(source="workspace_id", read_only=True)
    memberUserId = serializers.CharField(source="user_id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.get_full_name", read_only=True)

    class Meta:
        model = WorkspaceMember
        fields = ["notebookId", "memberUserId", "email", "name", "role"]
        read_only_fields = ["role"]


class NotebookSharingSerializer(serializers.ModelSerializer):
    sharedBy = serializers.SerializerMethodField(method_name="get_shared_by", allow_null=True)
    role = serializers.ChoiceField(NOTEBOOK_ROLES, read_only=True, help_text="The caller's role.")
    members = serializers.SerializerMethodField()

    @extend_schema_field(DocumentContactSerializer(allow_null=True))
    def get_shared_by(self, workspace):
        if workspace.owner_id == self.context["request"].user.pk:
            return None
        return DocumentContactSerializer(workspace.owner).data

    @extend_schema_field(NotebookMemberSerializer(many=True))
    def get_members(self, workspace):
        if workspace.owner_id != self.context["request"].user.pk:
            return []
        return NotebookMemberSerializer(workspace.members.all(), many=True).data

    class Meta:
        model = Workspace
        fields = ["id", "sharedBy", "role", "members"]


class ShareNotebookSerializer(serializers.Serializer):
    email = serializers.EmailField()
    role = serializers.ChoiceField(MEMBER_ROLES, default=CAN_EDIT)

    def validate_email(self, value):
        member = (
            self.context["workspace"]
            .members.filter(user__email=value.lower())
            .select_related("user")
            .first()
        )
        if member:
            return member.user
        # Each lookup reveals whether an address has an account on this server.
        if not ratelimit.consume(self.context["request"], action="share_lookup"):
            raise exceptions.Throttled()
        try:
            user = get_user_model().objects.get(email=value.lower())
        except get_user_model().DoesNotExist:
            raise serializers.ValidationError("No account with this email exists on this server.")
        if user.pk == self.context["request"].user.pk:
            raise serializers.ValidationError("You already own this notebook.")
        return user
