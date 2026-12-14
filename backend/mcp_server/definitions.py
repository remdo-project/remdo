"""Public MCP tool declarations."""

# TODO: TOOLS are the document tools ChatGPT's published plugin exposes, which published.py serves
# from notebooks until a new package version retires them (docs/todo.md, under ChatGPT's
# published contract). Then remove TOOLS and published.py, and rewrite INSTRUCTIONS for notebooks.
# Probe: delete TOOLS, then the MCP contract tests fail only on the removed tools.
INSTRUCTIONS = "RemDo is an outliner: each document is a tree of single-line notes. Save content as an outline, not prose: a few short topic titles at the top level, with supporting details nested under the note they support, so each parent summarizes its children and the outline reads well when folded. Give each topic or conversation its own descriptively titled document, and read a document before adding to it or relying on it."

TOOLS = [
    {
        "name": "list_documents",
        "title": "List documents",
        "description": "Superseded by read_note, reading `me`; use it instead. "
        "List the RemDo documents the user can access, with their documentIds and URLs.",
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "openWorldHint": False,
            "title": "List documents",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
    {
        "name": "create_document",
        "title": "Create document",
        "description": "Superseded by insert_note; use it instead. "
        "Create an empty RemDo document owned by the user and return its documentId and "
        "URL. Each call creates a new document, including retries.",
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": {"title": {"type": "string", "description": "Document title."}},
            "required": ["title"],
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": False,
            "openWorldHint": False,
            "title": "Create document",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
    {
        "name": "rename_document",
        "title": "Rename document",
        "description": "Superseded by set_note_text; use it instead. "
        "Change the title of a RemDo document.",
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": {
                "documentId": {"type": "string", "description": "A documentId."},
                "title": {"type": "string", "description": "The new document title."},
            },
            "required": ["documentId", "title"],
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": True,
            "idempotentHint": True,
            "openWorldHint": False,
            "title": "Rename document",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
    {
        "name": "read_document",
        "title": "Read document",
        "description": "Superseded by read_note; use it instead. "
        "Read a RemDo document, or one note and its descendants, as a nested Markdown "
        "list. Each note links to its URL, whose last path segment is the noteAddress; a "
        "note without a link cannot be addressed until the document is opened in RemDo. A "
        "note's body follows it as an indented blockquote.",
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": {
                "target": {
                    "type": "string",
                    "description": "A documentId to read the whole "
                    "document, or a noteAddress to read "
                    "that note and its descendants.",
                },
                "depth": {
                    "description": "How many levels to return, counting the "
                    "top-level notes (or the addressed note) "
                    "as level 1. A note on the last level "
                    "reports how many children it hides. "
                    "Defaults to every level.",
                    "type": "integer",
                    "minimum": 1,
                    "maximum": 9007199254740991,
                },
            },
            "required": ["target"],
        },
        "annotations": {
            "readOnlyHint": True,
            "destructiveHint": False,
            "openWorldHint": False,
            "title": "Read document",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
    {
        "name": "append_children",
        "title": "Append notes",
        "description": "Superseded by insert_note; use it instead. "
        "Append notes as the last children of a note (by noteAddress) or as the last "
        "top-level notes of a document (by documentId). Write an outline: short topic "
        "titles at the top level, supporting details nested beneath. Each call adds new "
        "notes, including retries.",
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": {
                "parent": {"type": "string", "description": "A documentId or a noteAddress."},
                "notes": {
                    "type": "array",
                    "items": {"$ref": "#/definitions/__schema0"},
                    "description": "At most 1000 notes, counting nested children.",
                },
            },
            "required": ["parent", "notes"],
            "definitions": {
                "__schema0": {
                    "type": "object",
                    "properties": {
                        "text": {"type": "string", "description": "Plain single-line note text."},
                        "checked": {"type": "boolean"},
                        "childListType": {
                            "description": "List type of the children; defaults to the list containing this note.",
                            "type": "string",
                            "enum": ["bullet", "number", "check"],
                        },
                        "children": {"type": "array", "items": {"$ref": "#/definitions/__schema0"}},
                    },
                    "required": ["text"],
                }
            },
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": False,
            "openWorldHint": False,
            "title": "Append notes",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
    {
        "name": "set_child_list_type",
        "title": "Set list type",
        "description": "Superseded by set_note_list_type, which also converts to headings; use "
        "it instead. "
        "Convert the list holding a note's children to bullet, number, or check. Nested "
        "lists keep their own types. A note without children is refused.",
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": {
                "noteAddress": {"type": "string", "description": "A noteAddress."},
                "listType": {
                    "type": "string",
                    "enum": ["bullet", "number", "check"],
                    "description": "The list type of the note's children.",
                },
            },
            "required": ["noteAddress", "listType"],
        },
        "annotations": {
            "readOnlyHint": False,
            "destructiveHint": True,
            "idempotentHint": True,
            "openWorldHint": False,
            "title": "Set list type",
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    },
]

REF = {
    "type": "string",
    "description": "A note reference, as read_note returns it: `me` for the account root, "
    "which lists the user's notebooks, a notebook ID, `<notebookId>/README.md` for a "
    "notebook's document, or `<notebookId>_<id>` for a note or document. Pass back the "
    "`ref` read_note returned.",
}
EXPECTED = {
    "type": "object",
    "description": "The versions read_note returned, by reference, for the document this "
    "operation changes; null for a document read before it was first saved. Whole content "
    "is refused when the document changed since; read it again. Refused with "
    "replacements, which apply to the document as it is.",
    "additionalProperties": {"type": ["string", "null"]},
}
POSITION = {
    "position": {
        "type": "string",
        "enum": ["first", "last", "before", "after"],
        "description": "In a document, where among the parent's children. Defaults to last; "
        "first goes after any bodies the parent starts with; before and after need sibling.",
    },
    "sibling": {**REF, "description": "The child of parent to go before or after."},
}
DRY_RUN = {"type": "boolean", "description": "Describe the change, with diffs, without making it."}
REPLACEMENTS = {
    "type": "array",
    "description": "Instead of the whole value: exact replacements applied in order, each "
    "matching exactly once, whitespace included.",
    "items": {
        "type": "object",
        "properties": {"old": {"type": "string"}, "new": {"type": "string"}},
        "required": ["old", "new"],
    },
}
CONTENT_ENCODING = {
    "type": "string",
    "enum": ["utf8", "base64"],
    "description": "How content is given. Defaults to utf8.",
}


def declare_note_tool(
    name, title, description, properties, required, read_only=False, destructive=True
):
    return {
        "name": name,
        "title": title,
        "description": description,
        "inputSchema": {
            "$schema": "http://json-schema.org/draft-07/schema#",
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
        "annotations": {
            "readOnlyHint": read_only,
            "destructiveHint": destructive and not read_only,
            "openWorldHint": False,
            "title": title,
        },
        "execution": {"taskSupport": "forbidden"},
        "_meta": {"securitySchemes": [{"type": "oauth2", "scopes": ["openid"]}]},
    }


NOTE_TOOLS = [
    declare_note_tool(
        "read_note",
        "Read note",
        "Read a note: the account root (`me`, the default), which lists the "
        "notebooks, a notebook, whose one child is its Markdown document README.md, that "
        "document, or one of its outline notes and bodies. Returns its kind, text (a name, an "
        "outline note's text without its marker or checkbox, or a body's Markdown), the "
        "operations it offers, its version, an outline note's "
        "marker and whether it is checked, and its children to the given depth. A note without "
        "an ID of its own comes with a reference to pass back, which may name another note or "
        "none once the document changes; ensure_note_id gives an outline note one that lasts. "
        "Pass the versions you read as `expected` when replacing a document's whole content.",
        {
            "ref": {**REF, "description": "The note to read. Defaults to `me`."},
            "depth": {
                "type": "integer",
                "minimum": 0,
                "maximum": 100,
                "description": "How many levels of children to return. Defaults to 1; 0 "
                "returns only whether the note has children. Refused with a query.",
            },
            "content": {
                "type": "boolean",
                "description": "Also return a document's content, as UTF-8 text or, for other "
                "bytes, base64. Refused for other notes and with a query.",
            },
            "runs": {
                "type": "boolean",
                "description": "Also return each outline note's name and runs and each body's "
                "blocks, as structured JSON. A query implies it.",
            },
            "query": {
                "type": "string",
                "description": "Return only the notes leading to outline notes matching every "
                "word, case ignored: each match is marked `matched`, with its bodies and first "
                "children, and the note read says whether more match. Starts at `me`, a "
                "notebook, a folder or a document; notes come with their runs, and depth and "
                "content are refused. Query a note's text to read it and its first children "
                "without the rest of its document.",
            },
            "exclude": {
                "type": "string",
                "description": "Only with a query: a notebook ID whose notes to leave out.",
            },
            "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": 50,
                "description": "Only with a query: how many matches to return. Defaults to 5.",
            },
            "childLimit": {
                "type": "integer",
                "minimum": 0,
                "maximum": 10,
                "description": "Only with a query: how many outline children of each match to "
                "return. Defaults to 2.",
            },
        },
        [],
        read_only=True,
    ),
    declare_note_tool(
        "insert_note",
        "Insert note",
        "Create a notebook under the account root (`me`, the default parent), named by `text`, "
        "optionally with its document's Markdown as `content`; or, under a notebook document or "
        "one of its outline notes, insert one outline note given as `text`, or outline notes and "
        "bodies given as `markdown`, a Markdown fragment. Each call creates new notes, including retries. "
        "Inserted outline notes take the marker and checkbox of a sibling, or the heading level "
        "of their place. Returns the new notes' references.",
        {
            "parent": {
                **REF,
                "description": "Where to create the notes. Defaults to `me`.",
            },
            "kind": {
                "type": "string",
                "enum": ["notebook"],
                "description": "Needed for a notebook.",
            },
            "text": {
                "type": "string",
                "description": "A notebook's name, or one outline note's text on one line.",
            },
            "markdown": {
                "type": "string",
                "description": "Outline notes and bodies as a Markdown fragment, without IDs, "
                "under a notebook document or outline note; not with text. A new notebook takes "
                "its Markdown as content.",
            },
            "content": {"type": "string", "description": "A new notebook's document, as Markdown."},
            "contentEncoding": CONTENT_ENCODING,
            **POSITION,
            "dryRun": DRY_RUN,
        },
        [],
        destructive=False,
    ),
    declare_note_tool(
        "delete_note",
        "Delete note",
        "Delete a notebook with its document and history, or an outline note or body of a "
        "notebook document. A note with children needs withChildren.",
        {
            "target": {**REF, "description": "The note to delete."},
            "withChildren": {
                "type": "boolean",
                "description": "Also delete the note's children.",
            },
            "dryRun": DRY_RUN,
        },
        ["target"],
    ),
    declare_note_tool(
        "move_note",
        "Move note",
        "Move an outline note, with its children and ID, or a body, under its document or "
        "another of the document's outline notes. Under a new parent, an outline note takes the "
        "marker and checkbox of a sibling, or the heading level of its place.",
        {
            "target": {**REF, "description": "The note to move."},
            "parent": {**REF, "description": "The note to move it under."},
            **POSITION,
            "through": {
                **REF,
                "description": "A later sibling of target, to move target through it with the "
                "notes between, together.",
            },
            "dryRun": DRY_RUN,
        },
        ["target", "parent"],
    ),
    declare_note_tool(
        "set_note_text",
        "Set note text",
        "Change a note's text: rename a notebook, or rewrite an outline note's text (its name "
        "and inline Markdown, without marker or checkbox) or a body's Markdown, keeping its "
        "children, ID, list type and checked state. Use set_note_list_type and set_note_checked "
        "for those. A body's text that would add, remove or move notes is refused.",
        {
            "target": {**REF, "description": "The note to change."},
            "text": {
                "type": "string",
                "description": "The new text: a notebook's name, an outline note's inline "
                "Markdown, or a body's Markdown.",
            },
            "replacements": REPLACEMENTS,
            "dryRun": DRY_RUN,
        },
        ["target"],
    ),
    declare_note_tool(
        "set_note_list_type",
        "Set note list type",
        "List the outline children of a notebook document or outline note as bullets, "
        "numbers, a check list or headings; a heading's level follows its depth. Deeper notes "
        "keep theirs, and checked state stays.",
        {
            "target": {**REF, "description": "The note whose children to change."},
            "listType": {
                "type": "string",
                "enum": ["bullet", "number", "check", "heading"],
                "description": "How the children are listed.",
            },
            "dryRun": DRY_RUN,
        },
        ["target", "listType"],
    ),
    declare_note_tool(
        "set_note_checked",
        "Set checked",
        "Check or uncheck an outline note of a notebook document and all its descendants.",
        {
            "target": {**REF, "description": "The note to check or uncheck."},
            "checked": {"type": "boolean", "description": "Whether the notes are checked."},
            "dryRun": DRY_RUN,
        },
        ["target", "checked"],
    ),
    declare_note_tool(
        "ensure_note_id",
        "Ensure note ID",
        "Return the ID of a notebook document or one of its outline notes, writing a new one "
        "into the document when the note has none of its own. A `note:<id>` link in the same "
        "notebook, or the reference `<notebookId>_<id>`, reaches the note through moves and "
        "edits while it alone holds that ID; the reference read_note gives a note without an ID "
        "of its own may not.",
        {
            "target": {**REF, "description": "The note whose ID to return."},
            "dryRun": DRY_RUN,
        },
        ["target"],
        destructive=False,
    ),
    declare_note_tool(
        "set_note_content",
        "Set note content",
        "Replace a notebook document's content, whole or by exact replacements. Saving a "
        "document for the first time creates it.",
        {
            "target": {**REF, "description": "The document to change."},
            "content": {"type": "string", "description": "The whole new content."},
            "contentEncoding": CONTENT_ENCODING,
            "replacements": REPLACEMENTS,
            "expected": EXPECTED,
            "dryRun": DRY_RUN,
        },
        ["target"],
    ),
]
