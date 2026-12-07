import json
from datetime import datetime

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from accounts.models import UserPreference
from core.ontology_entities import OntologyEntityType
from projects import utils as project_utils
from projects.models import Project
from versioning import utils as versioning_utils

from .models import (
    AuditLog,
    ProjectCommitChange,
    ProjectHistory,
)
from .utils import (
    record_full_commit,
    record_project_history,
)

User = get_user_model()


def make_commit(project, user, commit_hash='abc123'):
    """ProjectCommit real del que colgar una entrada de historial.

    El proyecto tiene que venir de `project_utils.create_project`, que es lo
    que le abre la v0 sobre la que se commitea.
    """
    return versioning_utils.create_commit(
        versioning_utils.get_open_version(project), user, commit_hash=commit_hash
    )


class RecordProjectHistoryTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='tester', password='x')
        self.project = Project.objects.create(name='Proyecto de prueba', owner=self.user)

    def test_creates_history_entry_without_auditlog(self):
        history = record_project_history(
            self.project,
            ProjectHistory.EventType.PROJECT_CREATED,
            'Creó el proyecto',
            user=self.user,
        )

        self.assertEqual(history.project, self.project)
        self.assertEqual(history.event_type, ProjectHistory.EventType.PROJECT_CREATED)
        self.assertEqual(history.target_type, 'Project')
        self.assertEqual(history.target_id, str(self.project.id))
        # El historial de proyecto NO genera AuditLog.
        self.assertEqual(AuditLog.objects.count(), 0)

    def test_stores_metadata_and_custom_target(self):
        history = record_project_history(
            self.project,
            ProjectHistory.EventType.ROLES_CHANGED,
            'Actualizó los roles',
            user=self.user,
            target_type='ProjectMember',
            target_id=42,
            metadata={'previous_roles': ['data_science'], 'new_roles': ['administrator']},
        )

        self.assertEqual(history.target_type, 'ProjectMember')
        self.assertEqual(history.target_id, '42')
        self.assertEqual(history.metadata['previous_roles'], ['data_science'])
        self.assertEqual(history.metadata['new_roles'], ['administrator'])
        self.assertEqual(AuditLog.objects.count(), 0)

    def test_project_history_str_uses_related_project_name(self):
        history = record_project_history(
            self.project, ProjectHistory.EventType.OTHER, 'Evento sin commit', user=self.user,
        )
        self.assertIn(self.project.name, str(history))


class RecordFullCommitTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='tester', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.user)
        self.commit = make_commit(self.project, self.user, commit_hash='def456')

    def test_a_very_long_iri_does_not_stop_the_save(self):
        """Una IRI que no entra en la columna se recorta en vez de hacer fallar el commit."""
        from audit.utils import ENTITY_NAME_MAX_CHARS

        iri = 'http://example.org/' + 'x' * 3000

        history = record_full_commit(
            self.commit, self.project, 'Guardar',
            changes=[{
                'change_type': ProjectCommitChange.ChangeType.ADDED,
                'entity_type': 'OntologyClass',
                'entity_name': iri,
                'canonical_axiom': f'Declaration(Class(<{iri}>))',
            }],
            user=self.user,
        )

        change = history.changes.get()
        self.assertEqual(change.entity_name, iri[:ENTITY_NAME_MAX_CHARS])
        # La identidad del axioma queda entera.
        self.assertIn(iri, change.canonical_axiom)

    def test_commit_creates_changes_and_no_auditlog(self):
        history = record_full_commit(
            self.commit,
            self.project,
            'Agrega clase Planta',
            changes=[
                {
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': 'OntologyClass',
                    'entity_name': 'Planta',
                    'value': {'label': 'Planta'},
                },
            ],
            user=self.user,
        )

        self.assertEqual(history.event_type, ProjectHistory.EventType.COMMIT)
        self.assertEqual(history.project_commit, self.commit)
        self.assertEqual(history.changes.count(), 1)
        self.assertEqual(AuditLog.objects.count(), 0)


class DeleteProjectCascadeTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='tester', password='x')
        self.project = Project.objects.create(name='Proyecto de prueba', owner=self.user)

    def test_deleting_project_cascades_history(self):
        """ProjectHistory tiene on_delete=CASCADE hacia Project: se elimina con él."""
        record_project_history(
            self.project,
            ProjectHistory.EventType.PROJECT_DELETED,
            f'Se eliminó el proyecto "{self.project.name}"',
            user=self.user,
        )
        project_id = self.project.id

        self.project.delete()

        self.assertEqual(ProjectHistory.objects.filter(project_id=project_id).count(), 0)


