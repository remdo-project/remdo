import base64
import hashlib
import re
import socket
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlencode, urlsplit

from allauth.core.context import request_context
from allauth.idp.oidc.models import Client, Token
from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from workspaces.models import Workspace

from .delegated import OIDCAdapter, mcp_resource, signing_key_pem
from .models import SigningKey, User

CLIENT_ID = "https://claude.example/oauth/mcp-oauth-client-metadata"
REDIRECT_URI = "https://claude.example/api/mcp/auth_callback"
# Shaped like Claude's published client metadata, which declares no scope.
CLIENT_METADATA = {
    "client_id": CLIENT_ID,
    "client_name": "Claude",
    "redirect_uris": [REDIRECT_URI, "http://localhost/callback"],
    "grant_types": ["authorization_code", "refresh_token"],
    "response_types": ["code"],
    "token_endpoint_auth_method": "none",
}
VERIFIER = "v" * 64
CHALLENGE = (
    base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=").decode()
)


def fetch_metadata(client_id):
    assert client_id == CLIENT_ID
    return CLIENT_METADATA


def public_address(host, *args, **kwargs):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("1.1.1.1", 443))]


@patch("allauth.idp.oidc.internal.cimd.fetch_metadata", fetch_metadata)
@patch("accounts.delegated.socket.getaddrinfo", public_address)
class DelegatedAccessTests(TestCase):
    def setUp(self):
        # CIMD fetches are rate limited through the cache, which outlives a test.
        cache.clear()
        self.user = User.objects.create_user(email="owner@example.test", password="pw-123456789")

    def authorize_query(self, **extra):
        return urlencode(
            {
                "response_type": "code",
                "client_id": CLIENT_ID,
                "redirect_uri": REDIRECT_URI,
                "code_challenge": CHALLENGE,
                "code_challenge_method": "S256",
                "state": "state-1",
                "scope": "openid",
                **extra,
            }
        )

    def grant(self, redirect_uri=REDIRECT_URI, resource=None, client_id=CLIENT_ID):
        requested = {} if resource is None else {"resource": resource}
        self.client.force_login(self.user)
        page = self.client.get(
            f"/identity/o/authorize?{self.authorize_query(client_id=client_id, redirect_uri=redirect_uri, **requested)}"
        )
        self.assertEqual(page.status_code, 200, page.content[:500])
        signed = re.search(rb'name="request" value="([^"]+)"', page.content).group(1).decode()
        response = self.client.post(
            "/identity/o/authorize",
            {
                "request": signed,
                "scopes": "openid",
                "action": "grant",
            },
        )
        self.assertEqual(response.status_code, 302, response.content[:500])
        self.assertTrue(response["Location"].startswith(f"{redirect_uri}?"))
        code = parse_qs(urlsplit(response["Location"]).query)["code"][0]
        self.client.logout()
        token = self.client.post(
            "/identity/o/api/token",
            {
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": redirect_uri,
                "client_id": client_id,
                "code_verifier": VERIFIER,
                **requested,
            },
        )
        self.assertEqual(token.status_code, 200, token.content[:500])
        return token.json()

    def bearer(self, token):
        return {"Authorization": f"Bearer {token}"}

    def account(self, token):
        return self.client.get("/api/notes/me", headers=self.bearer(token))

    def authorize_collaboration(self, token, workspace):
        return self.client.get(
            f"/internal/collaboration/notebooks/{workspace.pk}/authorize",
            headers={
                "X-Remdo-Collaboration-Secret": settings.COLLAB_INTERNAL_SECRET,
                **self.bearer(token),
            },
        )

    def authorize_mcp(self, token):
        return self.client.get("/api/mcp/current-user", headers=self.bearer(token))

    def test_the_mcp_server_accepts_only_tokens_issued_for_it(self):
        bound = self.grant(resource=mcp_resource())["access_token"]
        response = self.authorize_mcp(bound)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"userId": str(self.user.pk)})
        self.assertEqual(self.account(bound).status_code, 200)

        unbound = self.grant()["access_token"]
        other = self.grant(resource="https://other.example/api")["access_token"]
        whole_origin = self.grant(resource=f"{settings.APP_ORIGIN}/")["access_token"]
        for token in (unbound, other, whole_origin, "not-a-token"):
            self.assertEqual(self.authorize_mcp(token).status_code, 401)
        self.assertEqual(self.account(unbound).status_code, 200)

    def test_renewal_keeps_a_token_bound_to_the_mcp_server(self):
        tokens = self.grant(resource=mcp_resource())
        renewed = self.refresh(tokens["refresh_token"]).json()
        self.assertEqual(self.authorize_mcp(renewed["access_token"]).status_code, 200)

    def test_mcp_requires_openid_even_with_the_correct_resource(self):
        value = self.grant(resource=mcp_resource())["access_token"]
        token = Token.objects.lookup(Token.Type.ACCESS_TOKEN, value)
        for scopes in ([], ["profile"], ["not-openid"]):
            with self.subTest(scopes=scopes):
                token.set_scopes(scopes)
                token.save()
                self.assertEqual(self.authorize_mcp(value).status_code, 401)
                self.assertEqual(self.account(value).status_code, 200)

    def test_chatgpt_cimd_code_flow_with_pkce_and_resource_reaches_mcp(self):
        client_id = "https://chatgpt.com/oauth/test-callback/client.json"
        redirect_uri = "https://chatgpt.com/connector/oauth/test-callback"
        # Public-client, callback-specific CIMD flow; no RFC 9207 dependency.
        metadata = {
            "client_id": client_id,
            "client_name": "ChatGPT",
            "redirect_uris": [redirect_uri],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_methods_supported": ["none", "private_key_jwt"],
            "token_endpoint_auth_method": "private_key_jwt",
        }
        with patch("allauth.idp.oidc.internal.cimd.fetch_metadata", return_value=metadata):
            tokens = self.grant(
                redirect_uri=redirect_uri, resource=mcp_resource(), client_id=client_id
            )
        self.assertEqual(tokens["scope"], "openid")
        response = self.authorize_mcp(tokens["access_token"])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"userId": str(self.user.pk)})

    def test_granted_token_acts_as_the_user_on_the_api_but_opens_no_collaboration_room(self):
        tokens = self.grant()
        response = self.account(tokens["access_token"])
        self.assertEqual(response.status_code, 200)
        own = Workspace.objects.create(owner=self.user, name="Own")
        response = self.account(tokens["access_token"])
        self.assertIn(own.pk, [child["ref"] for child in response.json()["children"]])
        self.assertEqual(self.authorize_collaboration(tokens["access_token"], own).status_code, 403)
        rejected = self.account("not-a-token")
        self.assertEqual(rejected.status_code, 401)
        self.assertEqual(rejected["WWW-Authenticate"], "Bearer")

    def test_native_clients_redirect_to_any_localhost_port(self):
        tokens = self.grant("http://localhost:53682/callback")
        self.assertEqual(self.account(tokens["access_token"]).status_code, 200)

    def test_token_is_not_accepted_on_session_only_pages(self):
        tokens = self.grant()
        response = self.client.get(
            "/accounts/apps-and-tokens/", headers=self.bearer(tokens["access_token"])
        )
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response["Location"].startswith("/accounts/login/"))

    def test_a_delegated_token_cannot_create_access_tokens(self):
        tokens = self.grant()

        response = self.client.post("/api/tokens", headers=self.bearer(tokens["access_token"]))

        self.assertIn(response.status_code, (401, 403))
        self.assertFalse(self.user.access_tokens.exists())

    def test_staff_accounts_cannot_grant_or_keep_delegated_access(self):
        tokens = self.grant()
        self.user.is_staff = True
        self.user.save()
        self.assertEqual(self.account(tokens["access_token"]).status_code, 401)

        self.client.force_login(self.user)
        page = self.client.get(f"/identity/o/authorize?{self.authorize_query()}")
        self.assertEqual(page.status_code, 403)
        self.assertContains(page, "Administrator accounts", status_code=403)

    def test_only_client_metadata_documents_and_the_code_flow_can_grant(self):
        self.client.force_login(self.user)
        page = self.client.get(
            f"/identity/o/authorize?{self.authorize_query(client_id='registered')}"
        )
        self.assertContains(page, "doesn’t identify itself", status_code=400)
        device = self.client.post("/identity/o/api/device/code", {"client_id": CLIENT_ID})
        self.assertEqual(device.status_code, 404)
        self.assertEqual(self.client.get("/identity/o/logout").status_code, 404)

    def test_access_is_granted_only_after_consent_through_the_code_flow(self):
        self.grant()
        self.client.force_login(self.user)
        queries = (
            self.authorize_query(prompt="none"),
            self.authorize_query(prompt="login"),
            self.authorize_query(response_type="token"),
        )
        for query in queries:
            response = self.client.get(f"/identity/o/authorize?{query}")
            self.assertContains(response, "doesn’t support", status_code=400)

    def test_consent_names_the_metadata_host_and_refuses_staff_on_submission(self):
        self.client.force_login(self.user)
        page = self.client.get(f"/identity/o/authorize?{self.authorize_query()}")
        self.assertContains(page, "claude.example (“Claude”)")
        signed = re.search(rb'name="request" value="([^"]+)"', page.content).group(1).decode()
        staff = User.objects.create_user(email="admin@example.test", is_staff=True)
        self.client.force_login(staff)
        response = self.client.post(
            "/identity/o/authorize", {"request": signed, "scopes": "openid", "action": "grant"}
        )
        self.assertEqual(response.status_code, 403)

    def test_consent_states_what_apps_can_do_and_opens_apps_and_tokens_in_a_new_tab(self):
        User.objects.filter(pk=self.user.pk).update(apps_edit_all=False, apps_other_role="view")
        self.client.force_login(self.user)
        page = self.client.get(f"/identity/o/authorize?{self.authorize_query()}")
        self.assertContains(page, "It can view every notebook you can open, including new ones.")
        self.assertContains(
            page,
            '<a href="/accounts/apps-and-tokens/" target="_blank" rel="noopener">Apps and tokens</a>',
            html=True,
        )

    def test_a_request_without_scope_reaches_consent_with_openid(self):
        self.client.force_login(self.user)
        query = self.authorize_query()
        query = "&".join(part for part in query.split("&") if not part.startswith("scope="))
        response = self.client.get(f"/identity/o/authorize?{query}", follow=True)
        self.assertContains(response, 'name="scopes" value="openid"')

    def test_anonymous_token_requests_fetch_no_metadata_and_store_no_client(self):
        fetch = Mock(side_effect=fetch_metadata)
        with patch("allauth.idp.oidc.internal.cimd.fetch_metadata", fetch):
            response = self.client.post(
                "/identity/o/api/token",
                {
                    "grant_type": "authorization_code",
                    "code": "forged",
                    "client_id": CLIENT_ID,
                    "redirect_uri": REDIRECT_URI,
                    "code_verifier": VERIFIER,
                },
            )
        self.assertEqual(response.status_code, 401)
        fetch.assert_not_called()
        self.assertFalse(Client.objects.exists())

    def test_client_ids_with_control_characters_are_refused_before_allauth(self):
        forged = "https:\nforged"
        basic = {"Authorization": "Basic " + base64.b64encode(f"{forged}:x".encode()).decode()}
        for path in ("/identity/o/api/token", "/identity/o/api/revoke"):
            self.assertEqual(self.client.post(path, {"client_id": forged}).status_code, 400)
            self.assertEqual(self.client.post(path, {}, headers=basic).status_code, 400)

    def test_a_stored_client_renews_after_its_metadata_expires(self):
        tokens = self.grant()
        Client.objects.filter(pk=CLIENT_ID).update(data={"cimd": True, "updated_at": 0})
        self.assertEqual(self.refresh(tokens["refresh_token"]).status_code, 200)

    def refresh(self, token):
        return self.client.post(
            "/identity/o/api/token",
            {"grant_type": "refresh_token", "refresh_token": token, "client_id": CLIENT_ID},
        )

    def test_refresh_replaces_the_refresh_token(self):
        tokens = self.grant()
        renewed = self.refresh(tokens["refresh_token"])
        self.assertEqual(renewed.status_code, 200)
        self.assertNotEqual(renewed.json()["refresh_token"], tokens["refresh_token"])
        self.assertEqual(self.account(renewed.json()["access_token"]).status_code, 200)
        self.assertEqual(self.refresh(tokens["refresh_token"]).status_code, 400)

    def test_a_password_change_leaves_a_grant_connected(self):
        tokens = self.grant()
        self.user.set_password("pw-changed-987654321")
        self.user.save()
        self.assertEqual(self.account(tokens["access_token"]).status_code, 200)
        renewed = self.refresh(tokens["refresh_token"])
        self.assertEqual(renewed.status_code, 200, renewed.content[:500])

    def test_connected_apps_lists_and_revokes_a_grant(self):
        tokens = self.grant()
        self.client.force_login(self.user)
        page = self.client.get("/accounts/apps-and-tokens/")
        self.assertContains(page, "claude.example (“Claude”)")
        self.client.post("/accounts/apps-and-tokens/", {"client": CLIENT_ID})
        self.assertContains(
            self.client.get("/accounts/apps-and-tokens/"),
            "No apps are connected. Once you connect an app, it acts as you and",
        )
        self.client.logout()
        self.assertEqual(self.account(tokens["access_token"]).status_code, 401)
        self.assertEqual(self.refresh(tokens["refresh_token"]).status_code, 400)


