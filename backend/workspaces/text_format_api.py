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
    faithful = serializers.BooleanField(help_text="Whether the text reads back as the tree.")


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


def line_breaks(value):
    """The line breaks `value` holds, in its strings and as break runs, each a line the writer
    indents."""
    if isinstance(value, str):
        return value.count("\n")
    if isinstance(value, list | tuple):
        return sum(line_breaks(item) for item in value)
    if isinstance(value, text_format.Run):
        return (value.kind == "break") + line_breaks(list(vars(value).values()))
    if value is None:
        return 0
    raise TypeError(f"{value!r} isn't text")


def markup(document):
    """A generous bound on the indentation and list markers writing `document` adds to its text,
    which grows with the square of its depth and with the width of its list numbers, so a small
    tree can't make a huge text: each line's marker, and each level of its indent, as wide as the
    widest marker the tree's numbers could take."""
    levels = 0
    widest = 1
    stack = [(note, 0, len(document.children)) for note in document.children]
    while stack:
        note, depth, siblings = stack.pop()
        value = note.marker[1] if note.kind == "outline" and len(note.marker) > 1 else None
        if value is not None and type(value) is not int:
            raise TypeError(f"{value!r} isn't a marker's number")
        # The writer spells a heading's level out in full.
        if note.kind == "outline" and note.marker[0] == "heading" and not 1 <= value <= 6:
            raise ValueError(f"{value} isn't a heading level")
        if note.kind == "outline" and note.marker[0] == "number":
            widest = max(widest, len(str((value or 0) + siblings)))
        lines = 1 + len(note.source) + line_breaks([note.name, note.id, note.source, note.runs])
        levels += (depth + 1) * lines
        stack.extend((child, depth + 1, len(note.children)) for child in note.children)
    return levels * max(4, widest + 2)


def without_cache_ids(value):
    if isinstance(value, dict):
        return {key: without_cache_ids(item) for key, item in value.items() if key != "cacheId"}
    if isinstance(value, list):
        return [without_cache_ids(item) for item in value]
    return value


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
        tree = data.validated_data["tree"]
        try:
            document = text_format.from_json(tree)
            added = markup(document)
        except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        if added > FILE_MAX_BYTES:
            raise serializers.ValidationError({"tree": "Over the file limit."})
        try:
            text = text_format.write(document, source)
        except RecursionError as error:
            raise serializers.ValidationError({"tree": "Nested too deep to write."}) from error
        if too_large(text):
            raise serializers.ValidationError({"tree": "Over the file limit."})
        reading = text_format.read(text)
        faithful = without_cache_ids(text_format.to_json(reading)) == without_cache_ids(tree)
        return Response({"text": text, "lines": first_lines(reading), "faithful": faithful})
