import asyncio
import json
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import httpx2
from accounts.models import User
from allauth.idp.oidc.models import Token
from django.conf import settings
from django.db import DatabaseError
from django.test import TransactionTestCase
from django.utils import timezone
from notebooks.models import Notebook
from notes import service as note_service

from mcp_server.server import create_app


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

    async def test_excessive_json_nesting_is_a_parse_error_and_header_spacing_is_rejected(self):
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
        response = await self.request(
            {"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers={**self.headers, "Authorization": "Bearer  synthetic-mcp-token"},
        )
        self.assertEqual(response.status_code, 401)
        self.assertNotIn("invalid_token", response.headers["www-authenticate"])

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
