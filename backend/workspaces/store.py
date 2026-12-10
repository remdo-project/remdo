"""Workspace files and history: the only module that writes workspace files."""

import hashlib
import stat
import unicodedata
from dataclasses import dataclass
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from dulwich.index import commit_tree
from dulwich.object_store import BaseObjectStore, MemoryObjectStore
from dulwich.objects import Blob, Commit, ShaFile, Tree, sha_to_hex

from .models import FILE_MAX_BYTES, PATH_MAX_LENGTH, GitObject, Workspace

# A workspace's one document, until multi-file workspaces return.
README = "README.md"
START_MESSAGE = "Start the notebook"
CONTINUE_WITHIN = timedelta(minutes=2)
# A Git identity's name can't hold these, or the commit header doesn't parse.
IDENT_FORBIDDEN = str.maketrans("", "", "<>\n\0")
OPEN_AT_MOST = timedelta(minutes=10)
FILE_MODE = stat.S_IFREG | 0o644


class StoreError(ValueError):
    pass


class StaleFile(StoreError):
    """A file, or the files under a folder, changed since the caller read them.

    `current` is the file's blob ID or the folder's listing version, as it is now.
    """

    def __init__(self, message, path, current, folder=False):
        super().__init__(message)
        self.path = path
        self.current = current
        self.folder = folder


class NoChanges(StoreError):
    pass


class InvalidPath(StoreError):
    pass


class PathTaken(InvalidPath):
    """An added path collides with what's stored; `occupants` maps what holds it to its version."""

    def __init__(self, message, path, occupants):
        super().__init__(message)
        self.path = path
        self.occupants = occupants


class InvalidContent(StoreError):
    pass


WINDOWS_RESERVED_NAMES = {"con", "prn", "aux", "nul", "conin$", "conout$"} | {
    f"{device}{number}"
    for device in ("com", "lpt")
    for number in [*"0123456789", *"\u00b9\u00b2\u00b3"]
}
GIT_RESERVED_NAMES = {".git", "git~1"}
SEGMENT_MAX_BYTES = 255
WINDOWS_FORBIDDEN_CHARS = set('<>:"|?*\\')


@dataclass(frozen=True)
class File:
    """A file's content and blob ID; both are None when the path doesn't exist.

    Pass `blob_hash` back to `commit` as the expected content for this path.
    """

    path: str
    content: bytes | None
    blob_hash: str | None


def normalize_path(path):
    if not isinstance(path, str):
        raise InvalidPath("Path must be text.")
    path = unicodedata.normalize("NFC", path)
    if any(unicodedata.category(char) == "Cs" for char in path):
        raise InvalidPath("Path must be valid Unicode text.")
    # Windows measures paths in UTF-16 units; the limit leaves room within its default
    # 260-unit maximum for the folder a workspace is cloned into.
    if not path or len(path.encode("utf-16-le")) // 2 > PATH_MAX_LENGTH:
        raise InvalidPath(f"Path must have 1 to {PATH_MAX_LENGTH} characters.")
    if any(unicodedata.category(char) == "Cc" or char in WINDOWS_FORBIDDEN_CHARS for char in path):
        raise InvalidPath("Path can't contain control characters or any of <>:\"|?*\\.")
    for segment in path.split("/"):
        if segment in ("", ".", ".."):
            raise InvalidPath("Path must be relative, with no empty, '.' or '..' segments.")
        if len(segment.encode()) > SEGMENT_MAX_BYTES:
            raise InvalidPath(f"Path segment {segment[:40]!r}... is longer than filesystems allow.")
        # Windows can't check out these names, so a clone there would fail.
        device = segment.split(".")[0].rstrip(" ").casefold()
        if segment[-1] in ". " or device in WINDOWS_RESERVED_NAMES:
            raise InvalidPath(f"Path segment {segment!r} isn't valid on Windows.")
        # Git refuses these on checkout, ignoring case and the invisible characters macOS drops.
        visible = "".join(char for char in segment if unicodedata.category(char) != "Cf")
        if visible.casefold() in GIT_RESERVED_NAMES:
            raise InvalidPath(f"Path segment {segment!r} is reserved by Git.")
    return path


def normalize_folder(path):
    """Normalize a folder path, where "" is the whole workspace."""
    return normalize_path(path) if path else ""


def blob_hash(content):
    """The Git blob ID of `content`, which is the version of a file holding it."""
    return _blob(content).id.decode()


def _blob(content):
    if not isinstance(content, bytes):
        raise InvalidContent("Content must be bytes.")
    if len(content) > FILE_MAX_BYTES:
        raise InvalidContent(f"Files are limited to {FILE_MAX_BYTES} bytes.")
    return Blob.from_string(content)


