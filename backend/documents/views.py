from django.conf import settings
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import generics, permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Document, DocumentGrant
from .notices import document_audience, notify_document_list_changed
from .operations import create_document, rename_document
from .serializers import (
    ConfigSerializer,
    CurrentUserSerializer,
    DocumentAccessSerializer,
    DocumentSerializer,
    HealthSerializer,
    RenameDocumentSerializer,
    ShareDocumentErrorSerializer,
    ShareDocumentSerializer,
)


class IsDocumentOwner(permissions.BasePermission):
    message = "Document access denied."

    def has_object_permission(self, request, view, document):
        return document.owner_id == request.user.pk


@method_decorator(never_cache, name="dispatch")
class CurrentUserView(generics.RetrieveAPIView):
    serializer_class = CurrentUserSerializer

    def get_object(self):
        return self.request.user


@method_decorator(never_cache, name="dispatch")
class DocumentListCreateView(generics.ListCreateAPIView):
    serializer_class = DocumentSerializer

    def get_queryset(self):
        return (
            Document.objects.accessible_to(self.request.user)
            .select_related("owner")
            .prefetch_related("grants__user")
        )

    def perform_create(self, serializer):
        create_document(serializer, self.request.user)


@method_decorator(never_cache, name="dispatch")
class DocumentView(generics.UpdateAPIView, generics.DestroyAPIView):
    # Rename submits a complete name, so the partial-update verb stays off.
    http_method_names = ["put", "delete"]
    serializer_class = RenameDocumentSerializer
    lookup_url_kwarg = "document_id"

    def get_queryset(self):
        return Document.objects.accessible_to(self.request.user)

    def get_permissions(self):
        if self.request.method == "DELETE":
            return [*super().get_permissions(), IsDocumentOwner()]
        return super().get_permissions()

    def perform_update(self, serializer):
        rename_document(serializer)

    def perform_destroy(self, document):
        audience = document_audience(document)
        document.delete()
        notify_document_list_changed(audience)


@method_decorator(never_cache, name="dispatch")
class DocumentShareView(generics.GenericAPIView):
    queryset = Document.objects.all()
    lookup_url_kwarg = "document_id"
    permission_classes = [permissions.IsAuthenticated, IsDocumentOwner]
    serializer_class = ShareDocumentSerializer

    @extend_schema(
        responses={
            200: DocumentAccessSerializer,
            400: ShareDocumentErrorSerializer,
            429: OpenApiResponse(description="Too many lookups; retry after Retry-After."),
        }
    )
    def post(self, request, *args, **kwargs):
        document = self.get_object()
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        grant, created = DocumentGrant.objects.get_or_create(
            document=document, user=serializer.validated_data["email"]
        )
        if created:
            notify_document_list_changed({document.owner_id, grant.user_id})
        return Response(DocumentAccessSerializer(grant).data)


class HealthView(APIView):
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses=HealthSerializer)
    def get(self, request):
        # Readiness includes a migrated database.
        Document.objects.exists()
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
