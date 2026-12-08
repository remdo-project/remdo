"""Read-only Git access to notebooks over Git's smart HTTP protocol."""

import gzip
import zlib
from io import BytesIO

from accounts.git_tokens import user_for
from allauth.core.internal.httpkit import extract_basic_auth
from django.http import HttpResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST
from dulwich.errors import GitProtocolError
from dulwich.protocol import Protocol, ReceivableProtocol
from dulwich.refs import DictRefsContainer
from dulwich.repo import MemoryRepo
from dulwich.server import Backend, UploadPackHandler

from . import store
from .models import Workspace

UPLOAD_PACK = "git-upload-pack"
# Far above what negotiating a notebook's history sends, and a gzip body can expand far beyond
# its own size.
MAX_REQUEST_BYTES = 10 * 1024 * 1024


class RequestTooLarge(Exception):
    pass


class _Limited:
    def __init__(self, stream):
        self.stream = stream
        self.remaining = MAX_REQUEST_BYTES

    def read(self, size=-1):
        if size < 0 or size > self.remaining:
            size = self.remaining + 1
        data = self.stream.read(size)
        self.remaining -= len(data)
        if self.remaining < 0:
            raise RequestTooLarge
        return data


class _Backend(Backend):
    def __init__(self, workspace, refs=None):
        objects = store.SealedObjects(workspace, preload=refs is None)
        if refs is None:
            # A save after the client read the refs may have moved the head since, so any
            # sealed revision is a valid want. These refs are never advertised.
            refs = {b"refs/sealed/" + oid: oid for oid in objects.commits()}
        self.repo = MemoryRepo()
        self.repo.object_store = objects
        self.repo.refs = DictRefsContainer(refs)

    def open_repository(self, path):
        return self.repo


def _plain(status, message):
    return HttpResponse(f"{message}\n", status=status, content_type="text/plain; charset=utf-8")


def _readable_notebook(request, notebook_id):
    """The notebook the request's Git token may read, or the response refusing the request.

    Only a Git token authenticates, so a browser session can't trigger the seal a fetch makes.
    Authentication comes first, so a refusal reveals nothing about a notebook to a caller
    without a valid token.
    """
    _, token = extract_basic_auth(request.headers)
    user = user_for(token) if token else None
    if user is None:
        response = _plain(
            401, "Invalid or expired Git token." if token else "A Git token is required."
        )
        response["WWW-Authenticate"] = 'Basic realm="RemDo"'
        return None, response
    workspace = Workspace.objects.accessible_to(user).filter(pk=notebook_id).first()
    if workspace is None:
        return None, _plain(404, "Repository not found.")
    return workspace, None


@never_cache
@require_GET
def info_refs(request, notebook_id):
    workspace, refusal = _readable_notebook(request, notebook_id)
    if refusal:
        return refusal
    service = request.GET.get("service")
    if service == "git-receive-pack":
        return _plain(403, "RemDo Git access is read-only.")
    if service != UPLOAD_PACK:
        return _plain(403, "RemDo serves Git's smart HTTP protocol only.")
    # The advertised head must never change, or the client's next pull wouldn't fast-forward.
    head = store.seal(workspace)
    refs = {b"HEAD": b"ref: refs/heads/main", b"refs/heads/main": head.encode()} if head else {}
    output = BytesIO()
    proto = Protocol(BytesIO().read, output.write)
    proto.write_pkt_line(f"# service={UPLOAD_PACK}\n".encode())
    proto.write_pkt_line(None)
    UploadPackHandler(
        _Backend(workspace, refs), ["/"], proto, stateless_rpc=True, advertise_refs=True
    ).handle()
    return HttpResponse(
        output.getvalue(), content_type=f"application/x-{UPLOAD_PACK}-advertisement"
    )


@csrf_exempt
@never_cache
@require_POST
def upload_pack(request, notebook_id):
    workspace, refusal = _readable_notebook(request, notebook_id)
    if refusal:
        return refusal
    if request.content_type != f"application/x-{UPLOAD_PACK}-request":
        return _plain(400, "Invalid Content-Type.")
    body = (
        gzip.GzipFile(fileobj=request)
        if request.headers.get("Content-Encoding") == "gzip"
        else request
    )
    output = BytesIO()
    try:
        UploadPackHandler(
            _Backend(workspace),
            ["/"],
            ReceivableProtocol(_Limited(body).read, output.write),
            stateless_rpc=True,
        ).handle()
    except RequestTooLarge:
        return _plain(413, "Git request too large.")
    except GitProtocolError, gzip.BadGzipFile, zlib.error, EOFError:
        return _plain(400, "Invalid Git request.")
    return HttpResponse(output.getvalue(), content_type=f"application/x-{UPLOAD_PACK}-result")
