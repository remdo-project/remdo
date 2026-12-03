from allauth.core import ratelimit
from django.contrib.auth import get_user_model
from drf_spectacular.utils import extend_schema_field
from notes.service import can_use_workspaces
from rest_framework import exceptions, serializers

from .models import DOCUMENT_TITLE_MAX_LENGTH, Document, DocumentGrant


class DocumentAccessSerializer(serializers.ModelSerializer):
    documentId = serializers.CharField(source="document_id", read_only=True)
    granteeUserId = serializers.CharField(source="user_id", read_only=True)
    email = serializers.EmailField(source="user.email", read_only=True)
    name = serializers.CharField(source="user.get_full_name", read_only=True)

    class Meta:
        model = DocumentGrant
        fields = ["documentId", "granteeUserId", "email", "name"]


class ShareDocumentSerializer(serializers.Serializer):
    email = serializers.EmailField()
    owned_message = "You already own this document."

    def validate_email(self, value):
        # Each lookup reveals whether an address has an account on this server.
        if not ratelimit.consume(self.context["request"], action="share_lookup"):
            raise exceptions.Throttled()
        try:
            user = get_user_model().objects.get(email=value.lower())
        except get_user_model().DoesNotExist:
            raise serializers.ValidationError("No account with this email exists on this server.")
        if user.pk == self.context["request"].user.pk:
            raise serializers.ValidationError(self.owned_message)
        return user


class ShareDocumentErrorSerializer(serializers.Serializer):
    email = serializers.ListField(child=serializers.CharField(), required=False)


class DocumentContactSerializer(serializers.Serializer):
    userId = serializers.CharField(source="pk", read_only=True)
    email = serializers.EmailField(read_only=True)
    name = serializers.CharField(source="get_full_name", read_only=True)


class DocumentSerializer(serializers.ModelSerializer):
    shareable = serializers.SerializerMethodField()
    deletable = serializers.SerializerMethodField()
    access = serializers.SerializerMethodField()
    sharedBy = serializers.SerializerMethodField(method_name="get_shared_by", allow_null=True)

    @extend_schema_field(DocumentContactSerializer(allow_null=True))
    def get_shared_by(self, document):
        if document.owner_id == self.context["request"].user.pk:
            return None
        return DocumentContactSerializer(document.owner).data

    @extend_schema_field(DocumentAccessSerializer(many=True))
    def get_access(self, document):
        if document.owner_id != self.context["request"].user.pk:
            return []
        return DocumentAccessSerializer(document.grants.all(), many=True).data

    def get_shareable(self, document) -> bool:
        return document.owner_id == self.context["request"].user.pk

    def get_deletable(self, document) -> bool:
        return document.owner_id == self.context["request"].user.pk

    class Meta:
        model = Document
        fields = ["id", "title", "shareable", "deletable", "access", "sharedBy"]
        read_only_fields = ["id"]
        extra_kwargs = {"title": {"default": "", "trim_whitespace": False}}


class RenameDocumentSerializer(serializers.ModelSerializer):
    # The model allows a blank title so creation can default it; renaming
    # requires a name, so the field is redeclared rather than relaxed.
    title = serializers.CharField(allow_blank=False, max_length=DOCUMENT_TITLE_MAX_LENGTH)

    class Meta:
        model = Document
        fields = ["id", "title"]


class CurrentUserSerializer(serializers.ModelSerializer):
    userId = serializers.CharField(source="pk", read_only=True)
    canUseWorkspaces = serializers.SerializerMethodField(method_name="get_can_use_workspaces")

    class Meta:
        model = get_user_model()
        fields = ["userId", "canUseWorkspaces"]

    def get_can_use_workspaces(self, user) -> bool:
        return can_use_workspaces(user)


class ConfigSerializer(serializers.Serializer):
    buildRevision = serializers.CharField(allow_blank=True)
    csrfCookieName = serializers.CharField()
    csrfToken = serializers.CharField()
    errorReportingDsn = serializers.CharField(allow_blank=True)


class HealthSerializer(serializers.Serializer):
    ok = serializers.BooleanField()
