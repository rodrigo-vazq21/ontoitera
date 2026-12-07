from django.db import migrations, models


def copy_into_value(apps, schema_editor):
    """Pasa a `value` lo que estuviera en el par anterior/nuevo.

    Nunca hubo una fila con los dos lados llenos —en OWL cada edición es un
    axioma que sale y otro que entra, cada uno en su fila—, así que alcanza con
    quedarse con el que tenga algo. Cuál era lo dice `change_type`.

    Args:
        apps: el registro de modelos histórico de la migración.
        schema_editor: sin uso; los datos se mueven con el ORM.
    """
    ProjectCommitChange = apps.get_model('audit', 'ProjectCommitChange')

    # Sin filtrar por nulo a proposito: en un JSONField, `campo=None` busca el
    # JSON `null` y no el NULL de SQL, asi que el filtro no haria lo que parece.
    # Decidir en Python es corto y no tiene esa trampa.
    for change in ProjectCommitChange.objects.iterator():
        change.value = (
            change.new_value if change.new_value is not None
            else change.previous_value
        )
        change.save(update_fields=['value'])


def split_back(apps, schema_editor):
    """Deshace el paso anterior, repartiendo según el tipo de cambio.

    Args:
        apps: el registro de modelos histórico de la migración.
        schema_editor: sin uso; los datos se mueven con el ORM.
    """
    ProjectCommitChange = apps.get_model('audit', 'ProjectCommitChange')

    for change in ProjectCommitChange.objects.iterator():
        if change.value is None:
            continue
        if change.change_type == 'DELETED':
            change.previous_value = change.value
            change.save(update_fields=['previous_value'])
        else:
            change.new_value = change.value
            change.save(update_fields=['new_value'])


class Migration(migrations.Migration):

    dependencies = [
        ('audit', '0004_add_canonical_axiom'),
    ]

    # El orden importa: primero se crea la columna, después se copia, y recién
    # ahí se borran las viejas. Como lo generó Django —borrar y después crear—
    # se perdía el detalle de todos los commits ya registrados.
    operations = [
        migrations.AddField(
            model_name='projectcommitchange',
            name='value',
            field=models.JSONField(blank=True, null=True, verbose_name='valor'),
        ),
        migrations.RunPython(copy_into_value, split_back),
        migrations.RemoveField(
            model_name='projectcommitchange',
            name='new_value',
        ),
        migrations.RemoveField(
            model_name='projectcommitchange',
            name='previous_value',
        ),
    ]
