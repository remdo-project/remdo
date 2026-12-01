from django.db import migrations


def reload_from_files(apps, schema_editor):
    # Saved rooms hold bodies as their Markdown in plain text, which now reads as paragraph text, and
    # cached trees hold bodies as lines; a room without a version applies its file's tree on load.
    apps.get_model("workspaces", "DocumentState").objects.update(version=None, tree=None)


class Migration(migrations.Migration):
    dependencies = [
        ("workspaces", "0005_document_state_tree"),
    ]

    operations = [
        migrations.RunPython(reload_from_files, migrations.RunPython.noop),
    ]