class SigningKeyTests(TestCase):
    def test_key_is_stored_encrypted_and_replaced_under_a_new_secret(self):
        pem = signing_key_pem()
        self.assertIn("PRIVATE KEY", pem)
        self.assertNotIn("PRIVATE KEY", SigningKey.objects.get().encrypted_pem)
        self.assertEqual(signing_key_pem(), pem)
        with override_settings(SECRET_KEY="another-secret-" + "x" * 40):
            self.assertNotEqual(signing_key_pem(), pem)
        self.assertEqual(SigningKey.objects.count(), 1)


class ClientMetadataHostTests(TestCase):
    def allowed(self, url, path="/identity/o/authorize", signed_in=True):
        request = RequestFactory().get(path)
        request.user = User(email="owner@example.test") if signed_in else AnonymousUser()
        with request_context(request):
            return OIDCAdapter().is_cimd_url_allowed(url)

    def test_metadata_is_fetched_only_from_public_hosts_on_the_default_port(self):
        self.assertFalse(self.allowed("https://localhost/metadata"))
        self.assertFalse(self.allowed("https://10.0.0.1/metadata"))
        with patch("accounts.delegated.socket.getaddrinfo", public_address):
            self.assertTrue(self.allowed("https://claude.example/metadata"))
            self.assertFalse(self.allowed("https://claude.example:8443/metadata"))
            self.assertFalse(self.allowed("https://claude.example:abc/metadata"))

    def test_metadata_is_fetched_only_while_a_signed_in_user_authorizes(self):
        with patch("accounts.delegated.socket.getaddrinfo") as lookup:
            self.assertFalse(self.allowed("https://claude.example/metadata", signed_in=False))
            self.assertFalse(
                self.allowed("https://claude.example/metadata", "/identity/o/api/token")
            )
        lookup.assert_not_called()


