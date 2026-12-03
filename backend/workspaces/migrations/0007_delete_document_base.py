from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("workspaces", "0006_document_base"),
    ]

    operations = [
        migrations.DeleteModel(name="DocumentBase"),
    ]
