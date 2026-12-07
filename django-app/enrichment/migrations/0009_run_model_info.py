from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('enrichment', '0008_load_in_background')]

    operations = [
        migrations.AddField(
            model_name='enrichmentrun', name='model_name',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.AddField(
            model_name='enrichmentrun', name='model_parameters',
            field=models.TextField(blank=True, default=''),
        ),
    ]