class ProjectHistoryApiTests(TestCase):
    """Lectura del historial: filtros, paginación y permisos."""

    def setUp(self):
        project_utils.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username='owner', password='x')
        self.member = User.objects.create_user(username='ana', password='x')
        self.outsider = User.objects.create_user(username='ajeno', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.owner)
        project_utils.add_member(self.project, self.member)
        # create_project ya dejó un PROJECT_CREATED.
        ProjectHistory.objects.all().delete()

    def _entry(self, event_type, message='Un evento', user=None, project_commit=None):
        return record_project_history(
            self.project, event_type, message, user=user or self.owner,
            project_commit=project_commit,
        )

    def _get(self, url, user=None, **params):
        self.client.force_login(user or self.owner)
        return self.client.get(url, params)

    def _history_url(self):
        return reverse('audit-project-history', args=[self.project.id])

    def test_lists_the_history_newest_first(self):
        self._entry(ProjectHistory.EventType.PROJECT_UPDATED, 'Primero')
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, 'Segundo')

        body = self._get(self._history_url()).json()

        self.assertEqual(body['count'], 2)
        self.assertEqual(body['results'][0]['message'], 'Segundo')
        self.assertEqual(
            body['results'][0]['event_label'], 'Miembro agregado'
        )

    def test_filters_by_event_type(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED)
        self._entry(ProjectHistory.EventType.PROJECT_UPDATED)

        body = self._get(
            self._history_url(), event_type=ProjectHistory.EventType.MEMBER_ADDED
        ).json()

        self.assertEqual(body['count'], 1)

    def test_filters_by_user(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, user=self.owner)
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, user=self.member)

        body = self._get(self._history_url(), user_id=self.member.id).json()

        self.assertEqual(body['count'], 1)
        self.assertEqual(body['results'][0]['username'], 'ana')

    def test_filters_by_message(self):
        self._entry(ProjectHistory.EventType.OTHER, 'Agregó la clase Pizza')
        self._entry(ProjectHistory.EventType.OTHER, 'Quitó a Juan')

        body = self._get(self._history_url(), q='pizza').json()

        self.assertEqual(body['count'], 1)

    def test_filters_by_date(self):
        old = self._entry(ProjectHistory.EventType.OTHER, 'Viejo')
        old.recorded_at = old.recorded_at.replace(year=2020)
        old.save()
        self._entry(ProjectHistory.EventType.OTHER, 'Nuevo')

        body = self._get(self._history_url(), **{'from': '2021-01-01'}).json()

        self.assertEqual([entry['message'] for entry in body['results']], ['Nuevo'])

    def test_the_date_range_includes_both_days_whole(self):
        """Hasta el 31 incluye todo el 31, en la hora de Uruguay: las 23:30 de
        acá ya son el 1.º en UTC, y las 00:10 del 1.º quedan afuera."""
        for message, hour in (('Temprano', datetime(2026, 10, 31, 0, 5)),
                              ('Tarde', datetime(2026, 10, 31, 23, 30)),
                              ('Al otro día', datetime(2026, 11, 1, 0, 10))):
            entry = self._entry(ProjectHistory.EventType.OTHER, message)
            entry.recorded_at = timezone.make_aware(hour)
            entry.save()

        body = self._get(self._history_url(), **{'from': '2026-10-31', 'to': '2026-10-31'}).json()

        self.assertEqual([entry['message'] for entry in body['results']], ['Tarde', 'Temprano'])

    def test_a_filter_that_is_not_a_date_or_an_id_is_ignored(self):
        """Antes llegaba tal cual al ORM y la consulta terminaba en un 500."""
        self._entry(ProjectHistory.EventType.OTHER)

        for params in ({'from': 'abc'}, {'to': "' OR 1=1--"}, {'to': '2026-13-45'},
                       {'user_id': 'abc'}):
            with self.subTest(params=params):
                response = self._get(self._history_url(), **params)

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()['count'], 1)

    def test_paginates(self):
        for index in range(5):
            self._entry(ProjectHistory.EventType.OTHER, f'Evento {index}')

        body = self._get(self._history_url(), limit=2, offset=2).json()

        self.assertEqual(body['count'], 5)
        self.assertEqual(len(body['results']), 2)

    def test_the_listing_truncates_the_changes_but_reports_the_total(self):
        record_full_commit(
            make_commit(self.project, self.owner), self.project, 'Guardar', user=self.owner,
            changes=[
                {
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
                    'entity_name': f'Clase{index}',
                }
                for index in range(8)
            ],
        )

        body = self._get(self._history_url()).json()

        entry = body['results'][0]
        self.assertEqual(entry['changes_count'], 8)
        self.assertEqual(len(entry['changes']), 5)

    def test_the_detail_returns_every_change(self):
        history = record_full_commit(
            make_commit(self.project, self.owner), self.project, 'Guardar', user=self.owner,
            changes=[
                {
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
                    'entity_name': f'Clase{index}',
                }
                for index in range(8)
            ],
        )

        body = self._get(
            reverse('audit-history-entry', args=[self.project.id, history.id])
        ).json()

        self.assertEqual(len(body['changes']), 8)

    def test_filters_endpoint_only_lists_values_present_in_the_project(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, user=self.member)

        body = self._get(
            reverse('audit-history-filters', args=[self.project.id])
        ).json()

        self.assertEqual(
            [item['value'] for item in body['event_types']],
            [ProjectHistory.EventType.MEMBER_ADDED],
        )
        self.assertEqual([item['username'] for item in body['users']], ['ana'])


    def test_the_history_shows_the_full_name(self):
        self.owner.first_name = 'Rodrigo'
        self.owner.last_name = 'Vazquez'
        self.owner.save()
        self._entry(ProjectHistory.EventType.MEMBER_ADDED)

        body = self._get(self._history_url()).json()

        self.assertEqual(body['results'][0]['user_display'], 'Rodrigo Vazquez')
        self.assertEqual(body['results'][0]['username'], 'owner')

    def test_the_history_includes_the_users_profile_image(self):
        UserPreference.objects.create(
            user=self.owner,
            profile_image_data=b'webp-content',
            profile_image_content_type='image/webp',
        )
        self._entry(ProjectHistory.EventType.MEMBER_ADDED)

        entry = self._get(self._history_url()).json()['results'][0]

        self.assertIn(f'user_id={self.owner.id}', entry['user_profile_image_url'])

    def test_it_falls_back_to_the_username_without_a_full_name(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED)

        body = self._get(self._history_url()).json()

        self.assertEqual(body['results'][0]['user_display'], 'owner')

    def test_an_outsider_cannot_read_the_history(self):
        response = self._get(self._history_url(), user=self.outsider)

        self.assertEqual(response.status_code, 403)

    def test_an_anonymous_user_cannot_read_the_history(self):
        response = self.client.get(self._history_url())

        self.assertEqual(response.status_code, 401)

    def test_filters_endpoint_summarises_the_project(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED)
        record_full_commit(
            make_commit(self.project, self.owner), self.project, 'Guardar', user=self.owner,
            changes=[
                {
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
                    'entity_name': 'Pizza',
                },
            ],
        )

        summary = self._get(
            reverse('audit-history-filters', args=[self.project.id])
        ).json()['summary']

        self.assertEqual(summary['total'], 2)
        self.assertEqual(summary['commits'], 1)
        self.assertEqual(summary['project_events'], 1)
        self.assertEqual(summary['changes'], 1)

    def test_export_returns_the_filtered_history_as_csv(self):
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, 'Agregó a Ana')
        self._entry(ProjectHistory.EventType.PROJECT_UPDATED, 'Cambió el nombre')

        response = self._get(
            reverse('audit-history-export', args=[self.project.id]),
            event_type=ProjectHistory.EventType.MEMBER_ADDED,
        )

        self.assertEqual(response.status_code, 200)
        self.assertIn('text/csv', response['Content-Type'])
        body = response.content.decode('utf-8')
        self.assertIn('Agregó a Ana', body)
        self.assertNotIn('Cambió el nombre', body)

    def test_export_does_not_let_a_cell_become_a_formula(self):
        """Un texto que empieza con = se abriría en la planilla como una fórmula."""
        self._entry(ProjectHistory.EventType.MEMBER_ADDED, '=HYPERLINK("http://x","clic")')

        body = self._get(
            reverse('audit-history-export', args=[self.project.id])
        ).content.decode('utf-8')

        self.assertIn("'=HYPERLINK", body)
        self.assertNotIn(',=HYPERLINK', body)

    def test_an_outsider_cannot_export(self):
        response = self._get(
            reverse('audit-history-export', args=[self.project.id]), user=self.outsider
        )

        self.assertEqual(response.status_code, 403)


