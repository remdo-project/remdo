import gzip
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from django.test import SimpleTestCase, override_settings

from .testing import DEFAULT_TEST_LABELS, DefaultLabelTestRunner

ROOT = Path(__file__).resolve().parents[2]
REPORT = """
import json
from allauth.account import app_settings
from django.conf import settings
from django.core.management import get_commands
from django.urls import NoReverseMatch, reverse

def google_login_url():
    try:
        return reverse('google_login')
    except NoReverseMatch:
        return None

print(json.dumps({
    'database': settings.DATABASES['default']['ENGINE'],
    'persistent': [settings.DATABASES['default'].get('CONN_MAX_AGE'), settings.DATABASES['default'].get('CONN_HEALTH_CHECKS'), settings.DATABASES['default'].get('OPTIONS', {}).get('pool')],
    'debug': settings.DEBUG,
    'data': str(settings.DATA_DIR),
    'origin': settings.APP_ORIGIN,
    'origins': settings.CSRF_TRUSTED_ORIGINS,
    'cookie': settings.SESSION_COOKIE_NAME,
    'secure': settings.SESSION_COOKIE_SECURE,
    'fixtures': any(name in get_commands() for name in ('create_fixture_workspaces', 'reset_development_data', 'setup_development_users')),
    'deployment_accounts': all(name in get_commands() for name in ('provision_user', 'setup_configured_users')),
    'rate_limits': bool(app_settings.RATE_LIMITS),
    'google_login': google_login_url(),
    'email_signup': [settings.EMAIL_SIGNUP_ENABLED, settings.ACCOUNT_EMAIL_VERIFICATION],
    'email_backend': settings.EMAIL_BACKEND.rsplit('.', 2)[-2],
    'email_tls': [settings.EMAIL_USE_TLS, settings.EMAIL_USE_SSL],
    'email_values': [settings.EMAIL_HOST, settings.DEFAULT_FROM_EMAIL, settings.EMAIL_HOST_USER, settings.EMAIL_HOST_PASSWORD],
}))
"""
LOGGING_REPORT = """
import json, logging
from pathlib import Path
import remdo
def formatters(name):
    logger = logging.getLogger(name)
    while logger and not logger.handlers:
        logger = logger.parent
    return [type(h.formatter).__name__ for h in (logger.handlers if logger else [])]
backend = Path(remdo.__file__).resolve().parents[1]
print(json.dumps({path.parent.name: formatters(path.parent.name + '.module') for path in backend.glob('*/__init__.py')}))
"""
PASSWORD_REPORT = """
import json
from django.contrib.auth.hashers import make_password, check_password
password = make_password('configuration-test-password')
print(json.dumps({
    'algorithm': password.split('$')[0],
    'valid': check_password('configuration-test-password', password),
    'wrong_valid': check_password('wrong-password', password),
}))
"""
CLIENT_IP_REPORT = """
import json
from allauth.account.adapter import get_adapter
from django.core.exceptions import PermissionDenied
from django.test import RequestFactory

def address(headers):
    request = RequestFactory().get('/', REMOTE_ADDR='127.0.0.1', headers=headers)
    try:
        return get_adapter().get_client_ip(request)
    except PermissionDenied:
        return 'denied'

print(json.dumps([
    address({'X-Forwarded-For': '192.0.2.99, 198.51.100.1',
             'CF-Connecting-IP': '203.0.113.1'}),
    address({'X-Forwarded-For': '198.51.100.1'}),
    address({'X-Forwarded-For': '198.51.100.1', 'CF-Connecting-IP': 'invalid'}),
]))
"""


class FakeIngest:
    """Records envelopes posted to a Sentry-compatible envelope endpoint."""

    def __init__(self):
        self.received = []
        ingest = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                if self.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                ingest.received.append((self.path, body))
                self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def log_message(self, *args):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.dsn = f"http://publickey@127.0.0.1:{self.server.server_port}/7"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def items(self):
        return [
            (json.loads(header)["type"], json.loads(item))
            for _, body in self.received
            for header, item in zip(body.splitlines()[1::2], body.splitlines()[2::2])
        ]


