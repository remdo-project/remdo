"""The text format's reader and writer as pure calls, so the editor's Markdown source pane shares
Python's reading and spelling instead of keeping its own (docs/format.md)."""

from django.utils.decorators import method_decorator
from django.views.decorators.cache import never_cache
from drf_spectacular.utils import extend_schema
from notes.views import CanUseWorkspaces
from rest_framework import permissions, serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from . import text_format
from .models import FILE_MAX_BYTES


class ReadRequestSerializer(serializers.Serializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)


class WriteRequestSerializer(serializers.Serializer):
    tree = serializers.JSONField()
    source = serializers.CharField(allow_blank=True, trim_whitespace=False, required=False)


class ReadingSerializer(serializers.Serializer):
    tree = serializers.JSONField()
    lines = serializers.ListField(child=serializers.IntegerField(allow_null=True))


class WritingSerializer(ReadingSerializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)


def first_lines(document):
    """Each note's first line, in document order, or None for a body sharing its marker's line."""
    result = []

    def walk(notes):
        for note in notes:
            if note.line is not None:
                result.append(note.line)
            else:
                result.append(note.span[0] if note.span is not None else None)
            walk(note.children)

    walk(document.children)
    return result


def reading(text):
    document = text_format.read(text)
    return {"tree": text_format.to_json(document), "lines": first_lines(document)}


def too_large(text):
    return len(text.encode()) > FILE_MAX_BYTES


@method_decorator(never_cache, name="dispatch")
class TextFormatView(APIView):
    permission_classes = [permissions.IsAuthenticated, CanUseWorkspaces]


class ReadView(TextFormatView):
    @extend_schema(request=ReadRequestSerializer, responses={200: ReadingSerializer})
    def post(self, request):
        data = ReadRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        text = data.validated_data["text"]
        if too_large(text):
            raise serializers.ValidationError({"text": "Over the file limit."})
        return Response(reading(text))


class WriteView(TextFormatView):
    @extend_schema(request=WriteRequestSerializer, responses={200: WritingSerializer})
    def post(self, request):
        data = WriteRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        source = data.validated_data.get("source")
        if source is not None and too_large(source):
            raise serializers.ValidationError({"source": "Over the file limit."})
        try:
            document = text_format.from_json(data.validated_data["tree"])
        except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        text = text_format.write(document, source)
        if too_large(text):
            raise serializers.ValidationError({"tree": "Over the file limit."})
        return Response({"text": text, **reading(text)})
