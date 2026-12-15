"""Stateless MCP transport and tool orchestration; Django owns metadata and policy."""

import asyncio
import json
import re
from contextlib import asynccontextmanager
from types import SimpleNamespace

from accounts.delegated import mcp_user_from_authorization
from asgiref.sync import sync_to_async
from django.conf import settings
from django.db import DatabaseError, connections
from jsonschema import Draft7Validator
from mcp import types
from mcp.server import streamable_http
from mcp.server.lowlevel import NotificationOptions, Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from notes import service as notes
from notes.core import UNAVAILABLE, parse_ref
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import Response
from starlette.routing import Route

from .definitions import INSTRUCTIONS, NOTE_TOOLS
from .errors import UNCONFIRMED, OperationError, failure, result

DATABASE_TIMEOUT_SECONDS = 10
# Failures RemDo caused, as opposed to calls the client can correct.
REPORTED_FAILURES = {"UNAVAILABLE", "OUTCOME_UNCONFIRMED"}


def decode_request(body):
    def invalid_constant(value):
        raise ValueError(f"Invalid JSON constant: {value}")

    try:
        return json.loads(body.decode("utf-8"), parse_constant=invalid_constant)
    except RecursionError as error:
        raise ValueError("JSON nesting exceeds the request limit.") from error


@sync_to_async(thread_sensitive=False)
def database_call(function, *args):
    try:
        return function(*args)
    finally:
        # These executor threads have no Django request-finished signal.
        connections.close_all()


NOTE_OPERATIONS = {
    "insert_note": "insert",
    "move_note": "move",
    "delete_note": "delete",
    "set_note_text": "setText",
    "set_note_list_type": "setListType",
    "set_note_checked": "setChecked",
    "set_note_content": "setContent",
    "ensure_note_id": "ensureId",
}


def note_tool_call(name, arguments, user):
    if name == "set_note_content" and {"replacements", "expected"} <= arguments.keys():
        raise OperationError(
            "INVALID_ARGUMENT",
            "expected: replacements apply to the document as it is; give content to check "
            "its version.",
        )
    try:
        if name == "read_note":
            return notes.read(user, **arguments)
        operation = {
            **{key: value for key, value in arguments.items() if key not in ("expected", "dryRun")},
            "op": NOTE_OPERATIONS[name],
        }
        return notes.call(
            user, [operation], arguments.get("expected"), arguments.get("dryRun", False)
        )
    except notes.Refusal as error:
        message = str(error)
        if error.versions:
            message += f" Current versions: {json.dumps(error.versions, ensure_ascii=False)}"
        raise OperationError(error.code, message) from error
    except notes.NothingWritten as error:
        raise OperationError("UNAVAILABLE", UNAVAILABLE) from error


def report(error):
    if settings.SENTRY_DSN:
        import sentry_sdk

        sentry_sdk.capture_exception(error)


class RemdoServer(Server):
    def create_initialization_options(self, **kwargs):
        return super().create_initialization_options(
            notification_options=NotificationOptions(tools_changed=True), **kwargs
        )


