import asyncio
import json
import threading
from datetime import timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx2
from accounts.models import User
from allauth.idp.oidc.models import Token
from asgiref.sync import sync_to_async
from django.conf import settings
from django.db import DatabaseError
from django.test import TransactionTestCase
from django.utils import timezone
from notebooks.models import Notebook
from notes import service as note_service

from mcp_server.server import create_app

REFERENCE = json.loads(
    (Path(__file__).resolve().parents[2] / "tests/fixtures/mcp/compatibility.json").read_text()
)
CHALLENGE = (
    f'Bearer resource_metadata="{settings.APP_ORIGIN}/.well-known/oauth-protected-resource/mcp"'
)


class McpClient:
    def setUp(self):
        self.user = User.objects.create_user(email="mcp@example.test")
        token = Token(
            type=Token.Type.ACCESS_TOKEN,
            user=self.user,
            expires_at=timezone.now() + timedelta(hours=1),
        )
        token.set_resources([f"{settings.APP_ORIGIN}/mcp"])
        token.set_scopes(["openid"])
        token.set_value("synthetic-mcp-token")
        token.save()
        self.headers = {
            "Authorization": "Bearer synthetic-mcp-token",
            "Accept": "application/json, text/event-stream",
        }

    async def request(self, body, headers=None):
        app = create_app()
        async with app.router.lifespan_context(app):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app), base_url="http://mcp"
            ) as client:
                return await client.post(
                    "/mcp",
                    headers={
                        "Content-Type": "application/json",
                        **(self.headers if headers is None else headers),
                    },
                    content=json.dumps(body),
                )

    async def call(self, name, arguments):
        response = await self.request(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            }
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["result"]

    def error_text(self, result):
        self.assertTrue(result["isError"])
        return result["content"][0]["text"]


