from django.contrib.auth import get_user_model
from rest_framework import serializers


class ShareDocumentErrorSerializer(serializers.Serializer):
    email = serializers.ListField(child=serializers.CharField(), required=False)
    noAccount = serializers.BooleanField(
        required=False, help_text="Whether the rejection is that no account uses the address."
    )


class DocumentContactSerializer(serializers.Serializer):
    userId = serializers.CharField(source="pk", read_only=True)
    email = serializers.EmailField(read_only=True)
    name = serializers.CharField(source="get_full_name", read_only=True)


class CurrentUserSerializer(serializers.ModelSerializer):
    userId = serializers.CharField(source="pk", read_only=True)

    class Meta:
        model = get_user_model()
        fields = ["userId"]


class ConfigSerializer(serializers.Serializer):
    buildRevision = serializers.CharField(allow_blank=True)
    csrfCookieName = serializers.CharField()
    csrfToken = serializers.CharField()
    errorReportingDsn = serializers.CharField(allow_blank=True)


class HealthSerializer(serializers.Serializer):
    ok = serializers.BooleanField()
