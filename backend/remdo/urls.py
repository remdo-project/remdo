from accounts.access_tokens import AccessTokenCreateView, NotebookAccessTokenListView
from accounts.app_access import NotebookAppAccessView
from accounts.apps_and_tokens import apps_and_tokens
from accounts.delegated import (
    authorize,
    mcp_user,
    protected_resource_metadata,
    revoke,
    token,
    unavailable,
)
from accounts.views import (
    LoginView,
    admin_logout,
    cancel_confirmation,
    confirm_email_code,
    confirm_login_code,
    continue_with_email,
    google_callback,
    request_login_code,
    signup,
)
from allauth.account.decorators import secure_admin_login
from allauth.account.views import AccountInactiveView
from allauth.socialaccount.providers.google.views import oauth2_login
from allauth.socialaccount.views import login_cancelled
from django.apps import apps
from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.decorators.http import require_safe
from drf_spectacular.views import SpectacularAPIView
from notebooks import git_http, text_format_api
from notebooks import internal as notebook_rooms
from notebooks.views import (
    LinkedNotebookView,
    NotebookLinkView,
    NotebookMemberView,
    NotebookShareView,
    NotebookSharingListView,
)
from notes import views as notes

from . import internal, views
from .app_page import app_page, home_page, keep_me_posted
from .blog import blog_index, blog_post
from .domain_verification import openai_apps_challenge
from .public_pages import SLUG_PATTERN, public_page

NOTEBOOK_ID = r"(?P<notebook_id>[A-Za-z0-9]+)"
GIT_REPOSITORY = rf"{NOTEBOOK_ID}(?:/[^/]+)?\.git"

admin.site.login = secure_admin_login(require_safe(admin.site.login))

urlpatterns = [
    path(".well-known/openai-apps-challenge", openai_apps_challenge),
    path("", home_page),
    path("keep-me-posted/", keep_me_posted),
    path("app-shell/", app_page),
    re_path(r"^n/", app_page),
    re_path(r"^sign-out/?$", app_page),
    path("accounts/login/", LoginView.as_view(), name="account_login"),
    path("accounts/inactive/", AccountInactiveView.as_view(), name="account_inactive"),
    path("accounts/email/", continue_with_email, name="account_continue_with_email"),
    path("accounts/signup/", signup, name="account_signup"),
    path("accounts/logout/", cancel_confirmation, name="account_logout"),
    path("accounts/login/code/", request_login_code, name="account_request_login_code"),
    path("accounts/login/code/confirm/", confirm_login_code, name="account_confirm_login_code"),
    path(
        "accounts/confirm-email/",
        confirm_email_code,
        name="account_email_verification_sent",
    ),
    path("accounts/apps-and-tokens/", apps_and_tokens),
    path(".well-known/oauth-protected-resource/mcp", protected_resource_metadata),
    path("identity/o/authorize", authorize),
    path("identity/o/api/token", token),
    path("identity/o/api/revoke", revoke),
    # Delegated access grants only through the authorization-code flow, and
    # sign-out goes through the app's own flow.
    path("identity/o/device", unavailable),
    path("identity/o/api/device/code", unavailable),
    path("identity/o/logout", unavailable),
    path("", include("allauth.idp.urls")),
    path("admin/logout/", admin_logout),
    path("admin/", admin.site.urls),
    path("api/auth/", include("accounts.headless_urls")),
    path("api/tokens", AccessTokenCreateView.as_view()),
    path("api/health", views.HealthView.as_view()),
    path("api/config", views.ConfigView.as_view()),
    path("api/current-user", views.CurrentUserView.as_view()),
    path("api/mcp/current-user", mcp_user),
    path("api/notebooks", NotebookSharingListView.as_view()),
    re_path(rf"^api/notebooks/{NOTEBOOK_ID}/access$", NotebookShareView.as_view()),
    re_path(
        rf"^api/notebooks/{NOTEBOOK_ID}/members/(?P<member_user_id>[0-9]+)$",
        NotebookMemberView.as_view(),
    ),
    re_path(rf"^api/notebooks/{NOTEBOOK_ID}/link$", NotebookLinkView.as_view()),
    re_path(rf"^api/linked-notebooks/{NOTEBOOK_ID}$", LinkedNotebookView.as_view()),
    re_path(rf"^api/notebooks/{NOTEBOOK_ID}/tokens$", NotebookAccessTokenListView.as_view()),
    re_path(rf"^api/notebooks/{NOTEBOOK_ID}/apps$", NotebookAppAccessView.as_view()),
    path("api/notes", notes.CallView.as_view()),
    path("api/notes/<path:ref>", notes.NoteView.as_view()),
    path("api/text-format/write", text_format_api.WriteView.as_view()),
    path("internal/collaboration/session", internal.session_user),
    path(
        "internal/collaboration/notebooks/<str:workspace_id>/authorize",
        internal.internal_only(notebook_rooms.authorize),
    ),
    path(
        "internal/collaboration/notebooks/<str:workspace_id>/content",
        internal.internal_only(notebook_rooms.content),
    ),
    path("api/schema", SpectacularAPIView.as_view()),
    # A clone URL may end its notebook ID with any name, which names the folder Git clones into.
    re_path(rf"^git/{GIT_REPOSITORY}/info/refs$", git_http.info_refs),
    re_path(rf"^git/{GIT_REPOSITORY}/git-upload-pack$", git_http.upload_pack),
    path("blog/", blog_index, name="blog_index"),
    re_path(rf"^blog/(?P<slug>{SLUG_PATTERN})/$", blog_post, name="blog_post"),
    re_path(rf"^(?P<slug>(?:docs/)?{SLUG_PATTERN})/$", public_page, name="public_page"),
]
if apps.is_installed("allauth.socialaccount.providers.google"):
    urlpatterns += [
        path("accounts/google/login/", oauth2_login, name="google_login"),
        path("accounts/google/login/callback/", google_callback, name="google_callback"),
        path(
            "accounts/social/login/cancelled/",
            login_cancelled,
            name="socialaccount_login_cancelled",
        ),
    ]
if settings.DEBUG:
    urlpatterns.append(path("dev/lexical-demo", app_page))
