"""`migrate`, first moving a database from the workspaces schema to the notebooks schema.

Fresh initial migrations replaced every accounts, documents and workspaces migration. A
database they built needs nothing; one still at the state both running instances share is
renamed in place, in one transaction; any other is refused before a migration applies, since
applying the fresh migrations to it would leave a schema nothing can move.
"""

from django.apps import apps
from django.contrib.auth.models import Permission
from django.contrib.contenttypes.models import ContentType
from django.core.management.base import CommandError
from django.core.management.commands import migrate
from django.db import connection, transaction
from django.db.migrations.recorder import MigrationRecorder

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


class Command(migrate.Command):
    def handle(self, *args, **options):
        if not (options["plan"] or options["check_unapplied"]):
            self.move_to_notebooks()
        super().handle(*args, **options)

    def move_to_notebooks(self):
        recorder = MigrationRecorder(connection)
        if not recorder.has_table():
            return
        applied = {key for key in recorder.applied_migrations() if key[0] in [*OLD, "notebooks"]}
        if not any(app in ("documents", "workspaces") for app, _ in applied):
            return
        expected = {(app, name) for app, names in OLD.items() for name in names}
        if applied - OLD_OPTIONAL != expected:
            raise CommandError(
                "The database is at neither the workspaces schema this version moves nor the"
                " notebooks schema; start this instance on an empty database."
                f" Applied: {sorted(applied)}"
            )
        with transaction.atomic():
            self.rename_schema()
            self.rename_records(recorder)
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
            # Django looks some of these up by the name it would give them, so an old name
            # would leave later migrations here diverging from a fresh database. SQLite keeps
            # unique constraints inside the table, rebuilt whenever one changes.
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

    def rename_records(self, recorder):
        recorder.migration_qs.filter(app__in=OLD).delete()
        for app, name in NEW:
            recorder.record_applied(app, name)
        # Cascades to the editor documents' permissions and grants; admin log entries keep
        # their rows without a type. Types of models the workspaces app deleted long ago go
        # too, as a fresh database never had them.
        current = {
            model._meta.model_name for model in apps.get_app_config("notebooks").get_models()
        }
        ContentType.objects.filter(app_label="documents").delete()
        ContentType.objects.filter(app_label="workspaces").exclude(
            model__in=[*RENAMED_MODELS, *current]
        ).delete()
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
