"""La preferencia de vista de grafo queda colgada de su ontología y suelta el nombre."""

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def restore_filenames(apps, schema_editor):
    """Al volver atrás, repone en cada preferencia el nombre de su ontología."""
    Preference = apps.get_model('accounts', 'PreferenceGraphView')
    for preference in Preference.objects.select_related('ontology').exclude(ontology=None):
        preference.ontology_file = preference.ontology.filename
        preference.save(update_fields=['ontology_file'])


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0006_preferencegraphview_ontology'),
        ('versioning', '0007_ontology_identity'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.AlterUniqueTogether(
            name='preferencegraphview',
            unique_together={('user', 'ontology')},
        ),
        # Con un valor por defecto antes de quitarla: al volver atrás, la columna
        # se repone vacía y `restore_filenames` la completa. Sin él no se podría
        # reponer en una tabla con filas.
        migrations.AlterField(
            model_name='preferencegraphview',
            name='ontology_file',
            field=models.CharField(default='', max_length=255, verbose_name='archivo'),
        ),
        migrations.RunPython(migrations.RunPython.noop, restore_filenames),
        migrations.RemoveField(
            model_name='preferencegraphview',
            name='ontology_file',
        ),
        migrations.AlterField(
            model_name='preferencegraphview',
            name='ontology',
            field=models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='graph_view_preferences', to='projects.projectontologyfile', verbose_name='ontología'),
        ),
    ]
