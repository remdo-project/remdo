from django.db import migrations


def import_editor_documents(apps, schema_editor):
    # Runs the current code and models, so it follows the latest migration of each app whose
    # tables it uses and stays working only while no later migration changes their schema; the
    # release after cutover deletes it (docs/todo.md, under Text format migration).
    from workspaces.editor_import import import_documents

    import_documents(member_model=apps.get_model("workspaces", "WorkspaceMember"))


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0003_documentcontent"),
        ("accounts", "0006_app_access"),
        ("workspaces", "0013_notebook_link"),
    ]

    operations = [migrations.RunPython(import_editor_documents, migrations.RunPython.noop)]
