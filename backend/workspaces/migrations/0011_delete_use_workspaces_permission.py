from django.db import migrations


def delete_permission(apps, schema_editor):
    # Django never removes a permission a model stops declaring.
    Permission = apps.get_model("auth", "Permission")
    Permission.objects.filter(
        content_type__app_label="workspaces", codename="use_workspaces"
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("auth", "0012_alter_user_first_name_max_length"),
        ("contenttypes", "0002_remove_content_type_name"),
        ("workspaces", "0010_import_editor_documents"),
    ]

    operations = [
        migrations.AlterModelOptions(name="workspace", options={"ordering": ["created_at", "id"]}),
        migrations.RunPython(delete_permission, migrations.RunPython.noop),
    ]