class ConfigurationTests(SimpleTestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.env = {
            "PATH": "",
            "DATA_DIR": self.directory.name,
            "AUTH_SECRET": "configuration-test-auth-" + "x" * 32,
            "APP_ORIGIN": "https://remdo.example",
            "COLLAB_INTERNAL_SECRET": "configuration-test-collab-" + "x" * 32,
            "COLLAB_SERVER_PORT": "4004",
        }

    def settings(self, report=REPORT, **overrides):
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / "backend/manage.py"),
                "shell",
                "--no-imports",
                "-c",
                report,
            ],
            env={**self.env, **overrides},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def reporting_probe(self, scenario, **overrides):
        result = subprocess.run(
            [sys.executable, "-m", "remdo.reporting_probes", scenario],
            cwd=ROOT / "backend",
            env={**self.env, **overrides},
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_database_selection(self):
        self.assertEqual(self.settings()["database"], "django.db.backends.sqlite3")
        postgres = self.settings(DATABASE_URL="postgresql://test:testing@localhost/remdo")
        self.assertEqual(postgres["database"], "django.db.backends.postgresql")
        self.assertEqual(postgres["persistent"], [0, True, True])

    def test_openai_apps_challenge_environment(self):
        report = """
import json
from django.test import Client
response = Client(HTTP_HOST='remdo.example').get('/.well-known/openai-apps-challenge')
print(json.dumps({'status': response.status_code, 'body': response.content.decode() if response.status_code == 200 else None}))
"""
        self.assertEqual(self.settings(report=report), {"status": 404, "body": None})
        for token in ("verification-token", "  verification-token.<&>\n", ""):
            with self.subTest(token=token):
                self.assertEqual(
                    self.settings(report=report, OPENAI_APPS_CHALLENGE=token),
                    {"status": 200 if token else 404, "body": token or None},
                )

    def test_production_client_address_trust_matches_the_hosting_boundary(self):
        for environment, expected in (
            ({}, ["198.51.100.1"] * 3),
            ({"PORT": "8080"}, ["198.51.100.1"] * 3),
            ({"RENDER": "true", "PORT": "8080"}, ["203.0.113.1", "denied", "denied"]),
            ({"RENDER": "true", "DJANGO_SETTINGS_MODULE": "remdo.development"}, ["127.0.0.1"] * 3),
        ):
            with self.subTest(environment=environment):
                self.assertEqual(self.settings(report=CLIENT_IP_REPORT, **environment), expected)

    def test_application_diagnostics_reach_the_request_error_formatter(self):
        # Without a root handler an application logger falls through to Django's
        # last-resort handler, which emits unformatted text beside the JSON
        # diagnostics every other production log line uses.
        result = self.settings(report=LOGGING_REPORT)

        self.assertIn("workspaces", result)
        self.assertEqual(result, dict.fromkeys(result, ["RequestErrorFormatter"]))

    def test_google_sign_in_is_routed_only_with_credentials(self):
        self.assertIsNone(self.settings()["google_login"])
        self.assertEqual(
            self.settings(GOOGLE_CLIENT_ID="client", GOOGLE_CLIENT_SECRET="secret")["google_login"],
            "/accounts/google/login/",
        )

    def test_email_sign_in_is_enabled_only_with_a_mail_host(self):
        self.assertEqual(self.settings()["email_signup"], [False, "none"])
        enabled = self.settings(EMAIL_HOST="smtp.example", DEFAULT_FROM_EMAIL="hello@remdo.example")
        self.assertEqual(enabled["email_signup"], [True, "mandatory"])
        self.assertEqual(enabled["email_tls"], [True, False])

    def test_mail_settings_are_trimmed_like_other_environment_values(self):
        result = self.settings(
            EMAIL_HOST=" smtp.example ",
            DEFAULT_FROM_EMAIL=" hello@remdo.example ",
            EMAIL_HOST_USER=" user ",
            EMAIL_HOST_PASSWORD=" secret ",
        )
        self.assertEqual(
            result["email_values"], ["smtp.example", "hello@remdo.example", "user", "secret"]
        )

    def test_implicit_tls_ports_use_ssl_instead_of_starttls(self):
        mail = {"EMAIL_HOST": "smtp.example", "DEFAULT_FROM_EMAIL": "hello@remdo.example"}
        for port, expected in (
            ("587", [True, False]),
            ("465", [False, True]),
            ("2465", [False, True]),
        ):
            with self.subTest(port=port):
                self.assertEqual(self.settings(EMAIL_PORT=port, **mail)["email_tls"], expected)

    def test_development_prints_mail_while_production_sends_it(self):
        mail = {"EMAIL_HOST": "smtp.example", "DEFAULT_FROM_EMAIL": "hello@remdo.example"}
        self.assertEqual(self.settings(**mail)["email_backend"], "smtp")
        development = self.settings(
            DJANGO_SETTINGS_MODULE="remdo.development", EMAIL_BACKEND="", **mail
        )
        self.assertEqual(development["email_backend"], "console")
        smtp = "django.core.mail.backends.smtp.EmailBackend"
        sending = self.settings(
            DJANGO_SETTINGS_MODULE="remdo.development", EMAIL_BACKEND=smtp, **mail
        )
        self.assertEqual(sending["email_backend"], "smtp")
        testing = self.settings(DJANGO_SETTINGS_MODULE="remdo.testing", EMAIL_BACKEND=smtp, **mail)
        self.assertEqual(testing["email_backend"], "console")
        self.assertFalse(testing["email_signup"][0])

    def test_native_management_defaults_to_production_without_node(self):
        result = self.settings(NODE_ENV="development")
        self.assertFalse(result["debug"])
        self.assertFalse(result["fixtures"])
        self.assertTrue(result["deployment_accounts"])
        # Production sign-in retains allauth's rate limits; development disables them.
        self.assertTrue(result["rate_limits"])
        self.assertTrue(result["secure"])
        self.assertEqual(result["origins"], ["https://remdo.example"])
        self.assertEqual(result["cookie"], "remdo_session_443")

    def test_frontend_build_mode_does_not_change_development_settings(self):
        result = self.settings(
            DJANGO_SETTINGS_MODULE="remdo.development",
            NODE_ENV="production",
            APP_ORIGIN="http://browser-visible.test:5300",
        )
        self.assertTrue(result["debug"])
        self.assertTrue(result["fixtures"])
        self.assertTrue(result["deployment_accounts"])
        self.assertFalse(result["rate_limits"])
        self.assertFalse(result["secure"])
        self.assertEqual(result["cookie"], "remdo_session_5300")
        self.assertIn("http://127.0.0.1:5300", result["origins"])

    def test_fast_password_hashing_is_confined_to_test_settings(self):
        for module, algorithm in (
            ("remdo.settings", "pbkdf2_sha256"),
            ("remdo.development", "pbkdf2_sha256"),
            ("remdo.testing", "md5"),
        ):
            with self.subTest(module=module):
                result = self.settings(
                    report=PASSWORD_REPORT,
                    DJANGO_SETTINGS_MODULE=module,
                    NODE_ENV="test",
                )
                self.assertEqual(result["algorithm"], algorithm)
                self.assertTrue(result["valid"])
                self.assertFalse(result["wrong_valid"])

    def test_separate_working_directories_resolve_isolated_stacks(self):
        results = []
        for base in (5100, 7100):
            checkout = Path(self.directory.name) / str(base)
            (checkout / "tools/lib").mkdir(parents=True)
            shutil.copy(ROOT / "tools/lib/env-file.sh", checkout / "tools/lib/env-file.sh")
            for script in ("env.sh", "env.defaults.sh"):
                shutil.copy(ROOT / "tools" / script, checkout / "tools" / script)
            (checkout / ".env").write_text(f"PORT_BASE={base}\nHOST=127.0.0.1\n")
            result = subprocess.run(
                [
                    str(checkout / "tools/env.sh"),
                    sys.executable,
                    str(ROOT / "backend/manage.py"),
                    "shell",
                    "--no-imports",
                    "-c",
                    REPORT,
                ],
                cwd=checkout,
                env={"PATH": os.defpath, "NODE_ENV": "production"},
                capture_output=True,
                text=True,
                check=True,
            )
            results.append(json.loads(result.stdout))
            self.assertEqual(results[-1]["data"], str(checkout / "data"))
            self.assertEqual(results[-1]["origin"], f"http://127.0.0.1:{base}")
            self.assertEqual(results[-1]["cookie"], f"remdo_session_{base}")
        self.assertNotEqual(results[0]["cookie"], results[1]["cookie"])

    def test_error_reporting_follows_the_dsn_except_under_verification(self):
        dsn = "https://publickey@ingest.example/7"
        report = (
            "import json; from django.conf import settings; print(json.dumps(settings.SENTRY_DSN))"
        )
        for module, expected in (
            ("remdo.settings", dsn),
            ("remdo.development", dsn),
            ("remdo.testing", ""),
        ):
            with self.subTest(module=module):
                self.assertEqual(
                    self.settings(
                        report=report,
                        DJANGO_SETTINGS_MODULE=module,
                        SENTRY_DSN=dsn,
                    ),
                    expected,
                )

    def test_production_failures_are_reported_without_confidential_request_data(self):
        ingest = FakeIngest()
        self.addCleanup(ingest.close)

        statuses = self.reporting_probe(
            "exceptions",
            SENTRY_DSN=ingest.dsn,
            BUILD_REVISION="reporting-test-revision",
        )

        self.assertEqual(statuses, ["500 Internal Server Error", "400 Bad Request"])
        items = ingest.items()
        [event] = [item for kind, item in items if kind == "event"]
        self.assertEqual(event["tags"]["http.status_code"], 500)
        [exception] = event["exception"]["values"]
        self.assertEqual(exception["type"], "RuntimeError")
        self.assertEqual(exception["value"], "reported-exception-message")
        self.assertEqual(event["release"], "reporting-test-revision")
        self.assertEqual(event["environment"], "remdo.example")
        self.assertEqual(event["request"]["url"], "https://remdo.example/fail/<str:document>")
        self.assertEqual(
            {key.lower(): value for key, value in event["request"]["headers"].items()},
            {"user-agent": "reporting-test-agent"},
        )
        self.assertNotIn("private-", json.dumps(items))
        self.assertNotIn("198.51.100.7", json.dumps(items))

    def test_http_errors_reach_sentry_without_private_urls(self):
        ingest = FakeIngest()
        self.addCleanup(ingest.close)
        result = self.reporting_probe(
            "http-errors",
            SENTRY_DSN=ingest.dsn,
            GOOGLE_CLIENT_ID="test-client",
            GOOGLE_CLIENT_SECRET="private-client-secret",
        )
        self.assertEqual(
            result["statuses"],
            [200, 201, 204, 302, 304, 400, 401, 403, 404, 410, 429, 500, 503, 599],
        )
        self.assertEqual(result["callback_statuses"], [401, 401, 401])
        events = [event for kind, event in ingest.items() if kind == "event"]
        responses = [event for event in events if event.get("message") == "HTTP error response"]
        status_route = "status/<int:code>/<str:document>"
        self.assertCountEqual(
            [
                (event["tags"]["http.route"], event["tags"]["http.status_code"], event["level"])
                for event in responses
            ],
            [
                (status_route, 500, "error"),
                (status_route, 503, "error"),
                (status_route, 503, "error"),
                (status_route, 599, "error"),
                ("", 503, "error"),
                ("^pages/(?P<slug>[a-z-]+)/$", 503, "error"),
                ("accounts/google/login/callback/", 401, "warning"),
                ("accounts/google/login/callback/", 401, "warning"),
                ("accounts/google/login/callback/", 401, "warning"),
            ],
        )
        diagnostic = next(event for event in events if event.get("exception"))
        self.assertEqual(len(events), len(responses) + 1)
        self.assertEqual(diagnostic["level"], "error")
        self.assertNotIn("http.status_code", diagnostic["tags"])
        by_route = {event["tags"]["http.route"]: event for event in responses}
        callbacks = [
            event
            for event in responses
            if event["tags"]["http.route"] == "accounts/google/login/callback/"
        ]
        for callback in callbacks:
            self.assertEqual(callback["tags"]["auth.cause"], "state-lost")
            self.assertEqual(
                callback["fingerprint"],
                ["http-response", "GET", "accounts/google/login/callback/", "401", "state-lost"],
            )
        self.assertCountEqual(
            [
                (
                    event["tags"]["auth.state_present"],
                    event["tags"]["auth.code_present"],
                    event["tags"]["auth.session_cookie_present"],
                    event["tags"].get("auth.provider_error"),
                )
                for event in callbacks
            ],
            [
                ("true", "true", "false", None),
                ("false", "false", "true", "other"),
                ("false", "false", "false", None),
            ],
        )
        self.assertEqual(by_route[""]["request"]["url"], "https://remdo.example/")
        self.assertEqual(
            by_route["^pages/(?P<slug>[a-z-]+)/$"]["request"]["url"],
            "https://remdo.example/%5Epages/%28%3FP<slug>%5Ba-z-%5D%2B%29/%24",
        )
        repeated = [
            event
            for event in responses
            if event["tags"]["http.route"] == status_route
            and event["tags"]["http.status_code"] == 503
        ]
        self.assertEqual(len(repeated), 2)
        self.assertEqual(repeated[0]["fingerprint"], repeated[1]["fingerprint"])
        self.assertNotEqual(repeated[0]["tags"]["request_id"], repeated[1]["tags"]["request_id"])
        self.assertNotIn("private-", json.dumps(events))

    def test_streaming_failures_omit_confidential_request_urls(self):
        ingest = FakeIngest()
        self.addCleanup(ingest.close)
        self.assertEqual(
            self.reporting_probe("streaming-failure", SENTRY_DSN=ingest.dsn), ["200 OK"]
        )
        [event] = [item for kind, item in ingest.items() if kind == "event"]
        exception = event["exception"]["values"][-1]
        self.assertEqual(exception["value"], "reported-streaming-exception")
        self.assertNotIn("private-", json.dumps(ingest.items()))

    def test_mcp_failures_are_reported_without_confidential_request_data(self):
        ingest = FakeIngest()
        self.addCleanup(ingest.close)
        self.assertEqual(
            self.reporting_probe("mcp-failure", SENTRY_DSN=ingest.dsn),
            {
                "auth_status": 500,
                "tool_status": 200,
                "tool_error": "INTERNAL: RemDo could not complete the request.",
            },
        )
        events = [item for kind, item in ingest.items() if kind == "event"]
        self.assertCountEqual(
            [event["exception"]["values"][-1]["value"] for event in events],
            ["reported-mcp-exception", "reported-tool-exception"],
        )
        self.assertNotIn("private-", json.dumps(events))

    def test_logged_errors_are_reported_as_events(self):
        ingest = FakeIngest()
        self.addCleanup(ingest.close)
        self.reporting_probe("logged-error", SENTRY_DSN=ingest.dsn)
        [(kind, event)] = ingest.items()
        self.assertEqual(kind, "event")
        self.assertEqual(event["logger"], "uvicorn.error")
        self.assertEqual(event["exception"]["values"][-1]["value"], "reported-logged-exception")

    def test_http_reporting_is_not_loaded_without_a_dsn(self):
        self.assertEqual(
            self.reporting_probe("disabled"),
            {
                "status": 503,
                "loaded": {
                    "remdo.error_reporting": False,
                    "remdo.http_reporting": False,
                    "sentry_sdk": False,
                },
            },
        )

    def test_public_configuration_identifies_running_build(self):
        for revision in ("0123456789abcdef0123456789abcdef01234567", ""):
            with self.subTest(revision=revision), override_settings(BUILD_REVISION=revision):
                response = self.client.get("/api/config")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["buildRevision"], revision)
                self.assertIn("no-store", response.headers["Cache-Control"])

    def test_public_configuration_exposes_the_reporting_project(self):
        dsn = "https://publickey@ingest.example/7"
        for configured in ("", dsn):
            with self.subTest(configured=configured), override_settings(SENTRY_DSN=configured):
                configuration = self.client.get("/api/config").json()
                self.assertEqual(configuration["errorReportingDsn"], configured)

    def test_invalid_backend_configuration_fails_at_startup(self):
        for overrides, message in (
            ({"DATA_DIR": ""}, "DATA_DIR is required"),
            ({"DATABASE_URL": "mysql://localhost/remdo"}, "DATABASE_URL must select PostgreSQL"),
            ({"APP_ORIGIN": "https://remdo.example/path"}, "APP_ORIGIN must be an exact"),
            ({"APP_ORIGIN": "http://user:password@localhost"}, "APP_ORIGIN must be an exact"),
            ({"GOOGLE_CLIENT_ID": "client"}, "must be set together"),
            ({"GOOGLE_CLIENT_SECRET": "secret"}, "must be set together"),
            ({"EMAIL_HOST": "smtp.example"}, "DEFAULT_FROM_EMAIL is required"),
            *(
                (
                    {
                        "EMAIL_HOST": "smtp.example",
                        "DEFAULT_FROM_EMAIL": "a@b.test",
                        "EMAIL_PORT": port,
                    },
                    "EMAIL_PORT must be a port number",
                )
                for port in ("smtp", "0", "65536")
            ),
            ({"SENTRY_DSN": "not-a-dsn"}, "SENTRY_DSN must be a Sentry DSN"),
            (
                {"SENTRY_DSN": "https://publickey@ingest.example/7 "},
                "SENTRY_DSN must be a Sentry DSN",
            ),
            (
                {"SENTRY_DSN": "https://public:secret@ingest.example/7"},
                "SENTRY_DSN must not include a secret key",
            ),
        ):
            with self.subTest(overrides=overrides):
                result = subprocess.run(
                    [sys.executable, str(ROOT / "backend/manage.py"), "check"],
                    env={**self.env, **overrides},
                    capture_output=True,
                    text=True,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(message, result.stderr)

    def test_production_request_errors_are_visible_without_confidential_data(self):
        report = """
import json
import logging
from types import ModuleType
from django.http import HttpResponse
from django.test import Client, override_settings
from django.urls import path

def fail(request, document):
    confidential_local = 'private-local-value'
    try:
        raise ValueError('private-cause-message')
    except ValueError as cause:
        raise RuntimeError('private-exception-message') from cause

def unavailable(request, document):
    return HttpResponse('private-response-body', status=503)

routes = ModuleType('diagnostic_routes')
routes.urlpatterns = [path('fail/<str:document>', fail), path('unavailable/<str:document>', unavailable)]
with override_settings(ROOT_URLCONF=routes):
    client = Client(raise_request_exception=False)
    client.cookies['private-cookie-name'] = 'private-cookie-value'
    responses = [client.post(
        '/' + route + '/private-document-id?private-query=value',
        {'private-form-field': 'private-form-value'},
        HTTP_HOST='remdo.example',
        HTTP_AUTHORIZATION='Bearer private-token',
    ).status_code for route in ('fail', 'unavailable')]
    responses.append(client.get('/', HTTP_HOST='private-invalid-host.example').status_code)
    responses.append(client.get('/private-missing', HTTP_HOST='remdo.example').status_code)
logging.getLogger('django.db.backends').warning('unrelated-django-warning')
print(json.dumps(responses))
"""
        result = subprocess.run(
            [
                sys.executable,
                str(ROOT / "backend/manage.py"),
                "shell",
                "--no-imports",
                "-c",
                report,
            ],
            env=self.env,
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [500, 503, 400, 404])
        records = [json.loads(line) for line in result.stderr.splitlines()]
        self.assertEqual(len(records), 3, records)
        self.assertEqual([record["status"] for record in records], [500, 503, 400])
        self.assertEqual(records[0]["exception"], "RuntimeError")
        self.assertTrue(any(frame["function"] == "fail" for frame in records[0]["frames"]))
        self.assertTrue(all(frame["line"] > 0 for frame in records[0]["frames"]))
        self.assertEqual(records[1]["logger"], "django.request")
        self.assertEqual(records[2]["exception"], "DisallowedHost")
        self.assertNotIn("private-", result.stderr)


class DefaultTestLabelTests(SimpleTestCase):
    # Discovery from the repository root finds no tests and still exits 0, so an
    # invocation without a label must fall back to the application suites rather
    # than report success having verified nothing.
    def test_an_invocation_without_a_label_verifies_the_application_suites(self):
        runner = DefaultLabelTestRunner()

        self.assertGreater(runner.build_suite([]).countTestCases(), 0)
        self.assertEqual(
            runner.build_suite([]).countTestCases(),
            runner.build_suite(list(DEFAULT_TEST_LABELS)).countTestCases(),
        )

    def test_an_explicit_label_is_not_replaced_by_the_default(self):
        runner = DefaultLabelTestRunner()

        selected = runner.build_suite(["remdo"]).countTestCases()

        self.assertGreater(selected, 0)
        self.assertLess(selected, runner.build_suite([]).countTestCases())
