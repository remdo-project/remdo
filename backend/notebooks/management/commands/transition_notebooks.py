"""Move a database from the workspaces schema to the notebooks schema, once, before `migrate`.

Fresh initial migrations replaced every accounts, documents and workspaces migration
(docs/todo.md, Notebooks schema). A database those migrations built needs nothing; one
still at the state both running instances share is renamed in place, in one transaction;
any other is refused, so `migrate` never runs on a schema it can't account for.
"""

from django.contrib.admin.models import LogEntry
from django.contrib.auth.models import Permission
from django.contrib.contenttypes.models import ContentType
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction
from django.db.migrations.recorder import MigrationRecorder
from django.utils import timezone

OLD = {
    "accounts": {
        "0001_initial",
        "0002_signing_key",
        "0003_productupdatesubscription",
        "0004_verify_existing_email_addresses",
        "0005_access_token",
        "0006_app_access",
    },
    "documents": {"0001_initial", "0002_documentgrant", "0003_documentcontent"},
    "workspaces": {
        "0001_initial",
        "0002_use_workspaces_permission",
        "0003_drop_unused_permissions",
        "0004_open_head_and_document_state",
        "0005_document_state_tree",
        "0006_document_base",
        "0007_git_objects",
        "0008_delete_document_base",
        "0009_workspace_members",
        "0011_delete_use_workspaces_permission",
        "0012_member_role",
        "0013_notebook_link",
    },
}
# The editor-document import, applied on the running instances; its file is gone.
OLD_OPTIONAL = {("workspaces", "0010_import_editor_documents")}
NEW = [("accounts", "0001_initial"), ("accounts", "0002_initial"), ("notebooks", "0001_initial")]

DROPPED_TABLES = ["documents_documentgrant", "documents_documentcontent", "documents_document"]
RENAMED_TABLES = {
    "workspaces_workspace": "notebooks_notebook",
    "workspaces_workspacemember": "notebooks_notebookmember",
    "workspaces_gitobject": "notebooks_gitobject",
    "workspaces_documentstate": "notebooks_documentstate",
}
RENAMED_COLUMNS = ["notebooks_notebookmember", "notebooks_gitobject", "notebooks_documentstate"]
# Tables whose constraints, indexes or sequences carry the old names.
NAMED_TABLES = [*RENAMED_TABLES.values(), "accounts_accesstoken", "accounts_appnotebook"]
NAMED_CONSTRAINTS = {
    "one_member_per_workspace": "one_member_per_notebook",
    "one_object_per_workspace_oid": "one_object_per_notebook_oid",
}
RENAMED_MODELS = {"workspace": "notebook", "workspacemember": "notebookmember"}


class Command(BaseCommand):
    help = "Move a database at the workspaces schema to the notebooks schema before migrating."

    def handle(self, **options):
        if MigrationRecorder.Migration._meta.db_table not in connection.introspection.table_names():
            return
        applied = set(
            MigrationRecorder.Migration.objects.filter(app__in=[*OLD, "notebooks"]).values_list(
                "app", "name"
            )
        )
        if not any(app in ("documents", "workspaces") for app, _ in applied):
            return
        expected = {(app, name) for app, names in OLD.items() for name in names}
        if applied - OLD_OPTIONAL != expected:
            raise CommandError(
                "The database is at neither the workspaces schema this transition accepts nor"
                f" the notebooks schema: {sorted(applied)}"
            )
        with transaction.atomic():
            self.rename_schema()
            self.rename_records()
        self.stdout.write("Moved the database to the notebooks schema.")

    def rename_schema(self):
        quote = connection.ops.quote_name
        with connection.cursor() as cursor:
            for table in DROPPED_TABLES:
                cursor.execute(f"DROP TABLE {quote(table)}")
            for old, new in RENAMED_TABLES.items():
                cursor.execute(f"ALTER TABLE {quote(old)} RENAME TO {quote(new)}")
            for table in RENAMED_COLUMNS:
                cursor.execute(
                    f"ALTER TABLE {quote(table)} RENAME COLUMN"
                    f" {quote('workspace_id')} TO {quote('notebook_id')}"
                )
            # Django finds some of these by the name it would give them, so a name left over
            # from the workspaces tables would leave later migrations on this database
            # diverging from a fresh one.
            for table, old, new, constraint in self.renamed_names(cursor):
                if connection.vendor == "sqlite":
                    if constraint["index"] and not constraint["unique"]:
                        cursor.execute("SELECT sql FROM sqlite_master WHERE name = %s", [old])
                        (definition,) = cursor.fetchone()
                        cursor.execute(f"DROP INDEX {quote(old)}")
                        cursor.execute(definition.replace(quote(old), quote(new), 1))
                elif constraint["index"] and not (
                    constraint["primary_key"] or constraint["unique"]
                ):
                    cursor.execute(f"ALTER INDEX {quote(old)} RENAME TO {quote(new)}")
                else:
                    cursor.execute(
                        f"ALTER TABLE {quote(table)} RENAME CONSTRAINT {quote(old)} TO {quote(new)}"
                    )
            if connection.vendor == "postgresql":
                for table in NAMED_TABLES:
                    for sequence in connection.introspection.get_sequences(cursor, table):
                        fresh = f"{table}_{sequence['column']}_seq"
                        if sequence["name"] != fresh:
                            cursor.execute(
                                f"ALTER SEQUENCE {quote(sequence['name'])} RENAME TO {quote(fresh)}"
                            )

    def renamed_names(self, cursor):
        editor = connection.SchemaEditorClass(connection)
        for table in NAMED_TABLES:
            for old, constraint in connection.introspection.get_constraints(cursor, table).items():
                if old in NAMED_CONSTRAINTS:
                    yield table, old, NAMED_CONSTRAINTS[old], constraint
                elif old.startswith("workspaces_") or "_fk_workspace" in old:
                    yield table, old, self.fresh_name(editor, table, old, constraint), constraint

    def fresh_name(self, editor, table, old, constraint):
        columns = constraint["columns"]
        if constraint["primary_key"]:
            return f"{table}_pkey"
        if constraint["foreign_key"]:
            to_table, to_column = constraint["foreign_key"]
            return editor._create_index_name(table, columns, suffix=f"_fk_{to_table}_{to_column}")
        if constraint["check"]:
            return f"{table}_{columns[0]}_check"
        suffix = "_like" if old.endswith("_like") else ""
        return editor._create_index_name(table, columns, suffix=suffix)

    def rename_records(self):
        MigrationRecorder.Migration.objects.filter(app__in=OLD).delete()
        now = timezone.now()
        MigrationRecorder.Migration.objects.bulk_create(
            MigrationRecorder.Migration(app=app, name=name, applied=now) for app, name in NEW
        )
        editor = ContentType.objects.filter(app_label="documents")
        LogEntry.objects.filter(content_type__in=editor).update(content_type=None)
        Permission.objects.filter(content_type__in=editor).delete()
        editor.delete()
        ContentType.objects.filter(app_label="workspaces").update(app_label="notebooks")
        for old, new in RENAMED_MODELS.items():
            ContentType.objects.filter(app_label="notebooks", model=old).update(model=new)
            for permission in Permission.objects.filter(
                content_type__app_label="notebooks", content_type__model=new
            ):
                permission.codename = permission.codename.replace(old, new)
                permission.name = permission.name.replace(old, new)
                permission.save(update_fields=["codename", "name"])
        ContentType.objects.clear_cache()