def version(workspace, path):
    """The blob ID a file reads as, without its content; None when it doesn't exist."""
    return _head_files(workspace).get(normalize_path(path))


@transaction.atomic
def read(workspace, path):
    path = normalize_path(path)
    blob = _head_files(workspace).get(path)
    if blob is None:
        return File(path, None, None)
    return File(path, contents(workspace, [blob])[blob], blob)


def contents(workspace, hashes):
    """The content of each blob ID that is still kept; content no file or revision holds goes."""
    return {
        oid: bytes(data)
        for oid, data in GitObject.objects.filter(
            workspace=workspace, oid__in=set(hashes), type=Blob.type_num
        ).values_list("oid", "data")
    }


@dataclass(frozen=True)
class Listing:
    """The files under a folder, mapped to their blob IDs.

    Pass `version` back to `commit` as the listing expected under this folder.
    """

    files: dict[str, str]
    version: str


def under(path, folder):
    """Whether `path` is inside `folder`, where "" is the whole workspace."""
    return not folder or path.startswith(f"{folder}/")


def _files_under(files, folder):
    return {path: blob for path, blob in sorted(files.items()) if under(path, folder)}


def listing_version(files):
    """The version of a listing whose `files` map each path to its blob ID."""
    lines = "".join(f"{hash_} {path}\n" for path, hash_ in sorted(files.items()))
    return hashlib.sha256(lines.encode()).hexdigest()


def list_paths(workspace, folder=""):
    files = _files_under(_head_files(workspace), normalize_folder(folder))
    return Listing(files, listing_version(files))


def commit(workspace, author, message, changes, folders=None, continuing=False):
    """Apply `changes` as one new revision on top of the head, or, for a continuing commit such
    as a live document's save, add them to the open head (docs/specs/notebooks/store.md).

    `changes` maps each path to `(expected, content)`: `expected` is the blob ID the caller
    read, or None for a file it saw missing, and `content` is the new bytes, or None to delete
    the file. `folders` maps a folder to the listing version the caller read. Raises StaleFile,
    writing nothing, when any of those files or listings differs from what the caller expects.
    Returns the commit ID of the revision the changes landed in.
    """
    prepared = {}
    for path, (expected, content) in changes.items():
        path = normalize_path(path)
        if path in prepared:
            raise InvalidPath(f"Path {path!r} appears twice.")
        prepared[path] = (expected, None if content is None else _blob(content))
    folders = {normalize_folder(folder): version for folder, version in (folders or {}).items()}
    return _apply(workspace, author, message, prepared, folders, continuing)


@transaction.atomic
def _apply(workspace, author, message, prepared, folders, continuing):
    # Serializes commits per workspace: a row lock on PostgreSQL, and SQLite's IMMEDIATE
    # transactions already allow one writer at a time.
    locked = Workspace.objects.select_for_update().get(pk=workspace.pk)
    files = _blobs_at(locked, locked.head) if locked.head else {}
    for folder, expected in folders.items():
        current = listing_version(_files_under(files, folder))
        if current != expected:
            raise StaleFile(
                f"The files under {folder!r} changed since they were listed.",
                folder,
                current,
                folder=True,
            )
    staged = MemoryObjectStore()
    writes, deletes = {}, set()
    for path, (expected, blob) in prepared.items():
        existing = files.get(path)
        if existing != expected:
            raise StaleFile(f"{path!r} changed since it was read.", path, existing)
        if blob is None:
            if existing is None:
                raise InvalidPath(f"Can't delete missing path {path!r}.")
            deletes.add(path)
        elif blob.id.decode() != existing:
            writes[path] = blob.id.decode()
            staged.add_object(blob)
    if not writes and not deletes:
        raise NoChanges("The changes match the current files.")

    for path in deletes:
        del files[path]
    added = sorted(writes.keys() - files.keys())
    if added:
        _check_namespace(files, added)
    files.update(writes)

    now = timezone.now()
    head = _object(locked, locked.head) if continuing and locked.head_open else None
    amending = head is not None and _takes_more(head, author, now)
    revision = Commit()
    revision.tree = commit_tree(
        staged, [(path.encode(), blob.encode(), FILE_MODE) for path, blob in files.items()]
    )
    revision.author = revision.committer = ident(author)
    revision.commit_time = int(now.timestamp())
    revision.author_timezone = revision.commit_timezone = 0
    if amending:
        revision.parents = head.parents
        revision.author_time = head.author_time
        revision.message = head.message
    else:
        _seal(locked)
        revision.parents = [locked.head.encode()] if locked.head else []
        revision.author_time = revision.commit_time
        revision.message = message.encode()
    staged.add_object(revision)

    written = {oid.decode() for oid in staged}
    stored = set(
        GitObject.objects.filter(workspace=locked, oid__in=written).values_list("oid", flat=True)
    )
    GitObject.objects.bulk_create(
        [
            GitObject(
                workspace=locked,
                oid=oid,
                type=staged[oid.encode()].type_num,
                data=staged[oid.encode()].as_raw_string(),
                provisional=continuing,
            )
            for oid in written - stored
        ]
    )
    if amending:
        # What the open head wrote that this save no longer holds, including its replaced commit.
        kept = {*files.values(), *written}
        GitObject.objects.filter(workspace=locked, provisional=True).exclude(oid__in=kept).delete()

    locked.head = workspace.head = revision.id.decode()
    locked.head_open = workspace.head_open = continuing
    locked.save(update_fields=["head", "head_open"])
    return locked.head