OLD_NS = 'http://example.org/pizza#'
NEW_NS = 'http://example.org/pizzeria#'


def namespace_diff(names=('Pizza', 'Queso', 'hasTopping')):
    """El diff del gateway después de mudar un espacio de nombres entero."""
    renames = [
        {'old_iri': OLD_NS + name, 'new_iri': NEW_NS + name, 'kind': 'OntologyClass'}
        for name in names
    ]
    prefix = {'kind': 'prefix', 'before': ': ' + OLD_NS, 'after': ': ' + NEW_NS}
    return {
        'added_total': 0, 'removed_total': 0, 'added': [], 'removed': [],
        'truncated': False, 'renames': renames, 'header': [prefix],
        'groups': [{
            'kind': 'namespace', 'old_namespace': OLD_NS, 'new_namespace': NEW_NS,
            'renames': [OLD_NS + name for name in names],
            'prefixes': [{'before': prefix['before'], 'after': prefix['after']}],
        }],
    }


class OperationGroupTests(TestCase):
    """Una operación que agrupa muchos cambios se ve como uno, y sus cambios aparte."""

    def setUp(self):
        project_utils.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username='owner', password='x')
        self.outsider = User.objects.create_user(username='ajeno', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.owner)
        self.client.force_login(self.owner)

    def _record(self, diff, filename='pizza.owl'):
        from editor import change_descriptors

        commit = versioning_utils.create_commit(
            versioning_utils.get_open_version(self.project), self.owner,
            commit_hash=f'hash{ProjectCommitChange.objects.count()}', ontology_file=filename)
        return record_full_commit(
            commit, self.project, 'Guardar', user=self.owner,
            changes=change_descriptors.changes_from_diff(diff))

    def test_a_namespace_change_is_one_row_with_its_renames_inside(self):
        history = self._record(namespace_diff())

        body = self.client.get(
            reverse('audit-history-entry', args=[self.project.id, history.id])).json()

        # Una sola fila: ni los tres renombres ni el prefijo quedan sueltos.
        self.assertEqual(body['changes_count'], 1)
        row = body['changes'][0]
        self.assertEqual(row['change_type'], ProjectCommitChange.ChangeType.MODIFIED)
        self.assertEqual(row['entity_name'], 'Espacio de nombres')
        self.assertEqual(row['value']['old_namespace'], OLD_NS)
        self.assertEqual(row['value']['new_namespace'], NEW_NS)
        self.assertEqual(row['children_count'], 4)

        children = self.client.get(reverse(
            'audit-change-children', args=[self.project.id, history.id, row['id']])).json()
        self.assertEqual(children['count'], 4)
        types = sorted(child['change_type'] for child in children['results'])
        # El prefijo que siguió al espacio es una modificación, no una baja y un alta.
        self.assertEqual(types, ['MODIFIED', 'RENAMED', 'RENAMED', 'RENAMED'])

    def test_the_operation_children_can_be_searched_and_paginated(self):
        history = self._record(namespace_diff())
        row = ProjectCommitChange.objects.get(project_history=history, parent=None)
        url = reverse('audit-change-children', args=[self.project.id, history.id, row.id])

        searched = self.client.get(url, {'q': 'queso'}).json()
        self.assertEqual(searched['count'], 1)
        self.assertEqual(searched['results'][0]['entity_name'], NEW_NS + 'Queso')

        page = self.client.get(url, {'limit': 2, 'offset': 2}).json()
        self.assertEqual(len(page['results']), 2)
        # El total de la operación es siempre el real, busque o no.
        self.assertEqual(page['change']['children_count'], 4)

    def test_an_outsider_cannot_read_the_children(self):
        history = self._record(namespace_diff())
        row = ProjectCommitChange.objects.get(project_history=history, parent=None)

        self.client.force_login(self.outsider)
        response = self.client.get(reverse(
            'audit-change-children', args=[self.project.id, history.id, row.id]))

        self.assertEqual(response.status_code, 403)

    def test_a_merge_is_one_row_with_the_axioms_it_moved(self):
        removed = 'SubClassOf(<http://e/Tomate> <http://e/Cobertura>)'
        added = 'SubClassOf(<http://e/Queso> <http://e/Cobertura>)'
        unrelated = 'SubClassOf(<http://e/Pizza> <http://e/Comida>)'

        def row(canonical):
            return {'typeId': 'SubClassOf', 'manchester': canonical, 'canonical': canonical,
                    'fields': {}, 'subject': '', 'subjectKind': 'OntologyClass'}

        history = self._record({
            'added_total': 2, 'removed_total': 1, 'truncated': False,
            'added': [row(added), row(unrelated)], 'removed': [row(removed)],
            'renames': [], 'header': [],
            'groups': [{
                'kind': 'merge', 'old_iri': 'http://e/Tomate', 'new_iri': 'http://e/Queso',
                'entity_kind': 'OntologyClass', 'added': [added], 'removed': [removed],
            }],
        })

        body = self.client.get(
            reverse('audit-history-entry', args=[self.project.id, history.id])).json()

        # La fusión y el axioma que se editó aparte, que no es de ella.
        self.assertEqual(body['changes_count'], 2)
        merge = body['changes'][0]
        self.assertEqual(merge['change_type'], ProjectCommitChange.ChangeType.MERGED)
        self.assertEqual(merge['entity_name'], 'http://e/Queso')
        self.assertEqual(merge['value']['old_iri'], 'http://e/Tomate')
        self.assertEqual(merge['children_count'], 2)
        self.assertEqual(body['changes'][1]['canonical_axiom'], unrelated)

    def test_restoring_a_namespace_change_is_one_row_again(self):
        """Sin diario, los renombres de un espacio a otro se leen como una operación."""
        from editor import change_descriptors

        diff = namespace_diff()
        del diff['groups']
        diff['header'] = []
        # Uno suelto, que además cambió de nombre: no es parte del cambio de espacio.
        diff['renames'].append({'old_iri': OLD_NS + 'Vieja', 'new_iri': NEW_NS + 'Nueva'})

        changes = change_descriptors.changes_from_diff(diff)

        (group,) = [c for c in changes if c.get('is_group')]
        self.assertEqual(group['value']['old_namespace'], OLD_NS)
        self.assertEqual(len([c for c in changes if c.get('parent') is group]), 3)
        loose = next(c for c in changes if c['value'].get('new_iri') == NEW_NS + 'Nueva')
        self.assertNotIn('parent', loose)

    def test_the_entity_history_shows_operations_like_the_audit(self):
        """Una anotación editada es una fila; un renombre por espacio dice de qué operación."""
        from editor import change_descriptors

        def label(text, canonical):
            return {
                'typeId': 'AnnotationAssertion', 'editor': 'manchester',
                'manchester': text, 'canonical': canonical, 'fields': {},
                'subject': OLD_NS + 'Pizza', 'subjectKind': 'AnnotationAssertion',
                'sro': {
                    'subject': {'kind': 'entity', 'iri': NEW_NS + 'Pizza', 'entityKind': 'class'},
                    'relation': {'kind': 'entity', 'entityKind': 'annotation',
                                 'iri': 'http://www.w3.org/2000/01/rdf-schema#label'},
                    'objects': [{'kind': 'literal', 'value': text, 'lang': 'pt', 'datatype': ''}],
                    'negated': False,
                },
            }

        diff = namespace_diff()
        diff['added'] = [label('Picante', f'Ann(<{NEW_NS}Pizza> "Picante")')]
        diff['removed'] = [label('Tempero', f'Ann(<{NEW_NS}Pizza> "Tempero")')]
        diff['added_total'] = diff['removed_total'] = 1
        history = self._record(diff)
        del history  # se lee por la entidad

        body = self.client.get(
            reverse('audit-entity-history', args=[self.project.id]),
            {'iri': NEW_NS + 'Pizza'}).json()

        (history_entry,) = body['results']
        types = sorted((c['change_type'], c['axiom_type']) for c in history_entry['changes'])
        # La etiqueta editada es una sola fila "Modificado", como en la auditoría.
        self.assertEqual(types, [('MODIFIED', 'AnnotationEdit'), ('RENAMED', 'Rename')])
        rename = next(c for c in history_entry['changes'] if c['change_type'] == 'RENAMED')
        self.assertEqual(rename['operation'], 'NamespaceChange')
        self.assertEqual(history_entry['changes_count'], 2)

    def test_the_detail_points_to_the_previous_save_of_the_same_file(self):
        first_entry = self._record(namespace_diff())
        self._record(namespace_diff(), filename='otra.owl')
        third = self._record(namespace_diff())

        body = self.client.get(
            reverse('audit-history-entry', args=[self.project.id, third.id])).json()

        # El de otra.owl queda en el medio, pero no es "el anterior" de pizza.owl.
        self.assertEqual(body['previous_commit']['entry_id'], first_entry.id)
        self.assertEqual(
            body['previous_commit']['label'], first_entry.project_commit.label)
        # El último no tiene siguiente.
        self.assertIsNone(body['next_commit'])
        first_body = self.client.get(
            reverse('audit-history-entry', args=[self.project.id, first_entry.id])).json()
        self.assertIsNone(first_body['previous_commit'])
        # Y el siguiente del primero también saltea el de otra.owl.
        self.assertEqual(first_body['next_commit']['entry_id'], third.id)
        # Restaurar el primero deshace uno solo: el de otra.owl es otro archivo.
        self.assertEqual(first_body['later_commits_count'], 1)
        self.assertEqual(body['later_commits_count'], 0)

    def test_restoring_reads_the_children_and_skips_the_operation(self):
        from versioning import audit_diff

        history = self._record(namespace_diff())

        changes = audit_diff._changes_for_file([history], 'pizza.owl')

        # La fila de la operación no es un cambio: componerla contaría todo dos veces.
        # Queda None por el prefijo, que no tiene forma canónica: camino lento.
        self.assertIsNone(changes)
        unprefixed = namespace_diff()
        unprefixed['header'] = []
        unprefixed['groups'][0]['prefixes'] = []
        history = self._record(unprefixed, filename='otra.owl')
        changes = audit_diff._changes_for_file([history], 'otra.owl')
        self.assertEqual([c.change_type for c in changes], ['RENAMED'] * 3)


