"""The text format's reader and writer as pure calls, so the editor's Markdown source pane shares
Python's reading and spelling instead of keeping its own (docs/format.md)."""

from drf_spectacular.utils import extend_schema
from notes.views import NotesView
from rest_framework import serializers
from rest_framework.response import Response

from . import text_format
from .models import FILE_MAX_BYTES


class ReadRequestSerializer(serializers.Serializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)


class WriteRequestSerializer(serializers.Serializer):
    tree = serializers.JSONField()
    source = serializers.CharField(allow_blank=True, trim_whitespace=False, required=False)


class LinesSerializer(serializers.Serializer):
    lines = serializers.ListField(child=serializers.IntegerField(allow_null=True))


class ReadingSerializer(LinesSerializer):
    tree = serializers.JSONField()


class WritingSerializer(LinesSerializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)


def first_lines(document):
    """Each note's first line, in document order, or None for a note starting on an earlier
    note's line, as a child or body on its parent's marker line does."""
    result = []
    seen = set()

    def walk(notes):
        for note in notes:
            line = note.line if note.line is not None else note.span and note.span[0]
            result.append(None if line in seen else line)
            seen.add(line)
            walk(note.children)

    walk(document.children)
    return result


def too_large(text):
    return len(text.encode()) > FILE_MAX_BYTES


# CommonMark reads at most nine digits as a list item's number.
MAX_LIST_NUMBER = 999_999_999
MAX_HEADING_LEVEL = 6
# The reader's nesting limit counts a list and its item apart, and drops the text of the two
# deepest levels it reaches.
MAX_DEPTH = text_format.MAX_NESTING // 2 - 2


def readable(marker, siblings):
    """Whether the text format reads back the marker it writes for `marker` on a note among
    `siblings` notes, which the writer numbers upward from a list's start."""
    kind, *value = marker
    if kind == "heading":
        return type(value[0]) is int and 1 <= value[0] <= MAX_HEADING_LEVEL
    if kind == "number":
        start = value[0]
        return start is None or (
            type(start) is int and 0 <= start <= MAX_LIST_NUMBER - siblings + 1
        )
    return True


def line_breaks(value):
    """The line breaks in every string `value` holds, each a line the writer indents."""
    if isinstance(value, str):
        return value.count("\n")
    if isinstance(value, list | tuple):
        return sum(line_breaks(item) for item in value)
    if isinstance(value, text_format.Run):
        return line_breaks(list(vars(value).values()))
    return 0


def indentation(document):
    """A bound on the indentation writing `document` takes, which grows with the square of its
    depth, so a small tree can't make a huge text; or None for a tree nested deeper, or with a
    marker, past what the text format reads."""
    total = 0
    stack = [(note, 0, 0, len(document.children)) for note in document.children]
    while stack:
        note, depth, indent, siblings = stack.pop()
        outline = note.kind == "outline"
        if depth > MAX_DEPTH or (outline and not readable(note.marker, siblings)):
            return None
        number = note.marker[1] if outline and note.marker[0] == "number" else None
        lines = 1 + len(note.source) + line_breaks([note.name, note.id, note.source, note.runs])
        total += indent * lines
        width = max(4, len(f"{number + siblings - 1}. ")) if number is not None else 4
        children = len(note.children)
        stack.extend((child, depth + 1, indent + width, children) for child in note.children)
    return total


# What reading a tree whose fields have the wrong shapes or types raises.
MALFORMED = (KeyError, TypeError, ValueError, AttributeError, RecursionError)


class ReadView(NotesView):
    @extend_schema(request=ReadRequestSerializer, responses={200: ReadingSerializer})
    def post(self, request):
        data = ReadRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        text = data.validated_data["text"]
        if too_large(text):
            raise serializers.ValidationError({"text": "Over the file limit."})
        document = text_format.read(text)
        return Response({"tree": text_format.to_json(document), "lines": first_lines(document)})


class WriteView(NotesView):
    @extend_schema(request=WriteRequestSerializer, responses={200: WritingSerializer})
    def post(self, request):
        data = WriteRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        source = data.validated_data.get("source")
        if source is not None and too_large(source):
            raise serializers.ValidationError({"source": "Over the file limit."})
        try:
            document = text_format.from_json(data.validated_data["tree"])
            indent = indentation(document)
        except MALFORMED as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        if indent is None:
            raise serializers.ValidationError(
                {"tree": "Nested or marked past what the text format reads."}
            )
        if indent > FILE_MAX_BYTES:
            raise serializers.ValidationError({"tree": "Over the file limit."})
        try:
            text = text_format.write(document, source)
        except MALFORMED as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        if too_large(text):
            raise serializers.ValidationError({"tree": "Over the file limit."})
        return Response({"text": text, "lines": first_lines(text_format.read(text))})
