from drf_spectacular.utils import PolymorphicProxySerializer, extend_schema_field
from rest_framework import serializers

from .core import LIST_TYPES, OPERATIONS

MARKER_KINDS = ["bullet", "number", "heading"]


def versions(**kwargs):
    return serializers.DictField(child=serializers.CharField(allow_null=True), **kwargs)


@extend_schema_field({"type": "array", "items": {"$ref": "#/components/schemas/Note"}})
class NoteChildrenField(serializers.ListField):
    pass


class NoteMarkerSerializer(serializers.Serializer):
    kind = serializers.ChoiceField(MARKER_KINDS)
    number = serializers.IntegerField(allow_null=True)
    headingLevel = serializers.IntegerField(allow_null=True)
    checkbox = serializers.BooleanField()


class NoteBaseSerializer(serializers.Serializer):
    ref = serializers.CharField()
    kind = serializers.CharField()
    text = serializers.CharField(allow_blank=True)
    operations = serializers.ListField(child=serializers.CharField())
    hasChildren = serializers.BooleanField(required=False)
    children = NoteChildrenField(required=False)


class QueryStartMixin(serializers.Serializer):
    moreMatches = serializers.BooleanField(required=False)


class AccountNoteSerializer(QueryStartMixin, NoteBaseSerializer):
    pass


class NotebookItemSerializer(NoteBaseSerializer):
    version = serializers.CharField(allow_null=True)


class NotebookNoteSerializer(QueryStartMixin, NotebookItemSerializer):
    matched = serializers.BooleanField(required=False)


class FolderNoteSerializer(QueryStartMixin, NotebookItemSerializer):
    pass


class FileNoteSerializer(NotebookItemSerializer):
    content = serializers.CharField(allow_blank=True, required=False)
    contentEncoding = serializers.ChoiceField(["utf8", "base64"], required=False)


class DocumentNoteSerializer(QueryStartMixin, FileNoteSerializer):
    outlineChildCount = serializers.IntegerField(required=False)


class OutlineNoteSerializer(NotebookItemSerializer):
    marker = NoteMarkerSerializer()
    checked = serializers.BooleanField()
    name = serializers.CharField(allow_null=True, required=False)
    runs = serializers.ListField(child=serializers.JSONField(), required=False)
    matched = serializers.BooleanField(required=False)
    outlineChildCount = serializers.IntegerField(required=False)


class BodyNoteSerializer(NotebookItemSerializer):
    blocks = serializers.ListField(
        child=serializers.ListField(child=serializers.JSONField()), required=False
    )


NOTE_SHAPES = {
    "account": AccountNoteSerializer,
    "notebook": NotebookNoteSerializer,
    "folder": FolderNoteSerializer,
    "file": FileNoteSerializer,
    "document": DocumentNoteSerializer,
    "outlineNote": OutlineNoteSerializer,
    "body": BodyNoteSerializer,
}
NoteSerializer = PolymorphicProxySerializer(
    component_name="Note",
    serializers={kind: shape() for kind, shape in NOTE_SHAPES.items()},
    resource_type_field_name="kind",
)


class ReadQuerySerializer(serializers.Serializer):
    depth = serializers.IntegerField(min_value=0, max_value=100, required=False)
    content = serializers.BooleanField(default=False)
    runs = serializers.BooleanField(default=False)
    query = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False)
    exclude = serializers.CharField(required=False)
    limit = serializers.IntegerField(min_value=1, max_value=50, required=False)
    childLimit = serializers.IntegerField(min_value=0, max_value=10, required=False)


class ReplacementSerializer(serializers.Serializer):
    old = serializers.CharField(allow_blank=True, trim_whitespace=False)
    new = serializers.CharField(allow_blank=True, trim_whitespace=False)


class OperationSerializer(serializers.Serializer):
    op = serializers.ChoiceField(list(OPERATIONS))
    target = serializers.CharField(required=False)
    parent = serializers.CharField(required=False)
    kind = serializers.CharField(required=False)
    text = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False)
    markdown = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False)
    content = serializers.CharField(required=False, allow_blank=True, trim_whitespace=False)
    contentEncoding = serializers.ChoiceField(["utf8", "base64"], required=False)
    replacements = ReplacementSerializer(many=True, required=False)
    withChildren = serializers.BooleanField(required=False)
    position = serializers.ChoiceField(["first", "last", "before", "after"], required=False)
    sibling = serializers.CharField(required=False)
    through = serializers.CharField(required=False)
    listType = serializers.ChoiceField(list(LIST_TYPES), required=False)
    checked = serializers.BooleanField(required=False)


class CallSerializer(serializers.Serializer):
    operations = OperationSerializer(many=True, allow_empty=False)
    expected = versions(required=False, default=dict)
    dryRun = serializers.BooleanField(default=False)


class ChangeSerializer(serializers.Serializer):
    ref = serializers.CharField()
    change = serializers.ChoiceField(["added", "changed", "deleted", "renamed"])
    version = serializers.CharField(allow_null=True, required=False)
    text = serializers.CharField(required=False)
    diff = serializers.CharField(required=False)


class CallResultSerializer(serializers.Serializer):
    results = serializers.ListField(child=serializers.DictField())
    changes = ChangeSerializer(many=True)
    revision = serializers.CharField(allow_null=True)
    dryRun = serializers.BooleanField()


class RefusalSerializer(serializers.Serializer):
    code = serializers.CharField()
    message = serializers.CharField()
    index = serializers.IntegerField(allow_null=True)
    versions = versions()
