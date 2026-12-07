"""Las ontologías de un proyecto: crearlas, renombrarlas, eliminarlas y recuperarlas.

Lo que se cuida acá es que una ontología conserve su identidad aunque cambie el
nombre de su archivo, y que eliminarla no rompa nada de lo que la recordaba:
sus guardados siguen restaurándose, y uno de ellos la trae de vuelta.
"""
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings

from audit.models import ProjectCommitChange, ProjectHistory
from core.fsutils import remove_tree
from core.ontology_entities import OntologyEntityType
from editor import ontology_files
from editor import utils as owl_utils
from editor.tests import FakeGateway
from projects import utils as project_utils
from projects.models import GraphView, ProjectOntologyFile, Role
from versioning import editing
from versioning import repository
from versioning.models import ProjectCommit


User = get_user_model()


class FakeRegistry:
    """El registro del gateway, para lo que no es de un proyecto: crear el archivo."""

    def __init__(self):
        self.created = []

    def createOntologyFile(self, path, iri, version_iri):
        self.created.append((iri, version_iri))
        Path(path).write_text(f'<rdf about="{iri}"/>', encoding="utf-8")
        return "OK"

    def unload(self, project_id):
        return True


class FilenameTests(SimpleTestCase):
    """Qué nombres sirven para el archivo de una ontología."""

    def test_the_extension_is_added_if_missing(self):
        self.assertEqual(ontology_files.normalize_filename("pizza"), "pizza.owl")
        self.assertEqual(ontology_files.normalize_filename(" pizza.OWL "), "pizza.owl")

    def test_capitals_are_kept(self):
        self.assertEqual(ontology_files.normalize_filename("Pizza"), "Pizza.owl")

    def test_names_that_a_file_system_rejects_are_refused(self):
        for name in ("", "  ", ".owl", "carpeta/pizza", "a\\b", "pi:zza", "pizza?", ".oculto", "con", "nul.owl"):
            with self.subTest(name=name), self.assertRaises(ValidationError):
                ontology_files.normalize_filename(name)


