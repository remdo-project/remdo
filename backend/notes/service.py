"""The note service: references resolve from the account root to the source holding the note."""

from django.db import DatabaseError
from workspaces import search
from workspaces import source as workspaces
from workspaces.notices import notify_document_list_changed

from .core import (
    ACCOUNT_ROOT,
    OPERATIONS,
    Call,
    NothingWritten,
    Refusal,
    _a,
    parse_ref,
    with_children,
)

__all__ = ["NothingWritten", "Refusal", "call", "read"]


class AccountRoot:
    """The account root: the source listing the account's other sources, which it creates."""

    kind = "account"
    operations = ("read", "insert")
    holds = {"notebook": workspaces.Workspace}

    def __init__(self, call):
        self.call = call
        self.user = call.user

    def read(self, depth, content=False):
        node = {
            "ref": ACCOUNT_ROOT,
            "kind": self.kind,
            "text": self.user.email,
            "operations": ["read"] if self.user.apps_limited else list(self.operations),
        }
        if depth == 0:
            # Opening every workspace only to say whether there is one would cost a search a
            # second pass over them all.
            node["hasChildren"] = workspaces.has_workspaces(self.user)
            return node
        return with_children(node, self.children(), depth)

    def children(self):
        return workspaces.workspace_notes(self.user, self.call.read_runs)

    def insert(self, operation):
        new = self.call.new_kind(self, operation.get("kind"))
        self.call.unordered(self, operation)
        name = new.name_for(self.call, self.call.name_of(operation))
        ref, files = workspaces.create_workspace(self.call, name, self.call.content(operation))
        self.call.created.append((ref, files))
        return {"ref": ref, "kind": new.kind}


class AccountCall(Call):
    """A call on the account root itself, such as creating a workspace."""

    def __init__(self, user, read_runs=False):
        super().__init__(user, read_runs)
        self.root = AccountRoot(self)
        self.created = []

    def note(self, ref, field="target"):
        return self.root

    def audience(self):
        return {self.user.pk}

    def commit(self, operations, dry_run):
        described, revision = [], None
        for ref, files in self.created:
            described.append({"ref": ref, "change": "added"})
            if files:
                changes, revision = files.commit(operations, dry_run)
                described += changes
        return described, revision


def read(
    user,
    ref=None,
    depth=None,
    content=False,
    runs=False,
    query=None,
    exclude=None,
    limit=None,
    childLimit=None,
):
    """Read the note `ref` names, resolved from the user's account root; with a query, only the
    notes leading to its matches."""
    if query is None:
        _refuse_given(
            {"exclude": exclude, "limit": limit, "childLimit": childLimit}, "only a query takes it."
        )
    else:
        _refuse_given({"depth": depth, "content": content or None}, "a query doesn't take it.")
    account = AccountCall(user, read_runs=runs or query is not None)
    workspace_id = account.parsed(ref, "ref")[0]
    if workspace_id is None:
        note = account.root
    else:
        call = workspaces.open_call(user, workspace_id, read_runs=account.read_runs)
        note = call.note(ref, "ref")
    if query is None:
        if content and not isinstance(note, workspaces.File):
            raise Refusal("INVALID_ARGUMENT", f"content: {_a(note.kind)} has none.")
        return note.read(1 if depth is None else depth, content)
    return search.read(
        note,
        query,
        exclude,
        search.LIMIT if limit is None else limit,
        search.CHILD_LIMIT if childLimit is None else childLimit,
    )


def _refuse_given(fields, reason):
    for field, value in fields.items():
        if value is not None:
            raise Refusal("INVALID_ARGUMENT", f"{field}: {reason}")


def call(user, operations, expected=None, dry_run=False):
    """Apply `operations` all or none, within one source."""
    scopes = set()
    for index, operation in enumerate(operations):
        _, required, optional = OPERATIONS[operation["op"]]
        taken = {field for field in (*required, *optional) if field in operation}
        refs = [operation[field] for field in ("target", "parent") if field in taken]
        try:
            sources = {parse_ref(ref)[0] for ref in refs or [ACCOUNT_ROOT]}
            sibling = {parse_ref(operation["sibling"])[0]} if "sibling" in taken else sources
            through = {parse_ref(operation["through"])[0]} if "through" in taken else sources
        except ValueError as error:
            raise Refusal("INVALID_ARGUMENT", str(error), index) from error
        if len(sources) > 1:
            raise Refusal("INVALID_ARGUMENT", "A note can't move between sources.", index)
        if sibling != sources:
            raise Refusal("INVALID_ARGUMENT", "sibling: it isn't a child of parent.", index)
        if through != sources:
            raise Refusal(
                "INVALID_ARGUMENT", "through: it isn't target or a later sibling of it.", index
            )
        scopes |= sources
    if len(scopes) > 1:
        raise Refusal("INVALID_ARGUMENT", "A call changes the notes of one source.")
    [scope] = scopes
    try:
        target = AccountCall(user) if scope is None else workspaces.open_call(user, scope, expected)
    except DatabaseError as error:
        raise NothingWritten from error
    result = target.run(operations, dry_run)
    if not dry_run and any(changes_a_list(change["ref"]) for change in result["changes"]):
        notify_document_list_changed(target.audience())
    return result


def changes_a_list(ref):
    # Lists show workspaces, not what they hold, so a change within one notifies nobody.
    return parse_ref(ref)[1:] == ("", None)
