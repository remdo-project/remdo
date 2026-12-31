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
descriptively named notebook, and read a notebook's document before extending or
relying on it.

The [OpenAI plugin](openai-plugin.md) distributes the hosted MCP connection for ChatGPT and Codex.

## Tools

The server offers one tool per
[note operation](../outliner/note-operations.md#operations), named after it,
such as `read_note`, `insert_note` and `delete_note`. Each applies one
operation and addresses notes by
[reference](../outliner/note-model.md#note-kinds), so reading `me` lists the
user's notebooks. Their results give each notebook and note their
[URL](../outliner/note-ids.md#ids-in-notebooks), except for deleted notes, in
dry runs, and for notes addressed by path. `set_note_content` given
replacements refuses expected versions, which replacements don't check.

- The [runtime reference](../../../tests/fixtures/mcp/compatibility.json) records the tools as the published
  [OpenAI plugin](openai-plugin.md) offers them. A new or changed tool waits for
  OpenAI's [continuous review](https://developers.openai.com/plugins/deploy/app-review) while the published definition
  stays live; retiring one takes a new package version whose review cases no
  longer name it.
- Each tool declares a title of its own, that it requires the user's
  authorization, and whether it only reads or changes the user's data, so
  clients can require confirmation before changes.
- A failed tool call returns a tool error whose text begins with one of these
  codes, followed by its cause and the action that applies:
    - `INVALID_ARGUMENT`: the call cannot be performed as given, because an
      argument is malformed or the target cannot take the operation. Correct the
      call.
    - `NOT_FOUND`: the notebook or note is unavailable.
      No error reveals whether an unavailable notebook does not exist or the user
      cannot access it. The message says where to find what is available.
    - `FAILED_PRECONDITION`: a note changed since the caller read it, or a target
      path is taken. Read the note again before retrying.
    - `PERMISSION_DENIED`: RemDo does not let the user perform the operation for
      a reason other than a notebook's accessibility.
    - `UNAVAILABLE`: RemDo is unavailable. Retry later.
    - `OUTCOME_UNCONFIRMED`: the call may have changed the notes. Check them
      before retrying.
    - `INTERNAL`: any other failure.

## Limits

- **Request body:** at most 1 MiB; a larger request is refused with HTTP 413
  before any tool runs.
- **Database:** an operation or token check that gets no answer within
  10 seconds fails; for a change, the error states that its outcome is
  unconfirmed.

## References

- [AIP-193: Errors](https://google.aip.dev/193) — error codes.
- [Model Context Protocol: Authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [OpenAI: Authentication](https://developers.openai.com/plugins/build/auth#triggering-authentication-ui)
