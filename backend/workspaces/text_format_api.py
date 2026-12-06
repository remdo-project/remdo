"""The text format's reader and writer as pure calls, so the editor's Markdown source pane shares
Python's reading and spelling instead of keeping its own (docs/format.md)."""

from drf_spectacular.utils import extend_schema
from notes.views import NotesView
from rest_framework import serializers
from rest_framework.response import Response

from . import outline_tree, text_format
from .models import FILE_MAX_BYTES


class ReadRequestSerializer(serializers.Serializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)


class WriteRequestSerializer(serializers.Serializer):
    tree = serializers.JSONField()
    source = serializers.CharField(allow_blank=True, trim_whitespace=False, required=False)


class ReadingSerializer(serializers.Serializer):
    tree = serializers.JSONField()


class WritingSerializer(serializers.Serializer):
    text = serializers.CharField(allow_blank=True, trim_whitespace=False)
    faithful = serializers.BooleanField(help_text="Whether the text reads back as the tree.")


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


def markup(document, kept_lines=0):
    """A generous bound on the indentation and list markers writing `document` adds to its text,
    which grows with the square of its depth and with the width of its list numbers, so a small
    tree can't make a huge text: each line's marker, and each level of its indent, as wide as the
    widest marker the tree's numbers could take. `kept_lines`, the lines of a source whose spelling
    the writer keeps, each count as indented to the deepest note, so a small source can't either."""
    levels = 0
    widest = 1
    deepest = 0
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
        deepest = max(deepest, depth)
        stack.extend((child, depth + 1, len(note.children)) for child in note.children)
    return (levels + kept_lines * (deepest + 1)) * max(4, widest + 2)


def outline_notes(notes):
    for note in notes:
        if note["kind"] == "outline":
            yield note
            yield from outline_notes(note["children"])


def respelled(tree):
    """`tree` with each note's text as the format reads it back, so text it can't spell exactly,
    such as a trailing space, still reads as the note's, or None if the text doesn't read back as
    one note each."""
    notes = list(outline_notes(tree["children"]))
    flat = {
        "id": None,
        "children": [
            {
                **note,
                "marker": {"kind": "bullet"},
                "checkbox": None,
                "name": None,
                "id": None,
                "children": [],
            }
            for note in notes
        ],
    }
    back = text_format.to_json(text_format.read(text_format.write(text_format.from_json(flat))))
    if len(back["children"]) != len(notes) or any(
        note["kind"] != "outline" for note in back["children"]
    ):
        return None
    reads = iter(back["children"])

    def copy(note):
        if note["kind"] != "outline":
            [body] = text_format.to_json(text_format.from_json({"id": None, "children": [note]}))[
                "children"
            ]
            # A body with no text left is written as nothing.
            return body if body["blocks"] else None
        # In document order, as outline_notes lists them: a note's text before its children's.
        return {
            **note,
            "runs": next(reads)["runs"],
            "children": copied(note["children"]),
        }

    def copied(notes):
        return [note for note in map(copy, notes) if note is not None]

    return {**tree, "children": copied(tree["children"])}


class ReadView(NotesView):
    @extend_schema(request=ReadRequestSerializer, responses={200: ReadingSerializer})
    def post(self, request):
        data = ReadRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        text = data.validated_data["text"]
        if too_large(text):
            raise serializers.ValidationError({"text": "Over the file limit."})
        document = text_format.read(text)
        return Response({"tree": text_format.to_json(document)})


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
            added = markup(document, 0 if source is None else source.count("\n") + 1)
        except (KeyError, TypeError, ValueError, AttributeError, RecursionError) as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        if added > FILE_MAX_BYTES:
            raise serializers.ValidationError({"tree": "Over the file limit."})
        try:
            text = text_format.write(document, source)
        except RecursionError as error:
            raise serializers.ValidationError({"tree": "Nested too deep to write."}) from error
        except TypeError as error:
            raise serializers.ValidationError({"tree": "Not an outline tree."}) from error
        if too_large(text):
            raise serializers.ValidationError({"tree": "Over the file limit."})
        back = text_format.to_json(text_format.read(text))
        faithful = outline_tree.same(back, tree) or outline_tree.same(back, respelled(tree))
        return Response({"text": text, "faithful": faithful})
