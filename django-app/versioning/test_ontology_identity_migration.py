"""La migración que les da identidad propia a las ontologías.

Corre sobre datos reales —los del servidor—, así que se prueba con datos del
esquema de antes: guardados, vistas de grafo y preferencias que nombraban el
archivo, y una carpeta del proyecto con algunos de esos archivos y no otros.
También se prueba que se pueda volver atrás.
"""
import shutil
import tempfile
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase, override_settings


BEFORE = [
    ('projects', '0005_competency_questions'),
    ('accounts', '0005_profile_image_in_postgresql'),
    ('versioning', '0006_editing_lock_loading'),
]
AFTER = [
    ('projects', '0007_graph_view_by_ontology'),
    ('accounts', '0007_preference_by_ontology'),
    ('versioning', '0007_ontology_identity'),
]


class OntologyIdentityMigrationTests(TransactionTestCase):
    """De nombres de archivo repetidos en cada tabla, a una fila por ontología."""

    def setUp(self):
        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-migration-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

    def tearDown(self):
        # La base de los demás tests tiene que quedar en el último estado.
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(executor.loader.graph.leaf_nodes())
        self.settings_override.disable()
        shutil.rmtree(self.repos_root, ignore_errors=True)

    def _migrate(self, targets):
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()
        executor.migrate(targets)
        executor.loader.build_graph()
        return executor.loader.project_state(targets).apps

    def test_names_become_ontologies_and_everything_points_to_them(self):
        old = self._migrate(BEFORE)
        User = old.get_model(*settings.AUTH_USER_MODEL.split('.'))
        Project = old.get_model('projects', 'Project')
        GraphView = old.get_model('projects', 'GraphView')
        Preference = old.get_model('accounts', 'PreferenceGraphView')
        ProjectVersion = old.get_model('versioning', 'ProjectVersion')
        ProjectCommit = old.get_model('versioning', 'ProjectCommit')

        ana = User.objects.create(username='ana')
        project = Project.objects.create(name='Pizzas', owner=ana)
        version = ProjectVersion.objects.create(project=project, number=0)
        for sequence, name in enumerate(['pizza.owl', 'borrada.owl', 'pizza.owl'], start=1):
            ProjectCommit.objects.create(
                project_version=version, commit_user=ana, commit_hash=f'{sequence:040d}',
                sequence=sequence, label=f'v0.{sequence}', ontology_file=name,
            )
        view = GraphView.objects.create(project=project, name='Principal', ontology_file='pizza.owl', owner=ana)
        Preference.objects.create(user=ana, project=project, ontology_file='pizza.owl', view=view)

        # En la carpeta está pizza.owl y otra que entró por fuera; borrada.owl ya no.
        folder = self.repos_root / str(project.pk)
        (folder / '.git').mkdir(parents=True)
        (folder / 'pizza.owl').write_text('<rdf/>', encoding='utf-8')
        (folder / 'suelta.owl').write_text('<rdf/>', encoding='utf-8')

        new = self._migrate(AFTER)
        OntologyFile = new.get_model('projects', 'ProjectOntologyFile')
        NewCommit = new.get_model('versioning', 'ProjectCommit')
        NewView = new.get_model('projects', 'GraphView')
        NewPreference = new.get_model('accounts', 'PreferenceGraphView')

        rows = {row.filename: row for row in OntologyFile.objects.filter(project_id=project.pk)}
        self.assertEqual(set(rows), {'pizza.owl', 'borrada.owl', 'suelta.owl'})
        self.assertIsNone(rows['pizza.owl'].deleted_at)
        self.assertIsNone(rows['suelta.owl'].deleted_at)
        self.assertIsNotNone(rows['borrada.owl'].deleted_at)
        # Quién la trajo es quien hizo su primer guardado.
        self.assertEqual(rows['pizza.owl'].created_by_id, ana.pk)

        self.assertEqual(
            NewCommit.objects.filter(ontology=rows['pizza.owl']).count(), 2)
        self.assertEqual(
            NewCommit.objects.filter(ontology=rows['borrada.owl']).count(), 1)
        self.assertEqual(NewView.objects.get().ontology_id, rows['pizza.owl'].pk)
        self.assertEqual(NewPreference.objects.get().ontology_id, rows['pizza.owl'].pk)

        # Y de vuelta: las vistas y preferencias recuperan el nombre.
        old_again = self._migrate(BEFORE)
        self.assertEqual(
            old_again.get_model('projects', 'GraphView').objects.get().ontology_file, 'pizza.owl')
        self.assertEqual(
            old_again.get_model('accounts', 'PreferenceGraphView').objects.get().ontology_file,
            'pizza.owl',
        )
