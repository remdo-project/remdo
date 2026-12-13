from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("documents", "0003_documentcontent"),
    ]

    operations = [
        migrations.DeleteModel(name="DocumentContent"),
        migrations.DeleteModel(name="DocumentGrant"),
        migrations.DeleteModel(name="Document"),
    ]
