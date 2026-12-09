from django.db import migrations


def import_editor_documents(apps, schema_editor):
    # Runs the current code and models, except members, which 0012 changes, and owners, read
    # only for their names as accounts 0006 adds user columns, so it stays working only while no
    # other later migration of these apps changes their schema; the release after cutover
    # deletes it (docs/todo.md, under Text format migration).
    from workspaces.editor_import import import_documents

    import_documents(member_model=apps.get_model("workspaces", "WorkspaceMember"))


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0003_documentcontent"),
        ("workspaces", "0009_workspace_members"),
    ]

    operations = [migrations.RunPython(import_editor_documents)]