class McpTests(McpClient, TransactionTestCase):
    async def test_shared_http_service_handles_repeated_requests_without_exhausting_connections(
        self,
    ):
        from remdo.asgi import application

        async with application.router.lifespan_context(application):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(application), base_url=settings.APP_ORIGIN
            ) as client:
                self.assertEqual((await client.get("/api/health")).status_code, 200)
                self.assertEqual((await client.post("/mcp")).status_code, 401)
                tools = await client.post(
                    "/mcp",
                    headers=self.headers,
                    json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                )
                self.assertEqual(tools.status_code, 200)
                # Request-local ASGI threads must return connections; the previous
                # persistent setting exhausted PostgreSQL during repeated requests.
                for _ in range(8):
                    responses = await asyncio.gather(
                        *[client.get("/api/notes/me", headers=self.headers) for _ in range(16)]
                    )
                    for response in responses:
                        self.assertEqual(response.status_code, 200, response.text)

    async def test_shared_service_keeps_all_mcp_methods_with_the_native_transport(self):
        from django.core.asgi import get_asgi_application

        application = create_app()
        application.mount("/", get_asgi_application())
        async with application.router.lifespan_context(application):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(application), base_url=settings.APP_ORIGIN
            ) as client:
                for method in ("OPTIONS", "PUT", "PATCH", "HEAD"):
                    with self.subTest(method=method):
                        response = await client.request(method, "/mcp", headers=self.headers)
                        self.assertEqual(response.status_code, 405)
                        self.assertIn("POST", response.headers["allow"])
                        self.assertEqual((await client.request(method, "/mcp")).status_code, 401)

    async def rpc(self, method, params=None):
        response = await self.request(
            {"jsonrpc": "2.0", "id": 7, "method": method, "params": params or {}}
        )
        self.assertEqual(response.status_code, 200, response.text)
        # Temporary compatibility freeze (stateless transport). Retirement: docs/todo.md#temporary-mcp-compatibility-guards.
        self.assertIsNone(response.headers.get("mcp-session-id"))
        return response.json()["result"]

    async def test_published_initialization_and_tool_descriptors_stay_as_recorded(self):
        # Temporary compatibility freeze (descriptors). Retirement: docs/todo.md#temporary-mcp-compatibility-guards.
        # Compares raw JSON, keeping extension fields such as securitySchemes that SDK parsing omits.
        expected = json.loads(
            json.dumps(REFERENCE["results"]).replace(REFERENCE["appOrigin"], settings.APP_ORIGIN)
        )
        initialized = await self.rpc(
            "initialize",
            {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "compatibility-test", "version": "1"},
            },
        )

        self.assertEqual(initialized, expected["initialize"])
        self.assertEqual(await self.rpc("tools/list"), expected["tools/list"])

    async def test_initialized_notifications_need_no_session(self):
        response = await self.request({"jsonrpc": "2.0", "method": "notifications/initialized"})

        self.assertEqual((response.status_code, response.text), (202, ""))
        self.assertIsNone(response.headers.get("mcp-session-id"))

    async def test_requests_without_a_bearer_credential_are_challenged(self):
        for authorization in (None, "Basic synthetic", "Bearer  synthetic"):
            headers = {"Accept": self.headers["Accept"]}
            if authorization:
                headers["Authorization"] = authorization
            with self.subTest(authorization=authorization):
                response = await self.request(
                    {"jsonrpc": "2.0", "id": 7, "method": "tools/list"}, headers=headers
                )
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["www-authenticate"], CHALLENGE)
                self.assertEqual(response.text, "")

    async def test_credentials_not_issued_for_the_mcp_server_are_invalid(self):
        def issue(name):
            token = Token(
                type=Token.Type.REFRESH_TOKEN if name == "refresh" else Token.Type.ACCESS_TOKEN,
                user=self.user,
                expires_at=timezone.now() + timedelta(hours=-1 if name == "expired" else 1),
            )
            other = name == "wrong_resource"
            token.set_resources(
                ["https://other.example/mcp" if other else f"{settings.APP_ORIGIN}/mcp"]
            )
            token.set_scopes([] if name == "missing_scope" else ["openid"])
            token.set_value(f"synthetic-{name}")
            token.save()
            if name == "revoked":
                token.delete()
            return f"Bearer synthetic-{name}"

        for name in ("wrong_resource", "missing_scope", "expired", "revoked", "refresh"):
            authorization = await sync_to_async(issue)(name)
            with self.subTest(name=name):
                if name in ("wrong_resource", "missing_scope"):
                    # Valid delegated API credentials, so only the MCP binding can refuse them.
                    account = await self.async_client.get(
                        "/api/notes/me", headers={"Authorization": authorization}
                    )
                    self.assertEqual(account.status_code, 200, account.content)
                response = await self.request(
                    {"jsonrpc": "2.0", "id": 7, "method": "tools/list"},
                    headers={**self.headers, "Authorization": authorization},
                )
                self.assertEqual(response.status_code, 401)
                self.assertEqual(
                    response.headers["www-authenticate"], CHALLENGE + ', error="invalid_token"'
                )
                self.assertEqual(response.text, "")

    async def test_a_tool_call_waiting_on_the_database_leaves_django_requests_served(self):
        # Django runs synchronous views on one thread, which the collaboration host's callbacks
        # share; a tool call holding it would stall them.
        from django.core.asgi import get_asgi_application

        application = create_app()
        application.mount("/", get_asgi_application())
        reading, release = threading.Event(), threading.Event()
        read = note_service.read

        def slow_read(*args, **kwargs):
            reading.set()
            release.wait(10)
            return read(*args, **kwargs)

        call = {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "read_note"}}
        async with application.router.lifespan_context(application):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(application), base_url=settings.APP_ORIGIN
            ) as client:
                with patch("notes.service.read", side_effect=slow_read):
                    tool = asyncio.create_task(client.post("/mcp", headers=self.headers, json=call))
                    self.assertTrue(await asyncio.to_thread(reading.wait, 10))
                    try:
                        health = await asyncio.wait_for(client.get("/api/health"), 5)
                    finally:
                        release.set()
                    self.assertEqual(health.status_code, 200)
                    self.assertFalse((await tool).json()["result"].get("isError", False))

    async def test_invalid_arguments_keep_the_published_error_envelope(self):
        result = await self.call("read_note", {"depth": -1})

        # Temporary compatibility freeze (error wording). Retirement: docs/todo.md#temporary-mcp-compatibility-guards.
        self.assertEqual(
            result,
            {
                "isError": True,
                "content": [
                    {
                        "type": "text",
                        "text": "INVALID_ARGUMENT: Input validation error: "
                        "depth: -1 is less than the minimum of 0",
                    }
                ],
            },
        )

    async def test_validation_and_limits_refuse_writes(self):
        for name, arguments, text in [
            ("read_note", {"depth": 101}, "depth"),
            ("set_note_list_type", {"target": "doc", "listType": "table"}, "listType"),
            ("insert_note", {"kind": "notebook", "text": "x" * 201}, "1 to 200 characters"),
        ]:
            with (
                self.subTest(name=name),
                patch("notes.service.call", wraps=note_service.call) as call,
            ):
                failure = self.error_text(await self.call(name, arguments))
                self.assertTrue(failure.startswith("INVALID_ARGUMENT: "), failure)
                self.assertIn(text, failure)
                if name != "insert_note":
                    call.assert_not_called()

    async def test_excessive_json_nesting_is_a_parse_error(self):
        app = create_app()
        async with app.router.lifespan_context(app):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app), base_url="http://mcp"
            ) as client:
                response = await client.post(
                    "/mcp",
                    headers={**self.headers, "Content-Type": "application/json"},
                    content="[" * 200000 + "]" * 200000,
                )
        self.assertEqual(response.status_code, 400)
        self.assertIn(response.json()["error"]["code"], {-32700, -32600})

    async def test_non_json_numeric_constants_are_parse_errors(self):
        app = create_app()
        async with app.router.lifespan_context(app):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app), base_url="http://mcp"
            ) as client:
                for constant in ("NaN", "Infinity", "-Infinity"):
                    with self.subTest(constant=constant):
                        response = await client.post(
                            "/mcp",
                            headers={**self.headers, "Content-Type": "application/json"},
                            content='{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"extra":'
                            + constant
                            + "}}",
                        )
                        self.assertEqual(response.status_code, 400)
                        self.assertIn(response.json()["error"]["code"], {-32700, -32600})

    async def test_request_body_requires_strict_utf8_json(self):
        body = '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
        invalid_bodies = (
            body.encode("utf-16"),
            body.encode("utf-32"),
            b"\xef\xbb\xbf" + body.encode("utf-8"),
            b'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"extra":"\xed\xa0\x80"}}',
        )
        app = create_app()
        async with app.router.lifespan_context(app):
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(app), base_url="http://mcp"
            ) as client:
                for body in invalid_bodies:
                    with self.subTest(body=repr(body)):
                        response = await client.post(
                            "/mcp",
                            headers={**self.headers, "Content-Type": "application/json"},
                            content=body,
                        )
                        self.assertEqual(response.status_code, 400)
                        self.assertIn(response.json()["error"]["code"], {-32700, -32600})

    async def test_oversize_request_is_refused_before_mutation(self):
        before = await Notebook.objects.acount()
        response = await self.request(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": "insert_note",
                    "arguments": {"kind": "notebook", "text": "x" * 1024 * 1024},
                },
            }
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(await Notebook.objects.acount(), before)

    async def test_authentication_failure_distinguishes_unavailable_database(self):
        for error in (DatabaseError(), TimeoutError()):
            with (
                self.subTest(error=type(error).__name__),
                patch("mcp_server.server.mcp_user_from_authorization", side_effect=error),
            ):
                response = await self.request({"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
            self.assertEqual(response.status_code, 503)
            self.assertNotIn("www-authenticate", response.headers)

    async def test_database_failure_reports_an_uncertain_write(self):
        with patch("notes.service.call", side_effect=DatabaseError()):
            result = await self.call("insert_note", {"kind": "notebook", "text": "Title"})
        self.assertTrue(self.error_text(result).startswith("OUTCOME_UNCONFIRMED: "))
        with patch("notes.service.read", side_effect=DatabaseError()):
            result = await self.call("read_note", {})
        self.assertEqual(
            self.error_text(result), "UNAVAILABLE: RemDo is unavailable. Try again later."
        )

    async def test_invalid_unicode_tool_names_remain_coded_errors(self):
        result = await self.call("unknown-\ud800", {})
        self.assertEqual(
            self.error_text(result), r"INVALID_ARGUMENT: Tool unknown-\ud800 not found"
        )

    async def test_invalid_unicode_names_do_not_commit_or_poison_the_inventory(self):
        notebook = await Notebook.objects.acreate(name="Title", owner=self.user)
        before = await Notebook.objects.acount()
        for name, arguments in (
            ("insert_note", {"kind": "notebook", "text": "a\ud800b"}),
            ("set_note_text", {"target": notebook.pk, "text": "a\ud800b"}),
        ):
            with self.subTest(name=name):
                result = await self.call(name, arguments)
                self.assertTrue(self.error_text(result).startswith("INVALID_ARGUMENT: "))
                self.assertEqual(await Notebook.objects.acount(), before)
                await notebook.arefresh_from_db()
                self.assertNotIn("\ud800", notebook.name)
                self.assertFalse((await self.call("read_note", {})).get("isError", False))

    async def test_a_write_that_left_nothing_written_is_unavailable(self):
        with patch("notes.service.call", side_effect=note_service.NothingWritten()):
            result = await self.call("insert_note", {"kind": "notebook", "text": "Title"})
        self.assertEqual(
            self.error_text(result), "UNAVAILABLE: RemDo is unavailable. Try again later."
        )

    async def test_database_deadline_does_not_claim_a_write_was_cancelled(self):
        for name, arguments, code in (
            ("read_note", {}, "UNAVAILABLE"),
            ("insert_note", {"kind": "notebook", "text": "Title"}, "OUTCOME_UNCONFIRMED"),
            ("set_note_text", {"target": "doc", "text": "Title"}, "OUTCOME_UNCONFIRMED"),
        ):
            # The auth query succeeds; the operation's worker outlives its deadline.
            worker = AsyncMock(side_effect=[self.user, TimeoutError()])
            with self.subTest(name=name), patch("mcp_server.server.database_call", worker):
                result = await self.call(name, arguments)
            self.assertTrue(self.error_text(result).startswith(f"{code}: "))
