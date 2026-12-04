from django.db import migrations


def import_editor_documents(apps, schema_editor):
    # Runs the current code and models, so it stays working only while no later migration of
    # these apps changes their schema; the release after cutover deletes it (docs/todo.md, under
    # Text format migration).
    from workspaces.editor_import import import_documents

    import_documents()


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0003_documentcontent"),
        ("workspaces", "0009_workspace_members"),
    ]

    operations = [migrations.RunPython(import_editor_documents)]
