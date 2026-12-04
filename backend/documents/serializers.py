from allauth.core import ratelimit
from django.contrib.auth import get_user_model
from rest_framework import exceptions, serializers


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