def seal(workspace):
    """Seal the open head, so no commit can change it, and return the head's commit ID. A
    notebook without commits first gets an empty revision, as Git can't learn the branch of a
    repository without one."""
    if workspace.head and not workspace.head_open:
        # A sealed head never changes, so returning it needs no lock.
        return workspace.head
    with transaction.atomic():
        locked = Workspace.objects.select_for_update().get(pk=workspace.pk)
        if locked.head is None:
            _start(locked)
        elif locked.head_open:
            _seal(locked)
        locked.save(update_fields=["head", "head_open"])
    workspace.head, workspace.head_open = locked.head, False
    return locked.head


def _start(locked):
    tree = Tree()
    revision = Commit()
    revision.tree = tree.id
    revision.author = revision.committer = ident(locked.owner)
    revision.author_time = revision.commit_time = int(timezone.now().timestamp())
    revision.author_timezone = revision.commit_timezone = 0
    revision.message = START_MESSAGE.encode()
    GitObject.objects.bulk_create(
        [
            GitObject(
                workspace=locked, oid=obj.id.decode(), type=obj.type_num, data=obj.as_raw_string()
            )
            for obj in (tree, revision)
        ]
    )
    locked.head = revision.id.decode()


def _seal(locked):
    # Sealing keeps what the open head wrote: later saves can no longer replace it.
    if locked.head_open:
        GitObject.objects.filter(workspace=locked, provisional=True).update(provisional=False)
        locked.head_open = False


class SealedObjects(BaseObjectStore):
    """A notebook's sealed objects, served to Git. An open head's rows are left out: its next
    save can drop them, and a fetch never offers it."""

    def __init__(self, workspace, preload=False):
        super().__init__()
        self.rows = GitObject.objects.filter(workspace=workspace, provisional=False)
        # Negotiation walks every commit and a clone reads every tree; they are small, so one
        # query reads them all.
        self.preloaded = (
            {
                oid.encode(): (type_, bytes(data))
                for oid, type_, data in self.rows.filter(
                    type__in=[Commit.type_num, Tree.type_num]
                ).values_list("oid", "type", "data")
            }
            if preload
            else {}
        )

    def commits(self):
        return [oid for oid, (type_, _) in self.preloaded.items() if type_ == Commit.type_num]

    @staticmethod
    def _hex(sha):
        return sha_to_hex(sha) if len(sha) == 20 else sha

    def contains_loose(self, sha):
        sha = self._hex(sha)
        return sha in self.preloaded or self.rows.filter(oid=sha.decode()).exists()

    def get_raw(self, name):
        sha = self._hex(name)
        if sha in self.preloaded:
            return self.preloaded[sha]
        row = self.rows.filter(oid=sha.decode()).values_list("type", "data").first()
        if row is None:
            raise KeyError(sha)
        return row[0], bytes(row[1])

    def iter_unpacked_subset(self, shas, **kwargs):
        # Rows hold whole objects, so a pack has no stored deltas to reuse.
        return iter(())


def ident(user):
    """A user's Git identity: their name, and an address that names the account but discloses no
    email, since history can leave RemDo through clones and pushes."""
    name = user.get_full_name().translate(IDENT_FORBIDDEN).strip() or "RemDo user"
    return f"{name} {_address(user)}".encode()


def _address(user):
    return f"<{user.pk}@users.remdo.invalid>"


def _takes_more(head, author, now):
    """Whether an open head takes a continuing commit's changes instead of being sealed."""
    return (
        head.author.endswith(f" {_address(author)}".encode())
        and head.commit_time > (now - CONTINUE_WITHIN).timestamp()
        and head.author_time > (now - OPEN_AT_MOST).timestamp()
    )


def _object(workspace, oid):
    return _objects(workspace, [oid])[oid]


def _objects(workspace, oids):
    return {
        oid: ShaFile.from_raw_string(type_, bytes(data), sha=oid.encode())
        for oid, type_, data in GitObject.objects.filter(
            workspace=workspace, oid__in=set(oids)
        ).values_list("oid", "type", "data")
    }


