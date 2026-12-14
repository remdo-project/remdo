from django.contrib.auth import get_user_model
from rest_framework import serializers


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
