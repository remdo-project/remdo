import json

from mcp import types

DOCUMENT_NOT_FOUND = (
    "The document is not available. Check list_documents for the documents the user can access."
)
UNCONFIRMED = (
    "RemDo did not confirm whether the request took effect. "
    "Check with list_documents before retrying."
)

DOCUMENT_UNCONFIRMED = (
    "Document changes are unconfirmed and may still be saved. Check the document before retrying "
    "to avoid duplicate changes."
)
WORKSPACE_UNCONFIRMED = (
    "RemDo did not confirm whether the change took effect. Read the notes again before retrying."
)


class OperationError(Exception):
    """A failure that survives MCP operation boundaries."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def result(value):
    text = (
        value
        if isinstance(value, str)
        else json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    )
    return types.CallToolResult(content=[types.TextContent(type="text", text=text)])


def failure(error):
    # Invalid arguments may contain lone UTF-16 surrogates; diagnostics must be UTF-8.
    text = f"{error.code}: {error}".encode("utf-8", errors="backslashreplace").decode("utf-8")
    return types.CallToolResult(
        is_error=True,
        content=[types.TextContent(type="text", text=text)],
    )