def folders_of(path):
    segments = path.split("/")
    return ["/".join(segments[:depth]) for depth in range(1, len(segments))]


class Namespace:
    """Files and folders as a case-insensitive filesystem sees them."""

    def __init__(self, paths=()):
        self.files = {}
        self.folders = {}
        for path in paths:
            self.add(path)

    def conflict(self, path):
        """Why `path` can't be added beside the current files, or None."""
        key = path.casefold()
        if self.files.get(key) == path:
            return f"{path!r} already exists."
        if key in self.files:
            return f"Paths {self.files[key]!r} and {path!r} differ only by case."
        if key in self.folders:
            return f"{path!r} is a folder, so it can't also be a file."
        for folder in folders_of(path):
            folder_key = folder.casefold()
            if folder_key in self.files:
                return f"{self.files[folder_key]!r} is a file, so {path!r} can't be inside it."
            existing = self.folders.get(folder_key)
            if existing and existing[0] != folder:
                return f"Folder {folder!r} differs only by case from {existing[0]!r}."
        return None

    def file(self, path):
        """The file whose path equals `path` ignoring case, or None."""
        return self.files.get(path.casefold())

    def folder(self, path):
        """The folder whose path equals `path` ignoring case, or None."""
        existing = self.folders.get(path.casefold())
        return existing[0] if existing else None

    def is_folder(self, path):
        existing = self.folders.get(path.casefold())
        return existing is not None and existing[0] == path

    def add(self, path):
        self.files[path.casefold()] = path
        for folder in folders_of(path):
            self.folders.setdefault(folder.casefold(), [folder, 0])[1] += 1

    def remove(self, path):
        del self.files[path.casefold()]
        for folder in folders_of(path):
            existing = self.folders[folder.casefold()]
            existing[1] -= 1
            if not existing[1]:
                del self.folders[folder.casefold()]


def occupants(namespace, files, path):
    """The versions of what occupies `path` ignoring case, given `files` mapped to blob IDs."""
    versions = {}
    for key in [path, *folders_of(path)]:
        existing = namespace.file(key)
        if existing in files:
            versions[existing] = files[existing]
    folder = namespace.folder(path)
    if folder and any(under(stored, folder) for stored in files):
        versions[folder] = listing_version(
            {stored: hash_ for stored, hash_ in files.items() if under(stored, folder)}
        )
    return versions


def _check_namespace(files, added):
    """Reject added paths that a case-insensitive filesystem couldn't hold beside `files`."""
    namespace = Namespace(files)
    for path in added:
        reason = namespace.conflict(path)
        if reason:
            raise PathTaken(reason, path, occupants(namespace, files, path))
        namespace.add(path)


@transaction.atomic
def files_at(workspace, revision):
    """Rebuild the files of the revision whose commit ID is `revision`."""
    _lock(workspace)
    blobs = _blobs_at(workspace, revision)
    stored = contents(workspace, blobs.values())
    return {path: stored[blob] for path, blob in blobs.items()}


@transaction.atomic
def _head_files(workspace):
    """The head's files mapped to their blob IDs."""
    head = _lock(workspace)
    return _blobs_at(workspace, head) if head else {}


def _lock(workspace):
    """Lock the workspace row and return its head, so a continuing commit can't drop the open
    head's trees while the caller reads them."""
    return (
        Workspace.objects.select_for_update()
        .filter(pk=workspace.pk)
        .values_list("head", flat=True)
        .first()
    )


def _blobs_at(workspace, revision):
    """The files of the revision whose commit ID is `revision`, mapped to their blob IDs."""
    blobs = {}
    level = {"": _object(workspace, revision).tree.decode()}
    while level:
        trees = _objects(workspace, level.values())
        below = {}
        for prefix, oid in level.items():
            for entry in trees[oid].items():
                path = f"{prefix}{entry.path.decode()}"
                if stat.S_ISDIR(entry.mode):
                    below[f"{path}/"] = entry.sha.decode()
                else:
                    blobs[path] = entry.sha.decode()
        level = below
    return blobs


@dataclass(frozen=True)
class Revision:
    """A revision as history reads it: its commit ID, its author's Git identity, and whether it is
    the open head."""

    id: str
    author: bytes
    open: bool


def history(workspace):
    """The workspace's revisions, newest first. Reading doesn't seal the open head."""
    oid, head_open = Workspace.objects.values_list("head", "head_open").get(pk=workspace.pk)
    revisions = []
    while oid:
        commit = _object(workspace, oid)
        revisions.append(Revision(oid, commit.author, not revisions and head_open))
        oid = commit.parents[0].decode() if commit.parents else None
    return revisions
