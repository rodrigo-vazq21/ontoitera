"""Cada guardado, vista de grafo y preferencia pasa a apuntar a su ontología.

Hasta acá una ontología era su nombre de archivo, y ese texto se repetía en los
guardados, las vistas de grafo y las preferencias. Esta migración crea una fila
de `projects.ProjectOntologyFile` por cada nombre que aparece en un proyecto y
cuelga de ella todo lo que lo mencionaba.

Los nombres salen de los `.owl` de la carpeta del proyecto y de lo que ya está
en la base. Uno que figura en la base y no en la carpeta —un archivo que alguien
sacó por fuera de la aplicación— queda como ontología eliminada. Si la carpeta
no existe no se puede saber, y se lo da por presente: es lo que pasa en una
máquina de desarrollo con la base de otro lado.

Va en `versioning` porque es la única app que puede depender a la vez de las
otras dos sin formar un ciclo.
"""

from pathlib import Path

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models
from django.utils import timezone


def _files_on_disk(project_id):
    """Los `.owl` de la carpeta del proyecto.

    Args:
        project_id: PK del proyecto.

    Returns:
        `(hay_repositorio, nombres)`. `hay_repositorio` es None si la carpeta no
        existe, y ahí no se puede decir que falte ningún archivo.
    """
    folder = Path(settings.ONTOLOGY_REPOS_ROOT) / str(project_id)
    if not folder.is_dir():
        return None, set()
    names = {
        path.name for path in folder.iterdir()
        if path.is_file() and path.name.endswith('.owl')
    }
    return (folder / '.git').is_dir(), names


def link_to_ontologies(apps, schema_editor):
    """Crea las ontologías de cada proyecto y les cuelga lo que las nombraba."""
    Project = apps.get_model('projects', 'Project')
    OntologyFile = apps.get_model('projects', 'ProjectOntologyFile')
    GraphView = apps.get_model('projects', 'GraphView')
    Preference = apps.get_model('accounts', 'PreferenceGraphView')
    ProjectCommit = apps.get_model('versioning', 'ProjectCommit')
    now = timezone.now()

    for project in Project.objects.all():
        has_repository, on_disk = _files_on_disk(project.pk)

        # El primer guardado de cada archivo dice cuándo y quién lo trajo.
        first_commit = {}
        commits = (
            ProjectCommit.objects
            .filter(project_version__project=project)
            .exclude(ontology_file='')
            .order_by('creation_date', 'id')
        )
        for commit in commits:
            first_commit.setdefault(commit.ontology_file, commit)

        names = set(on_disk) | set(first_commit)
        names |= set(GraphView.objects.filter(project=project).values_list('ontology_file', flat=True))
        names |= set(Preference.objects.filter(project=project).values_list('ontology_file', flat=True))
        names.discard('')

        active = set()
        rows = {}
        # Los que están en la carpeta primero: si dos nombres difieren solo en
        # mayúsculas, sigue activo el que existe.
        for name in sorted(names, key=lambda item: (item not in on_disk, item)):
            missing = bool(has_repository) and name not in on_disk
            deleted = missing or name.casefold() in active
            if not deleted:
                active.add(name.casefold())
            first = first_commit.get(name)
            row = OntologyFile.objects.create(
                project=project,
                filename=name,
                created_by_id=first.commit_user_id if first else None,
                deleted_at=now if deleted else None,
            )
            if first is not None:
                OntologyFile.objects.filter(pk=row.pk).update(created_at=first.creation_date)
            rows[name] = row

        for name, row in rows.items():
            ProjectCommit.objects.filter(
                project_version__project=project, ontology_file=name,
            ).update(ontology=row)
            GraphView.objects.filter(project=project, ontology_file=name).update(ontology=row)
            Preference.objects.filter(project=project, ontology_file=name).update(ontology=row)


class Migration(migrations.Migration):

    dependencies = [
        ('versioning', '0006_editing_lock_loading'),
        ('projects', '0006_project_ontology_files'),
        ('accounts', '0006_preferencegraphview_ontology'),
    ]

    operations = [
        migrations.AddField(
            model_name='projectcommit',
            name='ontology',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='commits', to='projects.projectontologyfile'),
        ),
        # Al volver atrás no hay nada que deshacer acá: los nombres siguen en
        # los guardados, y los de las vistas y las preferencias los reponen
        # sus propias migraciones antes de llegar a esta.
        migrations.RunPython(link_to_ontologies, migrations.RunPython.noop),
    ]
