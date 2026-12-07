"""Las ontologías del proyecto pasan a tener una fila propia.

Primer paso de tres: la tabla y la referencia de las vistas de grafo, todavía
opcional. La completa `versioning.0007_ontology_identity`, que es la que puede
leer a la vez los guardados, las vistas y las preferencias, y la vuelve
obligatoria `0007_graph_view_by_ontology`.
"""

import django.db.models.deletion
import django.db.models.functions.text
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('projects', '0005_competency_questions'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name='ProjectOntologyFile',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('filename', models.CharField(max_length=255, verbose_name='archivo')),
                ('created_at', models.DateTimeField(auto_now_add=True, verbose_name='fecha de creación')),
                ('deleted_at', models.DateTimeField(blank=True, null=True, verbose_name='fecha de eliminación')),
                ('created_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL, verbose_name='creada por')),
                ('deleted_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL, verbose_name='eliminada por')),
                ('project', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='ontology_files', to='projects.project', verbose_name='proyecto')),
            ],
            options={
                'verbose_name': 'Ontología del proyecto',
                'verbose_name_plural': 'Ontologías del proyecto',
                'db_table': 'project_ontology_files',
                'ordering': ['filename', 'id'],
                'constraints': [
                    models.UniqueConstraint(
                        models.F('project'),
                        django.db.models.functions.text.Lower('filename'),
                        condition=models.Q(('deleted_at__isnull', True)),
                        name='unique_active_ontology_filename',
                    ),
                ],
            },
        ),
        migrations.AddField(
            model_name='graphview',
            name='ontology',
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.CASCADE, related_name='graph_views', to='projects.projectontologyfile', verbose_name='ontología'),
        ),
    ]