class JustificationTests(TestCase):
    """Justificar un cambio: solo los roles con el permiso JUSTIFY_CHANGES."""

    def setUp(self):
        project_utils.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username='owner', password='x')
        self.engineer = User.objects.create_user(username='inge', password='x')
        self.scientist = User.objects.create_user(username='data', password='x')
        self.reader = User.objects.create_user(username='lector', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.owner)
        project_utils.add_member(self.project, self.engineer, role_codes=['ontology_expert'])
        project_utils.add_member(self.project, self.scientist, role_codes=['data_science'])
        project_utils.add_member(self.project, self.reader)
        self.entry = record_project_history(
            self.project, ProjectHistory.EventType.COMMIT, 'Guardar', user=self.owner,
            project_commit=make_commit(self.project, self.owner),
        )

    def _patch(self, user, text='Ticket #42'):
        self.client.force_login(user)
        return self.client.patch(
            reverse('audit-history-justification', args=[self.project.id, self.entry.id]),
            data=json.dumps({'justification': text}),
            content_type='application/json',
        )

    def test_the_ontology_engineer_can_justify(self):
        response = self._patch(self.engineer)

        self.assertEqual(response.status_code, 200)
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.justification, 'Ticket #42')

    def test_the_data_scientist_can_justify(self):
        self.assertEqual(self._patch(self.scientist).status_code, 200)

    def test_the_administrator_can_justify(self):
        self.assertEqual(self._patch(self.owner).status_code, 200)

    def test_the_permission_comes_from_the_role_catalog(self):
        """JUSTIFY_CHANGES es un permiso del catálogo, no una lista en el código."""
        member = project_utils.get_project_member(self.project, self.engineer)

        self.assertTrue(member.has_permission('JUSTIFY_CHANGES'))
        self.assertFalse(
            project_utils.get_project_member(self.project, self.reader)
            .has_permission('JUSTIFY_CHANGES')
        )

    def test_a_member_without_the_permission_cannot_justify(self):
        """Ver la auditoría no habilita a escribir en ella."""
        response = self._patch(self.reader)

        self.assertEqual(response.status_code, 403)
        self.entry.refresh_from_db()
        self.assertEqual(self.entry.justification, '')

    def test_an_outsider_cannot_justify(self):
        outsider = User.objects.create_user(username='ajeno', password='x')

        self.assertEqual(self._patch(outsider).status_code, 403)



