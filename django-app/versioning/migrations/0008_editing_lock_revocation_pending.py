from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("versioning", "0007_ontology_identity")]

    operations = [
        migrations.AddField(
            model_name="projecteditinglock",
            name="revocation_pending",
            field=models.BooleanField(default=False),
        ),
    ]
