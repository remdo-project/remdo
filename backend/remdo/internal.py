"""Loopback collaboration operations, authenticated independently of browser sessions."""

from functools import wraps

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.utils.crypto import constant_time_compare
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET


def internal_only(view):
    @wraps(view)
    def authenticated(request, *args, **kwargs):
        if not constant_time_compare(
            request.headers.get("X-Remdo-Collaboration-Secret", ""), settings.COLLAB_INTERNAL_SECRET
        ):
            return HttpResponse(status=403)
        return view(request, *args, **kwargs)

    return csrf_exempt(never_cache(authenticated))


@internal_only
@require_GET
def session_user(request):
    if (
        not request.user.is_authenticated
        or request.headers.get("Origin") not in settings.CSRF_TRUSTED_ORIGINS
    ):
        return HttpResponse(status=403)
    return JsonResponse({"userId": str(request.user.pk)})