class ProtectedResourceMetadataTests(TestCase):
    def test_mcp_metadata_names_remdo_as_its_authorization_server(self):
        metadata = self.client.get("/.well-known/oauth-protected-resource/mcp").json()
        self.assertEqual(metadata["resource"], f"{settings.APP_ORIGIN}/mcp")
        self.assertEqual(metadata["authorization_servers"], ["http://testserver"])
        self.assertEqual(metadata["bearer_methods_supported"], ["header"])
        self.assertEqual(metadata["scopes_supported"], ["openid"])

    def test_discovery_supports_the_public_cimd_pkce_flow(self):
        discovery = self.client.get("/.well-known/openid-configuration").json()
        self.assertEqual(discovery["issuer"], "http://testserver")
        self.assertEqual(
            discovery["authorization_endpoint"], "http://testserver/identity/o/authorize"
        )
        self.assertEqual(discovery["token_endpoint"], "http://testserver/identity/o/api/token")
        self.assertEqual(discovery["jwks_uri"], "http://testserver/.well-known/jwks.json")
        self.assertEqual(discovery["response_types_supported"], ["code"])
        self.assertEqual(
            discovery["grant_types_supported"], ["authorization_code", "refresh_token"]
        )
        self.assertIn("S256", discovery["code_challenge_methods_supported"])
        self.assertEqual(discovery["scopes_supported"], ["openid"])
        self.assertIs(discovery["client_id_metadata_document_supported"], True)
        self.assertIn("none", discovery["token_endpoint_auth_methods_supported"])
        self.assertNotIn("device_authorization_endpoint", discovery)
        self.assertNotIn("end_session_endpoint", discovery)
