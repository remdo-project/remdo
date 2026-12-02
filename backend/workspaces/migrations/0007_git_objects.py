import django.db.models.deletion
from django.db import migrations, models


def drop_files_and_cached_documents(apps, schema_editor):
    """Workspaces keep their names and owners and start without files, since revisions don't
    carry over into Git objects."""
    for model in ("WorkspaceFile", "DocumentState", "DocumentBase"):
        apps.get_model("workspaces", model).objects.all().delete()


class Migration(migrations.Migration):
    dependencies = [
        ("workspaces", "0006_document_base"),
    ]

    operations = [
        migrations.RunPython(drop_files_and_cached_documents, migrations.RunPython.noop),
        migrations.DeleteModel(name="RevisionChange"),
        migrations.RemoveField(model_name="workspace", name="head"),
        migrations.DeleteModel(name="Revision"),
        migrations.RemoveField(model_name="workspacefile", name="blob"),
        migrations.DeleteModel(name="Blob"),
        migrations.AddField(
            model_name="workspacefile",
            name="blob",
            field=models.CharField(max_length=40),
            preserve_default=False,
        ),
        migrations.AddField(
            model_name="workspace",
            name="head",
            field=models.CharField(blank=True, max_length=40, null=True),
        ),
        migrations.AddField(
            model_name="workspace",
            name="head_open",
            field=models.BooleanField(default=False),
        ),
        migrations.CreateModel(
            name="GitObject",
            fields=[
                (
                    "id",
                    models.BigAutoField(
                        auto_created=True, primary_key=True, serialize=False, verbose_name="ID"
                    ),
                ),
                ("oid", models.CharField(max_length=40)),
                ("type", models.PositiveSmallIntegerField()),
                ("data", models.BinaryField()),
                ("provisional", models.BooleanField(default=False)),
                (
                    "workspace",
                    models.ForeignKey(
                        on_delete=django.db.models.deletion.CASCADE,
                        related_name="+",
                        to="workspaces.workspace",
                    ),
                ),
            ],
            options={
                "default_permissions": (),
                "constraints": [
                    models.UniqueConstraint(
                        fields=("workspace", "oid"), name="one_object_per_workspace_oid"
                    )
                ],
                "indexes": [
                    models.Index(
                        condition=models.Q(provisional=True),
                        fields=["workspace"],
                        name="provisional_objects",
                    )
                ],
            },
        ),
    ]