class OntologyFilesTests(TestCase):
    """Crear, renombrar y eliminar desde el editor, y recuperar desde la auditoría."""

    def setUp(self):
        project_utils.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-ontology-files-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(username="owner", password="x")
        self.project = project_utils.create_project(name="Proyecto test", owner=self.owner)
        self.editor = User.objects.create_user(username="editor", password="x")
        project_utils.add_member(self.project, self.editor, role_codes=["ontology_expert"])

        self.client.force_login(self.editor)
        editing.acquire(self.project, self.editor)

        self.gateway = FakeGateway()
        self.registry = FakeRegistry()

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    # --- ayudas ---

    def _patched(self):
        return patch("editor.utils.get_owl", autospec=True, return_value=self.gateway)

    def _upload(self, name="pizza.owl", content=b"<rdf>original</rdf>"):
        with self._patched():
            return self.client.post(
                f"/api/editor/{self.project.id}/upload/",
                {
                    "project_id": self.project.id,
                    "file": SimpleUploadedFile(name, content, content_type="application/rdf+xml"),
                },
            )

    def _post(self, path, body):
        with self._patched(), patch("editor.utils.get_registry", return_value=self.registry):
            return self.client.post(path, data=json.dumps(body), content_type="application/json")

    def _editor(self, path, body=None):
        return self._post(f"/api/editor/{self.project.id}{path}", body or {})

    def _save(self, content):
        """Un guardado que cambia el contenido del archivo abierto."""
        self.gateway.contents = content
        with self._patched():
            self.client.post(
                f"/api/editor/{self.project.id}/class/add/",
                data=json.dumps({"project_id": self.project.id, "iri": f"http://example.org/{len(content)}"}),
                content_type="application/json",
            )
            response = self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps({"project_id": self.project.id}),
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 200, response.content)
        return ProjectCommit.objects.order_by("-creation_date", "-id").first()

    def _revert(self, commit, **body):
        return self._post(f"/api/versioning/commits/{commit.id}/revert/", body)

    def _ontology(self, name):
        return ProjectOntologyFile.objects.get(project=self.project, filename=name)

    def _file(self, name):
        return self.repos_root / str(self.project.id) / name

    # --- importar ---

    def test_importing_registers_the_ontology_and_its_save(self):
        self._upload("pizza.owl")

        ontology = self._ontology("pizza.owl")
        self.assertEqual(ontology.created_by, self.editor)
        self.assertFalse(ontology.is_deleted)
        self.assertEqual(ProjectCommit.objects.get().ontology, ontology)

    def test_the_list_says_which_one_is_open_by_id(self):
        self._upload("pizza.owl")
        self._upload("vinos.owl")

        with self._patched():
            payload = self.client.get(f"/api/editor/{self.project.id}/ontologies/").json()

        names = [row["filename"] for row in payload["ontologies"]]
        self.assertEqual(names, ["pizza.owl", "vinos.owl"])
        self.assertEqual(payload["current_id"], self._ontology("vinos.owl").id)

    # --- crear ---

    def test_creating_writes_an_empty_ontology_opens_it_and_saves_it(self):
        response = self._editor("/ontologies/create/", {
            "filename": "nueva",
            "iri": "http://example.org/nueva",
            "version_iri": "http://example.org/nueva/1.0",
        })

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["file"], "nueva.owl")
        self.assertTrue(self._file("nueva.owl").exists())
        self.assertEqual(self.registry.created, [("http://example.org/nueva", "http://example.org/nueva/1.0")])
        self.assertEqual(owl_utils.get_current_ontology_filename(self.project.id), "nueva.owl")

        ontology = self._ontology("nueva.owl")
        history = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.ONTOLOGY_CREATED)
        self.assertEqual(history.project_commit.ontology, ontology)
        change = history.changes.get()
        self.assertEqual(change.change_type, ProjectCommitChange.ChangeType.ADDED)
        self.assertEqual(change.entity_type, OntologyEntityType.ONTOLOGY_FILE)
        self.assertEqual(change.value["iri"], "http://example.org/nueva")

    def test_creating_refuses_a_name_already_in_use(self):
        self._upload("pizza.owl")

        response = self._editor("/ontologies/create/", {"filename": "PIZZA", "iri": "http://example.org/p"})

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "name_taken")
        self.assertEqual(self.registry.created, [])

    def test_creating_refuses_an_iri_that_is_not_absolute(self):
        for iri in ("", "pizza", "http://a b"):
            with self.subTest(iri=iri):
                response = self._editor("/ontologies/create/", {"filename": "nueva", "iri": iri})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["code"], "invalid_iri")
        self.assertFalse(self._file("nueva.owl").exists())

    # --- renombrar ---

    def test_renaming_moves_the_file_and_keeps_the_identity(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        imported = ProjectCommit.objects.get()

        response = self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "pizzas"})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(self._file("pizza.owl").exists())
        self.assertEqual(self._file("pizzas.owl").read_bytes(), b"<rdf>original</rdf>")
        self.assertFalse(repository.is_dirty(self.project))
        self.assertEqual(owl_utils.get_current_ontology_filename(self.project.id), "pizzas.owl")

        ontology.refresh_from_db()
        self.assertEqual(ontology.filename, "pizzas.owl")
        # El guardado de antes sigue diciendo cómo se llamaba, y es de la misma.
        imported.refresh_from_db()
        self.assertEqual(imported.ontology_file, "pizza.owl")
        self.assertEqual(imported.ontology, ontology)

        history = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.ONTOLOGY_RENAMED)
        self.assertEqual(history.project_commit.ontology, ontology)
        self.assertEqual(history.changes.get().value, {"from": "pizza.owl", "to": "pizzas.owl"})

    def test_renaming_only_the_capitals_works(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")

        response = self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "Pizza.owl"})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(owl_utils.list_ontology_files(self.project.id), ["Pizza.owl"])
        self.assertFalse(repository.is_dirty(self.project))

    def test_renaming_with_unsaved_changes_is_refused(self):
        """El guardado del renombre no llevaría lo editado, y se perdería."""
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        self.gateway.set_unsaved(True)

        response = self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "otra"})

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "unsaved_changes")
        self.assertTrue(self._file("pizza.owl").exists())

    def test_renaming_rolls_back_git_database_and_state_if_state_write_fails(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        head_before = repository.head_sha(self.project)
        real_set_current = owl_utils.set_current_ontology_filename

        def write_then_fail(project_id, filename):
            real_set_current(project_id, filename)
            if filename == "pizzas.owl":
                raise OSError("state file locked")

        with self._patched(), patch(
            "editor.ontology_files.owl_utils.set_current_ontology_filename",
            side_effect=write_then_fail,
        ):
            with self.assertRaises(OSError):
                ontology_files.rename(
                    self.project, ontology, "pizzas", self.editor,
                )

        ontology.refresh_from_db()
        self.assertEqual(ontology.filename, "pizza.owl")
        self.assertEqual(repository.head_sha(self.project), head_before)
        self.assertEqual(
            owl_utils.get_current_ontology_filename(self.project.id), "pizza.owl",
        )
        self.assertTrue(self._file("pizza.owl").exists())
        self.assertFalse(self._file("pizzas.owl").exists())

    def test_renaming_to_a_name_in_use_is_refused(self):
        self._upload("pizza.owl")
        self._upload("vinos.owl")

        response = self._editor(
            f"/ontologies/{self._ontology('pizza.owl').id}/rename/", {"filename": "Vinos"},
        )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "name_taken")

    def test_graph_views_follow_a_renamed_ontology(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        project_utils.save_graph_view(
            self.project, self.editor, name="Principal", ontology_file="pizza.owl", nodes=["a"],
        )

        self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "pizzas"})

        views = self.client.get(f"/api/projects/{self.project.id}/graph-views/?file=pizzas.owl").json()
        self.assertEqual([view["name"] for view in views["views"]], ["Principal"])
        self.assertEqual(views["views"][0]["ontology_file"], "pizzas.owl")

    # --- eliminar ---

    def test_deleting_takes_the_file_out_and_keeps_the_history(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")

        response = self._editor(f"/ontologies/{ontology.id}/delete/", {"justification": "Duplicada"})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(response.json()["was_current"])
        self.assertFalse(self._file("pizza.owl").exists())
        self.assertFalse(repository.is_dirty(self.project))
        self.assertIsNone(owl_utils.get_current_ontology_filename(self.project.id))

        ontology.refresh_from_db()
        self.assertTrue(ontology.is_deleted)
        self.assertEqual(ontology.deleted_by, self.editor)
        history = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.ONTOLOGY_DELETED)
        self.assertEqual(history.justification, "Duplicada")
        self.assertEqual(history.project_commit.ontology, ontology)
        # Su guardado de antes sigue ahí.
        self.assertEqual(ProjectCommit.objects.filter(ontology=ontology).count(), 2)

        with self._patched():
            listed = self.client.get(f"/api/editor/{self.project.id}/ontologies/").json()
        self.assertEqual(listed["ontologies"], [])

    def test_deleting_needs_its_own_permission(self):
        self._upload("pizza.owl")
        role = Role.objects.get(code="ontology_expert")
        role.permissions.remove(*role.permissions.filter(code="DELETE_ONTOLOGY"))

        response = self._editor(f"/ontologies/{self._ontology('pizza.owl').id}/delete/")

        self.assertEqual(response.status_code, 403)
        self.assertTrue(self._file("pizza.owl").exists())

    def test_deleting_needs_the_editing_mode(self):
        self._upload("pizza.owl")
        editing.release(self.project, self.editor)

        response = self._editor(f"/ontologies/{self._ontology('pizza.owl').id}/delete/")

        self.assertEqual(response.status_code, 409)
        self.assertTrue(self._file("pizza.owl").exists())

    def test_deleting_one_that_is_not_open_leaves_the_open_one_alone(self):
        self._upload("pizza.owl")
        self._upload("vinos.owl")

        response = self._editor(f"/ontologies/{self._ontology('pizza.owl').id}/delete/")

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["was_current"])
        self.assertEqual(owl_utils.get_current_ontology_filename(self.project.id), "vinos.owl")

    def test_deleting_rolls_back_git_database_and_state_if_state_clear_fails(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        head_before = repository.head_sha(self.project)
        real_clear_current = owl_utils.clear_current_ontology_filename

        def clear_then_fail(project_id):
            real_clear_current(project_id)
            raise OSError("state file locked")

        with self._patched(), patch(
            "editor.ontology_files.owl_utils.clear_current_ontology_filename",
            side_effect=clear_then_fail,
        ):
            with self.assertRaises(OSError):
                ontology_files.delete(self.project, ontology, self.editor)

        ontology.refresh_from_db()
        self.assertFalse(ontology.is_deleted)
        self.assertEqual(repository.head_sha(self.project), head_before)
        self.assertEqual(
            owl_utils.get_current_ontology_filename(self.project.id), "pizza.owl",
        )
        self.assertTrue(self._file("pizza.owl").exists())

    def test_a_deleted_name_can_be_used_by_another_ontology(self):
        """Es otra ontología: no hereda los guardados ni las vistas de la eliminada."""
        self._upload("pizza.owl")
        old = self._ontology("pizza.owl")
        project_utils.save_graph_view(
            self.project, self.editor, name="Principal", ontology_file="pizza.owl", nodes=["a"],
        )
        self._editor(f"/ontologies/{old.id}/delete/")

        response = self._upload("pizza.owl")

        self.assertEqual(response.status_code, 200, response.content)
        new = ProjectOntologyFile.objects.active().get(project=self.project)
        self.assertNotEqual(new.id, old.id)
        views = self.client.get(f"/api/projects/{self.project.id}/graph-views/?file=pizza.owl").json()
        self.assertEqual(views["views"], [])

    # --- recuperar ---

    def test_restoring_a_save_of_a_deleted_ontology_brings_it_back(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        imported = ProjectCommit.objects.get()
        self._editor(f"/ontologies/{ontology.id}/delete/")

        with self._patched():
            preview = self.client.get(
                f"/api/versioning/commits/{imported.id}/revert/preview/?diff=0").json()
        self.assertEqual(preview["recovery"], {"filename": "pizza.owl", "name_taken": False})

        response = self._revert(imported)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self._file("pizza.owl").read_bytes(), b"<rdf>original</rdf>")
        self.assertFalse(repository.is_dirty(self.project))
        ontology.refresh_from_db()
        self.assertFalse(ontology.is_deleted)
        # Volvió la misma: su historia sigue siendo suya.
        self.assertEqual(ProjectCommit.objects.filter(ontology=ontology).count(), 3)
        # No había ninguna abierta, así que queda abierta la recuperada.
        self.assertEqual(owl_utils.get_current_ontology_filename(self.project.id), "pizza.owl")
        change = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.ONTOLOGY_REVERTED,
        ).get().changes.get()
        self.assertEqual(change.change_type, ProjectCommitChange.ChangeType.ADDED)
        self.assertTrue(change.value["recovered"])

    def test_restoring_the_deletion_brings_back_the_state_before_it(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        self._save("<rdf>editada</rdf>")
        self._editor(f"/ontologies/{ontology.id}/delete/")
        deletion = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.ONTOLOGY_DELETED).project_commit

        response = self._revert(deletion)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self._file("pizza.owl").read_text(encoding="utf-8"), "<rdf>editada</rdf>")

    def test_recovering_under_a_name_in_use_asks_for_another(self):
        self._upload("pizza.owl")
        old = self._ontology("pizza.owl")
        imported = ProjectCommit.objects.get()
        self._editor(f"/ontologies/{old.id}/delete/")
        self._upload("pizza.owl", content=b"<rdf>otra</rdf>")

        refused = self._revert(imported)
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.json()["code"], "name_taken")

        response = self._revert(imported, filename="pizza-vieja")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self._file("pizza-vieja.owl").read_bytes(), b"<rdf>original</rdf>")
        self.assertEqual(self._file("pizza.owl").read_bytes(), b"<rdf>otra</rdf>")
        old.refresh_from_db()
        self.assertEqual(old.filename, "pizza-vieja.owl")
        self.assertFalse(old.is_deleted)

    def test_restoring_a_save_from_before_a_rename_writes_the_current_file(self):
        """Con el nombre de entonces, el archivo viejo volvería al lado del nuevo."""
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        imported = ProjectCommit.objects.get()
        self._save("<rdf>editada</rdf>")
        self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "pizzas"})

        response = self._revert(imported)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(owl_utils.list_ontology_files(self.project.id), ["pizzas.owl"])
        self.assertEqual(self._file("pizzas.owl").read_bytes(), b"<rdf>original</rdf>")
        restored = ProjectCommit.objects.order_by("-creation_date", "-id").first()
        self.assertEqual(restored.ontology_file, "pizzas.owl")
        self.assertEqual(restored.ontology, ontology)

    def test_the_audit_neighbours_follow_the_ontology_across_a_rename(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "pizzas"})
        renamed = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.ONTOLOGY_RENAMED)

        detail = self.client.get(
            f"/api/audit/projects/{self.project.id}/history/{renamed.id}/").json()

        self.assertEqual(detail["previous_commit"]["label"], ProjectCommit.objects.get(ontology_file="pizza.owl").label)
        self.assertEqual(detail["ontology"], {
            "id": ontology.id,
            "file_at_commit": "pizzas.owl",
            "filename": "pizzas.owl",
            "deleted": False,
        })

    def test_the_revision_says_which_instance_of_the_ontology_it_is(self):
        """Restaurar vuelve a leer la ontología y la revisión arranca de nuevo.

        El editor guarda la estructura por revisión: sin el epoch, la 1 de antes
        de restaurar y la 1 de después se veían iguales, y seguía mostrando lo
        de antes hasta recargar la página.
        """
        self._upload("pizza.owl")
        url = f"/api/editor/{self.project.id}/revision/"

        self.gateway.revisionToken = lambda: "k3f9:1"
        with self._patched():
            loaded = self.client.get(url).json()
        self.gateway.revisionToken = lambda: ""
        with self._patched():
            released = self.client.get(url).json()

        self.assertEqual(loaded["epoch"], "k3f9")
        self.assertEqual(released["epoch"], "")

    # --- lo que ven los demás ---

    def test_the_pulse_follows_the_open_ontology_and_the_list(self):
        self._upload("pizza.owl")
        ontology = self._ontology("pizza.owl")
        url = f"/api/projects/{self.project.id}/pulse/"
        before = self.client.get(url).json()

        self._editor(f"/ontologies/{ontology.id}/rename/", {"filename": "pizzas"})
        after = self.client.get(url).json()

        self.assertEqual(before["ontology"]["id"], ontology.id)
        self.assertEqual(after["ontology"]["id"], ontology.id)
        self.assertEqual(after["ontology"]["file"], "pizzas.owl")
        self.assertNotEqual(before["ontologies"]["token"], after["ontologies"]["token"])

        self._editor(f"/ontologies/{ontology.id}/delete/")
        gone = self.client.get(url).json()
        self.assertIsNone(gone["ontology"]["file"])
        self.assertIsNone(gone["ontology"]["id"])
