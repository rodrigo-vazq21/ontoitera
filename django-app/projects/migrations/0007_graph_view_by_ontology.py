"""Las vistas de grafo quedan colgadas de su ontología y sueltan el nombre.

Los nombres de las vistas pasan a ser únicos por ontología en vez de por nombre
de archivo: una ontología que use el nombre de otra eliminada no choca con las
vistas de aquella.
"""

import django.db.models.deletion
from django.db import migrations, models


def restore_filenames(apps, schema_editor):
    """Al volver atrás, repone en cada vista el nombre de su ontología."""
    GraphView = apps.get_model('projects', 'GraphView')
    for view in GraphView.objects.select_related('ontology').exclude(ontology=None):
        view.ontology_file = view.ontology.filename
        view.save(update_fields=['ontology_file'])


class Migration(migrations.Migration):

    dependencies = [
        ('projects', '0006_project_ontology_files'),
        ('versioning', '0007_ontology_identity'),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name='graphview',
            name='unique_public_graph_view_name',
        ),
        migrations.RemoveConstraint(
            model_name='graphview',
            name='unique_private_graph_view_name',
        ),
        migrations.AddConstraint(
            model_name='graphview',
            constraint=models.UniqueConstraint(condition=models.Q(('is_public', True)), fields=('ontology', 'name'), name='unique_public_graph_view_name'),
        ),
        migrations.AddConstraint(
            model_name='graphview',
            constraint=models.UniqueConstraint(condition=models.Q(('is_public', False)), fields=('ontology', 'owner', 'name'), name='unique_private_graph_view_name'),
        ),
        # Con un valor por defecto antes de quitarla: al volver atrás, la columna
        # se repone vacía y `restore_filenames` la completa. Sin él no se podría
        # reponer en una tabla con filas.
        migrations.AlterField(
            model_name='graphview',
            name='ontology_file',
            field=models.CharField(default='', max_length=255, verbose_name='archivo'),
        ),
        migrations.RunPython(migrations.RunPython.noop, restore_filenames),
        migrations.RemoveField(
            model_name='graphview',
            name='ontology_file',
        ),
        migrations.AlterField(
            model_name='graphview',
            name='ontology',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='graph_views', to='projects.projectontologyfile', verbose_name='ontología'),
        ),
    ]
