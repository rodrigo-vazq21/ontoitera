"""La preferencia de vista de grafo apunta a la ontología y no al nombre.

Se agrega opcional; la completa `versioning.0007_ontology_identity` y la vuelve
obligatoria `0007_preference_by_ontology`.
"""

import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0005_profile_image_in_postgresql'),
        ('projects', '0006_project_ontology_files'),
    ]

    operations = [
        migrations.AddField(
            model_name='preferencegraphview',
            name='ontology',
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.CASCADE, related_name='graph_view_preferences', to='projects.projectontologyfile', verbose_name='ontología'),
        ),
    ]
