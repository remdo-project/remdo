from allauth.core import ratelimit
from django.contrib.auth import get_user_model
from drf_spectacular.utils import extend_schema_field
from rest_framework import exceptions, serializers

from .models import (
    CAN_EDIT,
    LINK_ROLES,
    MEMBER_ROLES,
    NOTEBOOK_ROLES,
    OWNER,
    Workspace,
    WorkspaceMember,
)

NO_ACCOUNT = "no_account"


class ShareDocumentErrorSerializer(serializers.Serializer):
    email = serializers.ListField(child=serializers.CharField(), required=False)
    noAccount = serializers.BooleanField(
        required=False, help_text="Whether the rejection is that no account uses the address."
    )


class DocumentContactSerializer(serializers.Serializer):
    userId = serializers.CharField(source="pk", read_only=True)
    email = serializers.EmailField(read_only=True)
    name = serializers.CharField(source="get_full_name", read_only=True)


class NotebookMemberSerializer(serializers.ModelSerializer):
    notebookId = serializers.CharField(source="workspace_id", read_only=True)
    memberUserId = serializers.CharField(source="user_id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.get_full_name", read_only=True)

    class Meta:
        model = WorkspaceMember
        fields = ["notebookId", "memberUserId", "email", "name", "role"]
        read_only_fields = ["role"]


class NotebookLinkSerializer(serializers.Serializer):
    role = serializers.ChoiceField(LINK_ROLES, source="link_role", read_only=True)
    key = serializers.SerializerMethodField()

    def get_key(self, workspace) -> str | None:
        return workspace.link_key or None


class SetNotebookLinkSerializer(serializers.Serializer):
    role = serializers.ChoiceField(LINK_ROLES)


class LinkedNotebookSerializer(serializers.ModelSerializer):
    sharedBy = serializers.CharField(
        source="owner.get_full_name", read_only=True, help_text="The owner's display name, if any."
    )

    class Meta:
        model = Workspace
        fields = ["id", "name", "sharedBy"]


class NotebookSharingSerializer(serializers.ModelSerializer):
    sharedBy = serializers.SerializerMethodField(method_name="get_shared_by", allow_null=True)
    role = serializers.ChoiceField(NOTEBOOK_ROLES, read_only=True, help_text="The caller's role.")
    members = serializers.SerializerMethodField()
    link = serializers.SerializerMethodField()

    @extend_schema_field(DocumentContactSerializer(allow_null=True))
    def get_shared_by(self, workspace):
        if workspace.owner_id == self.context["request"].user.pk:
            return None
        return DocumentContactSerializer(workspace.owner).data

    @extend_schema_field(NotebookMemberSerializer(many=True))
    def get_members(self, workspace):
        if workspace.role != OWNER:
            return []
        return NotebookMemberSerializer(workspace.members.all(), many=True).data

    @extend_schema_field(NotebookLinkSerializer(allow_null=True))
    def get_link(self, workspace):
        if workspace.role != OWNER:
            return None
        return NotebookLinkSerializer(workspace).data

    class Meta:
        model = Workspace
        fields = ["id", "sharedBy", "role", "members", "link"]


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
            raise serializers.ValidationError("No account uses this address.", code=NO_ACCOUNT)
        if user.pk == self.context["request"].user.pk:
            raise serializers.ValidationError("You already own this notebook.")
        return user
