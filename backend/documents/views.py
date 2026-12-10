from django.conf import settings
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import extend_schema
from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView
from workspaces.models import Workspace

from .serializers import ConfigSerializer, CurrentUserSerializer, HealthSerializer


@method_decorator(never_cache, name="dispatch")
class CurrentUserView(generics.RetrieveAPIView):
    serializer_class = CurrentUserSerializer

    def get_object(self):
        return self.request.user


class HealthView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses=HealthSerializer)
    def get(self, request):
        # Readiness includes a migrated database.
        Workspace.objects.exists()
        return Response({"ok": True})


@method_decorator(never_cache, name="dispatch")
class ConfigView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses=ConfigSerializer)
    def get(self, request):
        return Response(
            {
                "csrfCookieName": settings.CSRF_COOKIE_NAME,
                "buildRevision": settings.BUILD_REVISION,
                "csrfToken": get_token(request),
                "errorReportingDsn": settings.SENTRY_DSN,
            }
        )