def create_app():
    # TODO: Developer-approved temporary patch for mcp 2.3.0. Its pydantic_core parser accepts
    # NaN and Infinity, which this decoder refuses as parse errors, and refuses lone UTF-16
    # surrogate escapes, which this decoder lets reach the tools as coded INVALID_ARGUMENT errors.
    # Remove it with an accepted change to those responses, covered by
    # mcp_server.test_server.McpTests.test_non_json_numeric_constants_are_parse_errors and its
    # test_invalid_unicode_* tests. Replace only the transport's decoder reference, never
    # pydantic_core itself.
    streamable_http.pydantic_core = SimpleNamespace(from_json=decode_request)
    app_origin = settings.APP_ORIGIN
    tools = [types.Tool(**definition) for definition in NOTE_TOOLS]
    validators = {tool.name: Draft7Validator(tool.input_schema) for tool in tools}

    def note_url(ref):
        notebook_id, path, _ = parse_ref(ref)
        return f"{app_origin}/n/{ref}" if notebook_id and not path else None

    def with_urls(note):
        if "ref" in note and (url := note_url(note["ref"])):
            note["url"] = url
        if "refs" in note and any(urls := [note_url(ref) for ref in note["refs"]]):
            note["urls"] = urls
        for child in [*note.get("children", []), *note.get("results", [])]:
            with_urls(child)

    async def run_database(function, *args, writes=False):
        try:
            return await asyncio.wait_for(database_call(function, *args), DATABASE_TIMEOUT_SECONDS)
        except (DatabaseError, TimeoutError) as error:
            # Cancellation cannot stop the ORM worker or roll back a commit.
            raise OperationError(
                "OUTCOME_UNCONFIRMED" if writes else "UNAVAILABLE",
                UNCONFIRMED if writes else UNAVAILABLE,
            ) from error

    async def list_tools(ctx, params):
        return types.ListToolsResult(tools=tools)

    # Validate here so errors keep RemDo's coded tool envelope, including a field path.
    async def call_tool(ctx, params):
        name, arguments = params.name, params.arguments or {}
        try:
            if name not in validators:
                raise OperationError("INVALID_ARGUMENT", f"Tool {name} not found")
            validation = next(validators[name].iter_errors(arguments), None)
            if validation:
                path = ".".join(str(part) for part in validation.absolute_path)
                raise OperationError(
                    "INVALID_ARGUMENT", f"Input validation error: {path}: {validation.message}"
                )
            value = await run_database(
                note_tool_call,
                name,
                arguments,
                ctx.request.state.mcp_user,
                writes=name != "read_note" and not arguments.get("dryRun", False),
            )
            if name != "delete_note" and not value.get("dryRun"):
                with_urls(value)
            return result(value)
        except OperationError as error:
            if error.code in REPORTED_FAILURES:
                report(error)
            return failure(error)
        except Exception as error:
            report(error)
            return failure(OperationError("INTERNAL", "RemDo could not complete the request."))

    server = RemdoServer(
        "remdo",
        version="1",
        title="RemDo",
        instructions=INSTRUCTIONS,
        website_url=app_origin,
        icons=[
            types.Icon(
                src=f"{app_origin}/icon-{size}.png", mime_type="image/png", sizes=[f"{size}x{size}"]
            )
            for size in (192, 512)
        ],
        on_list_tools=list_tools,
        on_call_tool=call_tool,
    )

    async def provider_descriptors(ctx, call_next):
        value = await call_next(ctx)
        if ctx.method == "tools/list":
            # ChatGPT also reads this extension outside _meta. The SDK's
            # protocol-version serializer keeps only standard descriptor fields.
            for tool in value["tools"]:
                tool["securitySchemes"] = tool["_meta"]["securitySchemes"]
        return value

    server.middleware.append(provider_descriptors)
    manager = StreamableHTTPSessionManager(
        server, stateless=True, json_response=True, max_request_body_size=1024 * 1024
    )

    async def mcp_endpoint(scope, receive, send):
        request = Request(scope)
        authorization = request.headers.get("authorization", "")
        challenge = (
            f'Bearer resource_metadata="{app_origin}/.well-known/oauth-protected-resource/mcp"'
        )
        if re.match(r"^bearer \S", authorization, re.IGNORECASE) is None:
            await Response(status_code=401, headers={"WWW-Authenticate": challenge})(
                scope, receive, send
            )
            return
        try:
            user = await asyncio.wait_for(
                database_call(mcp_user_from_authorization, authorization), DATABASE_TIMEOUT_SECONDS
            )
        except DatabaseError, TimeoutError:
            await Response(status_code=503)(scope, receive, send)
            return
        if user is None:
            await Response(
                status_code=401, headers={"WWW-Authenticate": challenge + ', error="invalid_token"'}
            )(scope, receive, send)
            return
        request.state.mcp_user = user

        await manager.handle_request(scope, receive, send)

    class McpEndpoint:
        async def __call__(self, scope, receive, send):
            await mcp_endpoint(scope, receive, send)

    @asynccontextmanager
    async def lifespan(app):
        async with manager.run():
            yield

    return Starlette(
        routes=[Route("/mcp", endpoint=McpEndpoint())],
        lifespan=lifespan,
    )
