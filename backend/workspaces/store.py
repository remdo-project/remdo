"""Workspace files and history: the only module that writes workspace files."""

import hashlib
import stat
import unicodedata
from dataclasses import dataclass
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from dulwich.objects import Blob, Commit, ShaFile, Tree

from .models import FILE_MAX_BYTES, PATH_MAX_LENGTH, GitObject, Workspace, WorkspaceFile

# A workspace's one document, until multi-file workspaces return.
README = "README.md"
CONTINUE_WITHIN = timedelta(minutes=2)
# A Git identity's name can't hold these, or the commit header doesn't parse.
IDENT_FORBIDDEN = str.maketrans("", "", "<>\n\0")
OPEN_AT_MOST = timedelta(minutes=10)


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
    if not isinstance(content, bytes):
        raise InvalidContent("Content must be bytes.")
    if len(content) > FILE_MAX_BYTES:
        raise InvalidContent(f"Files are limited to {FILE_MAX_BYTES} bytes.")
    return Blob.from_string(content).id.decode()


def version(workspace, path):
    """The blob ID a file reads as, without its content; None when it doesn't exist."""
    return (
        WorkspaceFile.objects.filter(workspace=workspace, path=normalize_path(path))
        .values_list("blob", flat=True)
        .first()
    )


def read(workspace, path):
    path = normalize_path(path)
    blob = version(workspace, path)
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


def _files_under(workspace, folder):
    files = WorkspaceFile.objects.filter(workspace=workspace)
    if folder:
        files = files.filter(path__startswith=f"{folder}/")
    return dict(files.order_by("path").values_list("path", "blob"))


def listing_version(files):
    """The version of a listing whose `files` map each path to its blob ID."""
    lines = "".join(f"{hash_} {path}\n" for path, hash_ in sorted(files.items()))
    return hashlib.sha256(lines.encode()).hexdigest()


def list_paths(workspace, folder=""):
    files = _files_under(workspace, normalize_folder(folder))
    return Listing(files, listing_version(files))


def commit(workspace, author, message, changes, folders=None, continuing=False):
    """Apply `changes` as one new revision on top of the head, or, for a continuing commit such
    as a live document's save, add them to the open head (docs/specs/workspaces/store.md).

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
        prepared[path] = (expected, None if content is None else blob_hash(content), content)
    folders = {normalize_folder(folder): version for folder, version in (folders or {}).items()}
    return _apply(workspace, author, message, prepared, folders, continuing)


@transaction.atomic
def _apply(workspace, author, message, prepared, folders, continuing):
    # Serializes commits per workspace: a row lock on PostgreSQL, and SQLite's IMMEDIATE
    # transactions already allow one writer at a time.
    locked = Workspace.objects.select_for_update().get(pk=workspace.pk)
    for folder, expected in folders.items():
        current = listing_version(_files_under(locked, folder))
        if current != expected:
            raise StaleFile(
                f"The files under {folder!r} changed since they were listed.",
                folder,
                current,
                folder=True,
            )
    current = dict(
        WorkspaceFile.objects.filter(workspace=locked, path__in=prepared).values_list(
            "path", "blob"
        )
    )
    writes, deletes, blobs = {}, set(), []
    for path, (expected, hash_, content) in prepared.items():
        existing = current.get(path)
        if existing != expected:
            raise StaleFile(f"{path!r} changed since it was read.", path, existing)
        if hash_ is None:
            if existing is None:
                raise InvalidPath(f"Can't delete missing path {path!r}.")
            deletes.add(path)
        elif hash_ != existing:
            writes[path] = hash_
            blobs.append(Blob.from_string(content))
    if not writes and not deletes:
        raise NoChanges("The changes match the current files.")

    added = sorted(writes.keys() - current.keys())
    if added:
        _check_namespace(locked, added, deletes)

    files = dict(WorkspaceFile.objects.filter(workspace=locked).values_list("path", "blob"))
    for path in deletes:
        del files[path]
    files.update(writes)
    root, trees = _trees(files)

    now = timezone.now()
    head = _objects(locked, [locked.head])[locked.head] if locked.head else None
    amending = continuing and _takes_more(locked, head, author, now)
    revision = Commit()
    revision.tree = root
    revision.author = revision.committer = ident(author)
    revision.commit_time = int(now.timestamp())
    revision.author_timezone = revision.commit_timezone = 0
    if amending:
        revision.parents = head.parents
        revision.author_time = head.author_time
        revision.message = head.message
    else:
        # Sealing keeps what the open head wrote: later saves can no longer replace it.
        GitObject.objects.filter(workspace=locked, provisional=True).update(provisional=False)
        revision.parents = [head.id] if head else []
        revision.author_time = revision.commit_time
        revision.message = message.encode()

    written = [*blobs, *trees, revision]
    stored = set(
        GitObject.objects.filter(
            workspace=locked, oid__in=[obj.id.decode() for obj in written]
        ).values_list("oid", flat=True)
    )
    GitObject.objects.bulk_create(
        [
            GitObject(
                workspace=locked,
                oid=obj.id.decode(),
                type=obj.type_num,
                data=obj.as_raw_string(),
                provisional=continuing,
            )
            for obj in {obj.id: obj for obj in written}.values()
            if obj.id.decode() not in stored
        ]
    )
    if amending:
        # What the open head wrote that this save no longer holds, including its replaced commit.
        kept = {*files.values(), *(obj.id.decode() for obj in written)}
        GitObject.objects.filter(workspace=locked, provisional=True).exclude(oid__in=kept).delete()

    WorkspaceFile.objects.filter(workspace=locked, path__in=deletes).delete()
    WorkspaceFile.objects.bulk_create(
        [WorkspaceFile(workspace=locked, path=path, blob=hash_) for path, hash_ in writes.items()],
        update_conflicts=True,
        unique_fields=["workspace", "path"],
        update_fields=["blob"],
    )
    locked.head = workspace.head = revision.id.decode()
    locked.head_open = workspace.head_open = continuing
    locked.save(update_fields=["head", "head_open"])
    return locked.head


def ident(user):
    """A user's Git identity: their name, and an address that names the account but discloses no
    email, since history can leave RemDo through clones and pushes."""
    name = user.get_full_name().translate(IDENT_FORBIDDEN).strip() or "RemDo user"
    return f"{name} <{user.pk}@users.remdo.invalid>".encode()


def _takes_more(workspace, head, author, now):
    """Whether an open head takes a continuing commit's changes instead of being sealed."""
    return (
        workspace.head_open
        and head.author == ident(author)
        and head.commit_time > (now - CONTINUE_WITHIN).timestamp()
        and head.author_time > (now - OPEN_AT_MOST).timestamp()
    )