class EntityHistoryApiTests(TestCase):
    """La auditoría leída por entidad en vez de por commit."""

    IRI = 'http://example.org/p#Pizza'
    OTHER = 'http://example.org/p#Helado'

    def setUp(self):
        project_utils.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username='owner', password='x')
        self.outsider = User.objects.create_user(username='ajeno', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.owner)

    def _commit(self, changes, commit_hash='abc123'):
        return record_full_commit(
            make_commit(self.project, self.owner, commit_hash=commit_hash),
            self.project, 'Guardar', user=self.owner, changes=changes,
        )

    def _change(self, canonical, change_type=None, name='Pizza'):
        return {
            'change_type': change_type or ProjectCommitChange.ChangeType.ADDED,
            'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
            'entity_name': name,
            'canonical_axiom': canonical,
            'value': {'manchester': 'Pizza SubClassOf Comida', 'type': 'SubClassOf'},
        }

    def _url(self):
        return reverse('audit-entity-history', args=[self.project.id])

    def _get(self, user=None, **params):
        self.client.force_login(user or self.owner)
        return self.client.get(self._url(), params)

    def test_finds_the_changes_that_mention_the_entity(self):
        self._commit([
            self._change(f'Declaration(Class(<{self.IRI}>))'),
            self._change(f'Declaration(Class(<{self.OTHER}>))', name='Helado'),
        ])

        body = self._get(iri=self.IRI).json()

        # `count` cuenta guardados, no cambios: la lista está agrupada por
        # guardado y es sobre eso que se pagina.
        self.assertEqual(body['count'], 1)
        entry = body['results'][0]
        self.assertEqual(entry['changes_count'], 1)
        self.assertIn(self.IRI, entry['changes'][0]['canonical_axiom'])

    def test_finds_it_even_when_it_is_not_the_subject(self):
        # Agregar `Margherita SubClassOf Pizza` es parte de la historia de Pizza
        # aunque el sujeto sea otro. Por eso se busca en la forma canónica y no
        # en `entity_name`, que además no es una clave estable.
        self._commit([
            self._change(
                f'SubClassOf(<http://example.org/p#Margherita> <{self.IRI}>)',
                name='Margherita',
            ),
        ])

        body = self._get(iri=self.IRI).json()

        self.assertEqual(body['count'], 1)

    def test_does_not_match_a_longer_iri_that_starts_the_same(self):
        # Sin los ángulos, buscar "…#Pizza" traería también "…#PizzaBase".
        self._commit([
            self._change(f'Declaration(Class(<{self.IRI}Base>))', name='PizzaBase'),
        ])

        self.assertEqual(self._get(iri=self.IRI).json()['count'], 0)

    def test_the_entry_brings_the_prefixes_of_its_document(self):
        history_entry = self._commit([self._change(f'Declaration(Class(<{self.IRI}>))')])
        document = {'prefixes': {'p:': 'http://example.org/p#'}, 'ontology_iri': 'http://example.org/p'}
        ProjectHistory.objects.filter(pk=history_entry.pk).update(metadata={'document': document})

        entry = self._get(iri=self.IRI).json()['results'][0]

        self.assertEqual(entry['document'], document)

    def test_the_entry_says_when_who_and_in_which_version(self):
        self._commit([self._change(f'Declaration(Class(<{self.IRI}>))')])

        entry = self._get(iri=self.IRI).json()['results'][0]

        # El cuándo, el quién y la versión van una vez por guardado y no en
        # cada axioma: repetirlos por fila era lo que volvía ilegible la lista.
        self.assertTrue(entry['recorded_at'])
        self.assertEqual(entry['user_display'], 'owner')
        self.assertTrue(entry['commit_label'])
        self.assertEqual(entry['changes'][0]['manchester'], 'Pizza SubClassOf Comida')

    def test_the_entry_carries_the_note_and_the_change_labels_like_the_audit(self):
        record_full_commit(
            make_commit(self.project, self.owner, commit_hash='nota01'),
            self.project, 'Guardar pizza.owl', user=self.owner,
            justification='Pizza pasa a ser comida',
            changes=[self._change(f'SubClassOf(<{self.IRI}> <http://example.org/p#Comida>)')],
        )

        entry = self._get(iri=self.IRI).json()['results'][0]

        # La nota de quien guardó, aparte del asunto que arma el sistema.
        self.assertEqual(entry['justification'], 'Pizza pasa a ser comida')
        # Los nombres que usa la tabla de la auditoría, para dibujarlo igual.
        change = entry['changes'][0]
        self.assertEqual(change['entity_type_label'], 'Clase')
        self.assertTrue(change['axiom_type_label'])
        self.assertEqual(change['children_count'], 0)

    def test_groups_the_changes_by_commit(self):
        self._commit([
            self._change(f'Declaration(Class(<{self.IRI}>))'),
            self._change(f'SubClassOf(<{self.IRI}> <http://example.org/p#Comida>)'),
        ], commit_hash='aaa111')
        self._commit([
            self._change(f'SubClassOf(<{self.IRI}> <http://example.org/p#Plato>)'),
        ], commit_hash='bbb222')

        body = self._get(iri=self.IRI).json()

        # Dos guardados, no tres cambios sueltos: los que entraron juntos se
        # explican entre sí.
        self.assertEqual(body['count'], 2)
        self.assertEqual(
            sorted(entry['changes_count'] for entry in body['results']), [1, 2],
        )

    def test_paginates_over_commits(self):
        for index in range(3):
            self._commit(
                [self._change(f'Declaration(Class(<{self.IRI}>))')],
                commit_hash=f'c{index}',
            )

        body = self._get(iri=self.IRI, limit=2).json()

        self.assertEqual(body['count'], 3)
        self.assertEqual(len(body['results']), 2)
        self.assertEqual(len(self._get(iri=self.IRI, limit=2, offset=2).json()['results']), 1)

    def test_a_commit_only_previews_its_changes(self):
        self._commit([
            self._change(f'Declaration(Class(<{self.IRI}>))') for _ in range(3)
        ])

        entry = self._get(iri=self.IRI, limit=10).json()['results'][0]

        # El total va completo aunque se adelanten solo algunos: de ahí sale el
        # "ver los otros N".
        self.assertEqual(entry['changes_count'], 3)

    def test_asking_for_one_commit_paginates_its_changes(self):
        self._commit([
            self._change(f'Declaration(Class(<{self.IRI}>))') for _ in range(3)
        ])
        entry_id = self._get(iri=self.IRI).json()['results'][0]['history_id']

        body = self._get(iri=self.IRI, history_id=entry_id, limit=2, offset=2).json()

        # Una restauración deja decenas de miles de cambios en un solo guardado,
        # así que el detalle también se pide de a tramos.
        self.assertEqual(body['count'], 3)
        self.assertEqual(len(body['results']), 1)

    def _rename(self, old_iri, new_iri):
        """Una fila como la que deja un renombre: sin forma canonica."""
        return {
            'change_type': ProjectCommitChange.ChangeType.RENAMED,
            'entity_type': '',
            'entity_name': new_iri,
            'canonical_axiom': '',
            'value': {
                'type': 'Rename', 'editor': 'rename',
                'old_iri': old_iri, 'new_iri': new_iri,
            },
        }

    def test_a_change_carries_its_type_by_name(self):
        """La pantalla recibe el tipo como se lee, no como se guarda.

        El valor es un código —`OntologyClass`, `SubClassOf`— y la tabla de
        cambios lo mostraba tal cual, en inglés y pegado.
        """
        from audit.serializers import commit_change_payload

        change = ProjectCommitChange(
            change_type=ProjectCommitChange.ChangeType.RENAMED,
            entity_type='OntologyClass',
            entity_name='http://example.org/p#Pizzeta',
            value={},
        )

        payload = commit_change_payload(change)

        self.assertEqual(payload['entity_type'], 'OntologyClass')
        self.assertEqual(payload['entity_type_label'], 'Clase')

    def test_a_rename_shows_up_in_the_history_of_both_names(self):
        new_iri = 'http://example.org/p#Pizzeta'
        self._commit([self._rename(self.IRI, new_iri)])

        # Buscar solo por `canonical_axiom` la perderia: un renombre no describe
        # un axioma, asi que no tiene forma canonica. Y es justo el cambio que
        # mas le interesa a quien mira la historia de la entidad.
        self.assertEqual(self._get(iri=self.IRI).json()['count'], 1)
        self.assertEqual(self._get(iri=new_iri).json()['count'], 1)

    def test_a_rename_row_carries_both_names(self):
        new_iri = 'http://example.org/p#Pizzeta'
        self._commit([self._rename(self.IRI, new_iri)])

        row = self._get(iri=self.IRI).json()['results'][0]['changes'][0]

        # No tiene axioma que mostrar: lo que la pantalla dibuja son los dos
        # nombres.
        self.assertEqual(row['change_type'], 'RENAMED')
        self.assertEqual(row['canonical_axiom'], '')
        self.assertEqual(row['old_iri'], self.IRI)
        self.assertEqual(row['new_iri'], new_iri)

    def test_an_axiom_row_has_no_rename_ends(self):
        self._commit([self._change(f'Declaration(Class(<{self.IRI}>))')])

        row = self._get(iri=self.IRI).json()['results'][0]['changes'][0]

        self.assertEqual(row['old_iri'], '')
        self.assertEqual(row['new_iri'], '')

    def test_requires_the_iri(self):
        self.assertEqual(self._get().status_code, 400)

    def test_an_outsider_cannot_read_it(self):
        self.assertEqual(self._get(user=self.outsider, iri=self.IRI).status_code, 403)

    def test_empty_when_nothing_touched_it(self):
        body = self._get(iri=self.IRI).json()

        self.assertEqual(body['count'], 0)
        self.assertEqual(body['results'], [])


