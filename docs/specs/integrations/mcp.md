# MCP server

RemDo's MCP server lets assistants such as Claude work with a user's notes,
acting through [delegated access](../access/access-control.md#delegated-access).
It is reached at `/mcp` on the server's public origin over the Streamable HTTP
transport, and follows the MCP authorization specification with RemDo as its
authorization server.

The server identifies itself with the product name, the app origin as its
website, and the app icons, so clients show RemDo's current icon without
inferring one from a favicon. It also gives clients usage guidance: write
outlines whose top-level notes are short topic titles and whose parents
summarize the details nested beneath them, keep each topic in its own
descriptively titled document, and read a document before extending or relying
on it. The append tool's description repeats the outline guidance because some
clients ignore server guidance.

The [OpenAI plugin](openai-plugin.md) distributes the hosted MCP connection for ChatGPT and Codex.

## Tools

The server exposes tools that list, create, and rename the user's documents,
read a document or one note's subtree, append notes, and set a note's child
[list type](../outliner/list-types.md#type-conversion). They act on
[notebooks](../outliner/note-model.md#note-kinds) through
[note operations](../outliner/note-operations.md): a document is a notebook,
holding the notes of its document. Each tool's description names the note tool
that supersedes it.

The server also offers one tool per
[note operation](../outliner/note-operations.md#operations), named after it,
such as `read_note`, `insert_note` and `delete_note`. Each applies one
operation and addresses notes by
[reference](../outliner/note-model.md#note-kinds), so reading `me` lists the
user's notebooks. Their results give each notebook and note their
[URL](../outliner/note-ids.md#ids-in-notebooks), except for deleted notes, in
dry runs, and for notes addressed by path. `set_note_content` given
replacements refuses expected versions, which replacements don't check.

- A document's title is its notebook's name: 1 to 200 characters, not all
  whitespace.
- A tool addresses a document by its notebook ID as its `documentId`, and a
  note with an [ID](../outliner/note-ids.md) by its
  [`noteAddress`](../outliner/note-ids.md#global-addresses). Results that
  identify documents or notes include their URLs.
- Reading a document, or the addressed note and its descendants, returns every
  note in document order with its nesting, each note's own list marker and
  checkbox, its text and body text, and the URL of each note with an ID. A
  read limited to a number of levels, counting the top-level notes or the
  addressed note as the first, reports how many children each note on the last
  level hides.
- Appending gives each note it returns an ID. New notes land by
  [placement](../outliner/list-types.md#placement), their children taking the
  list type given or else their parent's, and their text loses surrounding
  whitespace and line breaks; an outline nested deeper than the
  [text format](../../format.md#note-model) holds fails without changing the document.
- Setting a list type changes the marker of each list-item child, leaving
  heading children as they are.
- Each tool declares a title, that it requires the user's authorization, and
  whether it only reads or changes the user's data, so clients can require
  confirmation before changes.
- A failed tool call returns a tool error whose text begins with one of these
  codes, followed by its cause and the action that applies:
  - `INVALID_ARGUMENT`: the call cannot be performed as given, because an
    argument is malformed, the target cannot take the operation, or an append
    exceeds its [limit](#limits). Correct the call.
  - `NOT_FOUND`: the document or note is unavailable.
    No error reveals whether an unavailable document does not exist or the user
    cannot access it. The message says where to find what is available.
  - `FAILED_PRECONDITION`: a note changed since the caller read it, or a target
    path is taken. Read the note again before retrying.
  - `PERMISSION_DENIED`: RemDo does not let the user perform the operation for a
    reason other than a document's accessibility.
  - `UNAVAILABLE`: RemDo is unavailable. Retry later.
  - `OUTCOME_UNCONFIRMED`: the call may have changed the document. Check it
    before retrying.
  - `INTERNAL`: any other failure.

## Limits

- **Request body:** at most 1 MiB; a larger request is refused with HTTP 413
  before any tool runs.
- **Append:** at most 1,000 notes per call, counting nested children; a larger
  append fails without changing the document.
- **Database:** an operation or token check that gets no answer within
  10 seconds fails; for a change, the error states that its outcome is
  unconfirmed.

## References

- [AIP-193: Errors](https://google.aip.dev/193) — error codes.
- [Model Context Protocol: Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [OpenAI: Authentication](https://developers.openai.com/plugins/build/auth#triggering-authentication-ui)