def _trees(files):
    """The root tree ID and every tree of `files`, which map each path to its blob ID."""
    root = {}
    for path, blob in files.items():
        *folders, name = path.split("/")
        node = root
        for folder in folders:
            node = node.setdefault(folder, {})
        node[name] = blob
    trees = []

    def build(node):
        tree = Tree()
        for name, entry in node.items():
            if isinstance(entry, dict):
                tree.add(name.encode(), stat.S_IFDIR, build(entry))
            else:
                tree.add(name.encode(), stat.S_IFREG | 0o644, entry.encode())
        trees.append(tree)
        return tree.id

    return build(root), trees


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


def _check_namespace(workspace, added, deleted):
    """Reject added paths that a case-insensitive filesystem couldn't hold beside the rest."""
    files = dict(
        WorkspaceFile.objects.filter(workspace=workspace)
        .exclude(path__in=deleted)
        .values_list("path", "blob")
    )
    namespace = Namespace(files)
    for path in added:
        reason = namespace.conflict(path)
        if reason:
            raise PathTaken(reason, path, occupants(namespace, files, path))
        namespace.add(path)


def files_at(workspace, revision):
    """Rebuild the files of the revision whose commit ID is `revision`."""
    files = {}
    level = {"": _objects(workspace, [revision])[revision].tree.decode()}
    while level:
        trees = _objects(workspace, level.values())
        blobs, below = {}, {}
        for prefix, oid in level.items():
            for entry in trees[oid].items():
                path = f"{prefix}{entry.path.decode()}"
                if stat.S_ISDIR(entry.mode):
                    below[f"{path}/"] = entry.sha.decode()
                else:
                    blobs[path] = entry.sha.decode()
        stored = contents(workspace, blobs.values())
        files.update({path: stored[blob] for path, blob in blobs.items()})
        level = below
    return files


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
        commit = _objects(workspace, [oid])[oid]
        revisions.append(Revision(oid, commit.author, not revisions and head_open))
        oid = commit.parents[0].decode() if commit.parents else None
    return revisions