class HistoryByVersionTests(TestCase):
    """El historial agrupado por versión: cada entrada dice a cuál pertenece.

    Un guardado por su commit, un evento de versión por la versión a la que
    apunta, y el resto por la fecha, dentro del período de cada versión.
    """

    def setUp(self):
        from datetime import timedelta

        from django.utils import timezone

        from versioning.models import ProjectVersion

        from .utils import record_version_event

        project_utils.sync_roles_and_permissions()
        self.owner = User.objects.create_user(username='owner', password='x')
        self.outsider = User.objects.create_user(username='ajeno', password='x')
        self.project = project_utils.create_project(name='Proyecto', owner=self.owner)
        ProjectHistory.objects.all().delete()

        now = timezone.now()
        self.v0 = versioning_utils.get_open_version(self.project)
        # Un guardado de la v0, mientras está abierta.
        self.commit = make_commit(self.project, self.owner)
        # La v0 empezó hace dos días y se cerró ayer; ahí empezó la v1.
        ProjectVersion.objects.filter(pk=self.v0.pk).update(
            start_date=now - timedelta(days=2), finish_date=now - timedelta(days=1),
            finish_approver=self.owner,
        )
        self.v1 = ProjectVersion.objects.create(project=self.project, number=1)
        ProjectVersion.objects.filter(pk=self.v1.pk).update(start_date=now - timedelta(days=1))
        self.v0.refresh_from_db()

        self.in_v0 = record_project_history(
            self.project, ProjectHistory.EventType.MEMBER_ADDED, 'Antes del cierre',
            recorded_at=now - timedelta(days=1, hours=12), user=self.owner,
        )
        self.saved = record_project_history(
            self.project, ProjectHistory.EventType.COMMIT, 'Guardar',
            recorded_at=now - timedelta(hours=1), project_commit=self.commit, user=self.owner,
        )
        # Se registra ahora, ya en el período de la v1, pero es de la v0.
        self.closing = record_version_event(
            self.v0, ProjectHistory.EventType.VERSION_FINISH_APPROVED,
            'Aprobó el cierre de la versión v0.', user=self.owner,
        )
        self.in_v1 = record_project_history(
            self.project, ProjectHistory.EventType.MEMBER_ADDED, 'Después del cierre',
            recorded_at=now, user=self.owner,
        )

    def _history(self, **params):
        self.client.force_login(self.owner)
        return self.client.get(
            reverse('audit-project-history', args=[self.project.id]), params
        ).json()

    def test_each_entry_says_its_version(self):
        versions = {
            entry['message']: entry['version']['label']
            for entry in self._history()['results']
        }

        self.assertEqual(versions['Antes del cierre'], 'v0')
        # Por su commit, aunque se haya registrado después del cierre.
        self.assertEqual(versions['Guardar'], 'v0')
        # El cierre aprobado es de la versión que cierra.
        self.assertEqual(versions['Aprobó el cierre de la versión v0.'], 'v0')
        self.assertEqual(versions['Después del cierre'], 'v1')

    def test_filters_by_version_with_the_same_rule(self):
        from_v0 = {entry['message'] for entry in self._history(version=0)['results']}
        from_v1 = {entry['message'] for entry in self._history(version=1)['results']}

        self.assertEqual(
            from_v0, {'Antes del cierre', 'Guardar', 'Aprobó el cierre de la versión v0.'},
        )
        self.assertEqual(from_v1, {'Después del cierre'})
        self.assertEqual(self._history(version=7)['results'], [])

    def test_the_filters_bring_the_versions_newest_first(self):
        self.client.force_login(self.owner)
        versions = self.client.get(
            reverse('audit-history-filters', args=[self.project.id])
        ).json()['versions']

        self.assertEqual([v['label'] for v in versions], ['v1', 'v0'])
        current, closed = versions
        self.assertTrue(current['is_current'])
        self.assertEqual(current['status'], 'open')
        self.assertEqual(closed['status'], 'closed')
        self.assertEqual(closed['approved_by'], 'owner')
        self.assertEqual(closed['commits'], 1)

    def test_the_export_says_the_version(self):
        self.client.force_login(self.owner)
        body = self.client.get(
            reverse('audit-history-export', args=[self.project.id]), {'version': 1},
        ).content.decode('utf-8')

        self.assertIn('Version', body.splitlines()[0])
        self.assertIn('Después del cierre', body)
        self.assertNotIn('Antes del cierre', body)
