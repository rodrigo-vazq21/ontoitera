import json
import os
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.test import SimpleTestCase, TestCase, override_settings
from py4j.protocol import Py4JJavaError, Py4JNetworkError

from audit.models import (
    ProjectCommitChange,
    ProjectHistory,
)
from core.fsutils import STAGED_UPLOAD_NAME, remove_tree
from core.ontology_entities import OntologyEntityType
from editor import change_descriptors
from editor import utils as owl_utils
from editor import views as editor_views
from editor.views import INVALID_IMPORT
from ontoitera.owl_gateway import FAILED_MESSAGE, UNAVAILABLE_MESSAGE
from projects import utils as project_utils
from accounts.models import PreferenceProjectDisplay
from quality.models import QualityEvaluation, QualityMetricValue
# El fixture de medidas base vive con los tests de `quality`, que es su dueño.
# Importarlo evita mantener las mismas 19 cifras en dos lugares.
from quality.tests import BASE_MEASUREMENTS
from versioning import editing
from versioning import repository
from versioning import utils as versioning_utils
from versioning.models import ProjectCommit


# Respuesta vacía de cada sección de la estructura, con la forma del contrato.
#
# Los dobles del gateway tienen que devolver JSON válido: desde que la lectura
# se serializa en Java, `editor.utils` la parsea, y un doble que responda
# cualquier otra cosa falla al parsear en vez de ejercitar la vista.
EMPTY_SECTIONS = {
    "getCoreJson": {
        "revision": 0,
        "iri": "http://example.org/test",
        "classes": [],
        "class_labels": {},
        "deprecated_classes": 0,
        "subclass_relations": [],
    },
    "getIndividualsJson": {"revision": 0, "individuals": []},
    "getPropertiesJson": {
        "revision": 0,
        "object_properties": [],
        "data_properties": [],
        "data_property_ranges": {},
    },
    "getGraphJson": {
        "ontology_iri": "http://example.org/test",
        "ontology_name": "test",
        "nodes": [],
        "edges": [],
        "truncated": False,
    },
    "getGraphForNodesJson": {
        "ontology_iri": "http://example.org/test",
        "ontology_name": "test",
        "nodes": [],
        "edges": [],
        "truncated": False,
    },
    # No son "secciones", pero comparten el mecanismo: el doble con autospec
    # necesita un JSON de verdad o la vista falla al parsear un MagicMock.
    "getClassTreeJson": {"parent": "", "classes": [], "total": 0, "truncated": False},
    "getEntityAxiomsJson": {"node": "", "axioms": [], "truncated": False},
    "getRenderingOptionsJson": {"properties": [], "prefixes": {}},
    "getGraphClosureJson": {"edges": [], "truncated": False},
    "getGraphNeighborListJson": {
        "node": "",
        "total": 0,
        "offset": 0,
        "next_offset": 0,
        "neighbors": [],
    },
    "searchEntitiesJson": {"results": []},
    "getAnnotationsJson": {
        "revision": 0,
        "annotation_assertions": [],
        "total": 0,
        "offset": 0,
        "limit": 200,
    },
}

# Preferencias de "Mostrar como" de los tests: por rdfs:label en un idioma.
_BY_LABEL_IN_PT = {
    "render_mode": "annotation",
    "annotations": [{"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": ["pt"]}],
}
_BY_LABEL_IN_ES = {
    "render_mode": "annotation",
    "annotations": [{"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": ["es"]}],
}

EMPTY_SUMMARY = {
    "iri": "http://example.org/test",
    "classes": [],
    "object_properties": [],
    "individuals": [],
    "data_properties": [],
}

User = get_user_model()


class ProjectScopedOntologyTests(TestCase):
    """Los endpoints del editor contra el repositorio git del proyecto.

    Corre en TestCase, donde las callbacks de `transaction.on_commit` no se
    ejecutan y por lo tanto `create_project` no llega a crear el repositorio.
    No hace falta: `commit_paths` llama a `ensure_repo`, que es idempotente, así
    que el repositorio nace en el primer commit.
    """

    def setUp(self):
        project_utils.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-editor-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(username="owner", password="x")
        # Por create_project y no Project.objects.create: es lo que abre la v0 y
        # deja el proyecto en condiciones de recibir commits.
        self.project = project_utils.create_project(name="Proyecto test", owner=self.owner)

        self.editor = User.objects.create_user(username="editor", password="x")
        project_utils.add_member(self.project, self.editor, role_codes=["ontology_expert"])
        self.other = User.objects.create_user(username="other", password="x")

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    def _take_editing_mode(self, user=None):
        editing.acquire(self.project, user or self.editor)

    def _upload(
        self,
        name="test.owl",
        content=b"<rdf></rdf>",
        load_result="OK:http://example.org/test",
        missing_imports=(),
        convert_result="OK:2",
        on_load=None,
    ):
        from django.core.files.uploadedfile import SimpleUploadedFile

        def convert(source, target, target_format):
            # La conversión es de la OWL API: acá alcanza con que escriba algo.
            self.converted.append((source, target, target_format))
            if convert_result.startswith("OK"):
                Path(target).write_bytes(b"<rdf:RDF>convertido</rdf:RDF>")
            return convert_result

        self.converted = []
        with patch("editor.utils.get_owl") as mock_get_owl, \
                patch("editor.utils.get_registry") as mock_registry:
            mock_get_owl.return_value.loadOntology.return_value = load_result
            if on_load is not None:
                mock_get_owl.return_value.loadOntology.side_effect = on_load
            mock_get_owl.return_value.getMissingImports.return_value = list(missing_imports)
            mock_registry.return_value.convertOntology.side_effect = convert
            response = self.client.post(
                f"/api/editor/{self.project.id}/upload/",
                {
                    "project_id": self.project.id,
                    "file": SimpleUploadedFile(
                        name, content, content_type="application/rdf+xml"
                    ),
                },
            )
        return response

    @staticmethod
    def _journal(*iris):
        """El diario del gateway con esas clases agregadas, en JSON.

        Desde que auditar es obligatorio, un gateway que no lo sepa responder
        hace fallar el guardado con 503, que es lo correcto: sin saber qué
        cambió no se puede commitear.
        """
        rows = [
            {
                "typeId": "Declaration",
                "category": "core",
                "editor": "structured",
                "logic": "",
                "manchester": f"Class: <{iri}>",
                "canonical": f"Declaration(Class(<{iri}>))",
                "fields": {"entity": iri},
                "subject": iri,
                "subjectKind": OntologyEntityType.ONTOLOGY_CLASS,
            }
            for iri in iris
        ]
        return json.dumps({
            "added_total": len(rows),
            "removed_total": 0,
            "added": rows,
            "removed": [],
            "truncated": False,
        })

    def _measurable_gateway(self, mock_get_owl):
        """Deja al gateway falso en condiciones de responder una medición real.

        `loadOntology` recuerda el path, para que `_gateway_holds` lo reconozca,
        y `getQualityBaseMetrics` devuelve el fixture de `quality`.
        """
        gateway = mock_get_owl.return_value
        loaded = {}

        def load(path, project_folder=None):
            loaded["path"] = path
            return "OK:http://example.org/test"

        gateway.loadOntology.side_effect = load
        gateway.getLoadedPath.side_effect = lambda: loaded.get("path", "")
        gateway.getOntologyIRI.return_value = "http://example.org/test"
        gateway.getQualityBaseMetrics.return_value = BASE_MEASUREMENTS
        gateway.getMissingImports.return_value = []
        # Sin esto devuelve un mock, que es truthy: todo proyecto parecería
        # tener cambios sin guardar.
        gateway.hasUnsavedChanges.return_value = False
        for name, payload in EMPTY_SECTIONS.items():
            getattr(gateway, name).return_value = json.dumps(payload)
        gateway.getSummaryJson.return_value = json.dumps(EMPTY_SUMMARY)
        gateway.getPendingChangesJson.return_value = self._journal(
            "http://example.org/Pizza")
        return gateway

    # --- permisos y modo edición ---

    def test_editing_requires_membership_and_manage_ontology_permission(self):
        self.client.force_login(self.other)

        with patch("editor.utils.get_owl") as mock_get_owl:
            response = self.client.post(
                f"/api/editor/{self.project.id}/class/add/",
                data=json.dumps({"project_id": self.project.id, "iri": "http://example.org/Test"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "edit_access_lost")
        self.assertIn("rol Ingeniero de Ontología", response.json()["error"])
        self.assertIn("Administrador del Proyecto", response.json()["error"])
        self.assertIn("gestionar participantes y roles", response.json()["error"])
        mock_get_owl.assert_not_called()

    def test_editing_requires_holding_the_editing_mode(self):
        """Tener el permiso no alcanza: hay que tomar el modo edición."""
        self.client.force_login(self.editor)

        with patch("editor.utils.get_owl") as mock_get_owl:
            response = self.client.post(
                f"/api/editor/{self.project.id}/class/add/",
                data=json.dumps({"project_id": self.project.id, "iri": "http://example.org/Test"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "edit_access_lost")
        mock_get_owl.assert_not_called()

    def test_upload_requires_holding_the_editing_mode(self):
        self.client.force_login(self.editor)
        response = self._upload()
        self.assertEqual(response.status_code, 409)

    # --- importar ---

    def test_upload_stores_the_file_and_commits_it(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        response = self._upload()

        self.assertEqual(response.status_code, 200)
        expected_path = self.repos_root / str(self.project.id) / "test.owl"
        self.assertTrue(expected_path.exists())

        payload = json.loads(response.content)
        self.assertEqual(payload["commit"]["label"], "v0.1")
        self.assertEqual(payload["commit"]["version"], "v0")
        self.assertEqual(ProjectCommit.objects.count(), 1)

    def test_the_upload_tells_the_whole_project_what_is_loading(self):
        """Una ontología grande tarda minutos: mientras carga, el pulso lo dice."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        seen = []

        def load(*_args):
            seen.append(editing.describe(self.project, self.owner)["loading"])
            return "OK:http://example.org/test"

        response = self._upload(name="go-basic.owl", on_load=load)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(seen[0]["file"], "go-basic.owl")
        self.assertIsNone(editing.describe(self.project, self.owner)["loading"])

    def test_upload_accepts_turtle_and_stores_it_as_rdfxml_owl(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        turtle = (
            b"@prefix owl: <http://www.w3.org/2002/07/owl#> .\n"
            b"<http://example.org/t> a owl:Ontology .\n"
        )

        response = self._upload(name="pizza.ttl", content=turtle)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(json.loads(response.content)["file"], "pizza.owl")
        stored = self.repos_root / str(self.project.id) / "pizza.owl"
        self.assertTrue(stored.exists())
        self.assertIn(b"<rdf:RDF", stored.read_bytes())
        self.assertFalse((self.repos_root / str(self.project.id) / "pizza.ttl").exists())
        # La convirtió el gateway, de un .ttl a RDF/XML, y el temporal no quedó.
        [(source, _target, target_format)] = self.converted
        self.assertTrue(source.endswith(".ttl"))
        self.assertEqual(target_format, "rdfxml")
        self.assertFalse(Path(source).exists())

    def test_an_owl_upload_is_not_converted(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        self.assertEqual(self._upload().status_code, 200)
        self.assertEqual(self.converted, [])

    def test_upload_rejects_an_invalid_turtle(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        response = self._upload(
            name="roto.ttl", content=b"esto no es turtle <<<",
            convert_result="ERROR:Encountered unexpected token",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(json.loads(response.content), INVALID_IMPORT)
        self.assertFalse((self.repos_root / str(self.project.id) / "roto.owl").exists())
        self.assertEqual(ProjectCommit.objects.count(), 0)

    def test_a_turtle_upload_with_the_gateway_down_is_not_blamed_on_the_file(self):
        """Sin gateway no se sabe si el archivo sirve: no se pide revisar el formato."""
        from django.core.files.uploadedfile import SimpleUploadedFile

        self.client.force_login(self.editor)
        self._take_editing_mode()

        # Sin mockear: la suite corre con el gateway cortado.
        response = self.client.post(
            f"/api/editor/{self.project.id}/upload/",
            {
                "project_id": self.project.id,
                "file": SimpleUploadedFile("pizza.ttl", b"<http://e.org/a> a <http://e.org/b> ."),
            },
        )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["code"], "gateway_unavailable")

    def test_upload_rejects_other_extensions(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        self.assertEqual(self._upload(name="x.txt").status_code, 400)

    def test_upload_is_blocked_while_a_version_finish_is_pending(self):
        """Con un cierre pendiente no se puede ni tomar el modo edición, así que
        el import queda cortado antes de escribir nada."""
        self.client.force_login(self.editor)
        version = versioning_utils.get_open_version(self.project)
        versioning_utils.request_finish_version(version.id, requested_by=self.owner)

        with self.assertRaises(editing.EditingUnavailable):
            self._take_editing_mode()

        response = self._upload("otra.owl")

        self.assertEqual(response.status_code, 409)
        self.assertFalse((self.repos_root / str(self.project.id) / "otra.owl").exists())

    def test_upload_reports_imports_that_could_not_be_resolved(self):
        """La ontología entra igual, pero el aviso llega al frontend.

        Es lo que le permite al usuario entender que faltan los axiomas que
        venían de ese import, en vez de ver una ontología incompleta sin
        explicación.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()

        response = self._upload(
            missing_imports=["http://www.ibm.com/xmlns/prod/serviceregistry/6/1/model"]
        )

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(
            payload["missing_imports"],
            ["http://www.ibm.com/xmlns/prod/serviceregistry/6/1/model"],
        )

    def test_select_ontology_also_reports_missing_imports(self):
        """Cambiar de ontología la vuelve a cargar en el gateway, así que los
        imports rotos se vuelven a encontrar y hay que volver a avisarlos."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("cars.owl")

        with patch("editor.utils.get_owl") as mock_get_owl:
            mock_get_owl.return_value.loadOntology.return_value = "OK:http://example.org/cars"
            mock_get_owl.return_value.getMissingImports.return_value = [
                "http://www.ibm.com/xmlns/prod/serviceregistry/6/1/model"
            ]
            response = self.client.post(
                f"/api/editor/{self.project.id}/ontologies/select/",
                data=json.dumps({"project_id": self.project.id, "filename": "cars.owl"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertEqual(
            payload["missing_imports"],
            ["http://www.ibm.com/xmlns/prod/serviceregistry/6/1/model"],
        )

    def test_selecting_a_file_that_does_not_open_hides_the_reason(self):
        """Un archivo del proyecto que quedó dañado no muestra el error de la OWL API."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("cars.owl")

        with patch("editor.utils.get_owl") as mock_get_owl:
            mock_get_owl.return_value.loadOntology.return_value = (
                "ERROR:Problem parsing file:/srv/cars.owl"
            )
            response = self.client.post(
                f"/api/editor/{self.project.id}/ontologies/select/",
                data=json.dumps({"project_id": self.project.id, "filename": "cars.owl"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 422)
        self.assertEqual(json.loads(response.content)["error"], owl_utils.UNREADABLE_MESSAGE)

    def test_a_failed_load_leaves_no_trace_in_the_project(self):
        """Un .owl que el gateway no puede abrir no debe dejar nada escrito.

        Si el archivo quedara en su lugar definitivo, el árbol de trabajo
        quedaría sucio y eso traba el cierre de la versión; y
        `.ontology_state.json` apuntaría a una ontología que no se puede cargar,
        con lo que todos los endpoints de edición del proyecto pasarían a
        responder 400.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()

        response = self._upload("rota.owl", load_result="ERROR:Problem parsing file:/srv/rota.owl")

        self.assertEqual(response.status_code, 422)
        # El motivo de la OWL API, con la ruta del servidor, no llega a la pantalla.
        self.assertEqual(json.loads(response.content), INVALID_IMPORT)

        project_dir = self.repos_root / str(self.project.id)
        self.assertFalse((project_dir / "rota.owl").exists())
        self.assertFalse((project_dir / ".ontology_state.json").exists())
        self.assertFalse((project_dir / STAGED_UPLOAD_NAME).exists())
        self.assertEqual(ProjectCommit.objects.count(), 0)

    def test_a_failed_load_leaves_the_project_untouched(self):
        """Importar un archivo roto no deja rastro en el proyecto.

        El archivo se escribe en un temporal y solo toma su nombre definitivo
        cuando el gateway lo pudo cargar. Sin eso quedaría un .owl que no abre,
        sin commitear, ensuciando el árbol y trabando el cierre de la versión.

        Va con otro nombre porque importar sobre uno ya usado se rechaza antes
        de llegar al gateway.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("cars.owl", b"<rdf>buena</rdf>")

        response = self._upload(
            "camiones.owl",
            b"<rdf>rota</rdf>",
            load_result="ERROR:Could not load imported ontology",
        )

        self.assertEqual(response.status_code, 422)
        # La que andaba sigue como estaba y la rota no llegó a existir.
        stored = self.repos_root / str(self.project.id) / "cars.owl"
        self.assertEqual(stored.read_text(encoding="utf-8"), "<rdf>buena</rdf>")
        self.assertFalse((self.repos_root / str(self.project.id) / "camiones.owl").exists())
        # Nada sin commitear: la versión del proyecto se sigue pudiendo cerrar.
        self.assertFalse(repository.is_dirty(self.project))
        self.assertEqual(ProjectCommit.objects.count(), 1)

    # --- calidad por versión ---

    def test_committing_records_the_quality_of_the_version(self):
        """Cada commit deja la calidad de la versión al día."""
        from django.core.files.uploadedfile import SimpleUploadedFile

        self.client.force_login(self.editor)
        self._take_editing_mode()

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/upload/",
                {
                    "project_id": self.project.id,
                    "file": SimpleUploadedFile(
                        "pizza.owl", b"<rdf></rdf>", content_type="application/rdf+xml"
                    ),
                },
            )

        self.assertEqual(response.status_code, 200)

        version = versioning_utils.get_open_version(self.project)
        evaluation = version.quality_evaluation
        self.assertEqual(evaluation.status, QualityEvaluation.Status.COMPLETED)
        self.assertEqual(evaluation.commit.label, "v0.1")
        self.assertEqual(evaluation.ontology_iri, "http://example.org/test")
        self.assertEqual(evaluation.values.count(), 19 + 11 + 8)
        self.assertIsNotNone(evaluation.overall_score)

    def test_a_quality_failure_does_not_break_the_import(self):
        """Medir no puede romper un guardado: el commit entra igual.

        El gateway carga la ontología pero no sabe medirla (es el caso de una
        versión vieja del gateway, o de una caída entre el commit y la
        medición). El import tiene que salir bien y dejar constancia del fallo.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()

        response = self._upload("rota.owl")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(ProjectCommit.objects.count(), 1)

        version = versioning_utils.get_open_version(self.project)
        evaluation = version.quality_evaluation
        self.assertEqual(evaluation.status, QualityEvaluation.Status.FAILED)
        self.assertTrue(evaluation.error)
        self.assertEqual(evaluation.values.count(), 0)

    def test_a_second_commit_updates_the_same_version_evaluation(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        def fake_save(path):
            Path(path).write_text("<rdf>dos</rdf>", encoding="utf-8")
            return "OK:"

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._upload_measurable(gateway)
            gateway.saveOntology.side_effect = fake_save
            self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps({"project_id": self.project.id, "filename": "pizza.owl"}),
                content_type="application/json",
            )

        version = versioning_utils.get_open_version(self.project)
        self.assertEqual(ProjectCommit.objects.count(), 2)
        self.assertEqual(QualityEvaluation.objects.count(), 1)
        self.assertEqual(version.quality_evaluation.commit.label, "v0.2")
        self.assertEqual(QualityMetricValue.objects.count(), 19 + 11 + 8)

    def _upload_measurable(self, gateway):
        from django.core.files.uploadedfile import SimpleUploadedFile

        return self.client.post(
            f"/api/editor/{self.project.id}/upload/",
            {
                "project_id": self.project.id,
                "file": SimpleUploadedFile(
                    "pizza.owl", b"<rdf>uno</rdf>", content_type="application/rdf+xml"
                ),
            },
        )

    def test_structure_reports_unsaved_changes_from_the_repository(self):
        """El editor se desmonta al cambiar de pestaña: el estado de "sin
        guardar" lo tiene que poder recuperar del backend."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            self._measurable_gateway(mock_get_owl)
            after_commit = self.client.get(f"/api/editor/{self.project.id}/structure/core/")

        # Un .owl tocado por fuera del gateway: es la mitad de la señal que el
        # gateway no puede ver, y por eso sigue mirándose el árbol de trabajo.
        ontology = self.repos_root / str(self.project.id) / "pizza.owl"
        ontology.write_text("<rdf>editado</rdf>", encoding="utf-8")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            self._measurable_gateway(mock_get_owl)
            after_edit = self.client.get(f"/api/editor/{self.project.id}/structure/core/")

        self.assertFalse(after_commit.json()["has_unsaved_changes"])
        self.assertTrue(after_edit.json()["has_unsaved_changes"])

    def test_each_section_answers_only_its_own_data(self):
        """Abrir el árbol de clases no tiene que traer las anotaciones.

        Es el punto de partir la estructura: sobre una ontología grande el
        grueso del payload son las anotaciones, y el editor muestra una pestaña
        por vez.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            self._measurable_gateway(mock_get_owl)
            core = self.client.get(f"/api/editor/{self.project.id}/structure/core/").json()
            annotations = self.client.get(
                f"/api/editor/{self.project.id}/structure/annotations/"
            ).json()

        self.assertIn("classes", core)
        self.assertNotIn("annotation_assertions", core)
        self.assertIn("annotation_assertions", annotations)
        self.assertNotIn("classes", annotations)
        # Cada sección dice a qué foto corresponde, para que el cliente sepa si
        # lo que tiene guardado sigue valiendo.
        self.assertIn("revision", core)
        self.assertIn("revision", annotations)

    def test_annotations_are_searched_and_paged_by_the_gateway(self):
        """Filtrar en el cliente obligaba a mandarlas todas.

        Medido sobre go-basic: 78 MB de JSON y 2,15 s solo en armarlo, para una
        pantalla que muestra un par de cientos de filas.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        page = {
            "revision": 3,
            "annotation_assertions": [
                {"subject": "http://e.org#A", "property": "http://e.org#label", "value": "uno"}
            ],
            "total": 512,
            "offset": 40,
            "limit": 200,
        }

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getAnnotationsJson.return_value = json.dumps(page)
            response = self.client.get(
                f"/api/editor/{self.project.id}/structure/annotations/",
                {"q": "uno", "offset": "40"},
            )

        gateway.getAnnotationsJson.assert_called_once_with("uno", 200, 40)
        payload = response.json()
        self.assertEqual(payload["total"], 512)
        self.assertEqual(len(payload["annotation_assertions"]), 1)

    def test_the_annotation_page_size_has_a_ceiling(self):
        """El tope lo pone el servidor: un limit enorme no trae la ontología entera."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self.client.get(
                f"/api/editor/{self.project.id}/structure/annotations/",
                {"limit": "999999"},
            )

        _, limit, _ = gateway.getAnnotationsJson.call_args.args
        self.assertEqual(limit, owl_utils.ANNOTATIONS_PAGE)

    def test_the_axioms_of_a_class_panel_come_with_the_chosen_one(self):
        """El botón de cada fila de "Axiomas" abre la pestaña con los de esa clase.

        No pasa por la búsqueda ni por la categoría: el gateway arma la página
        con los axiomas que nombran a la clase y el elegido primero.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        subject = "http://e.org#AceiteVegetal"
        key = f"DisjointClasses(<{subject}> <http://e.org#Fruta> <http://e.org#Especia>)"
        page = {
            "revision": 3,
            "axioms": [{
                "typeId": "DisjointClasses", "category": "class", "editor": "manchester",
                "logic": "AceiteVegetal ⊓ Fruta ⊑ ⊥", "logicIris": "", "manchester": "", "fields": {},
            }],
            "total": 1,
            "offset": 0,
            "limit": owl_utils.AXIOMS_PAGE,
        }

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getAxiomsForJson.return_value = json.dumps(page)
            response = self.client.get(
                f"/api/editor/{self.project.id}/axioms/",
                {"subject": subject, "key": key, "q": "ignorada", "category": "other"},
            )

        self.assertEqual(response.status_code, 200)
        gateway.getAxiomsForJson.assert_called_once_with(subject, key, owl_utils.AXIOMS_PAGE, 0)
        gateway.getAxiomsJson.assert_not_called()
        (axiom,) = response.json()["axioms"]
        # Con la misma ID de UI que en la lista completa, para poder seleccionarlo.
        self.assertTrue(axiom["id"].startswith("DisjointClasses:"))

    def test_the_core_reports_labels_and_hides_deprecated_classes(self):
        """Sin esto el árbol es inusable en una ontología real.

        GO tiene 13.894 términos obsoletos y ninguno tiene superclase, así que
        caían todos como raíz bajo owl:Thing: casi 14.000 filas dibujadas de
        nuevo en cada clic. Protégé tampoco los muestra. Y las clases se veían
        por el final de su IRI ("GO_0003674") en vez de por su nombre.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        core = {
            "revision": 1,
            "iri": "http://example.org/o",
            "classes": ["http://example.org/o#Vigente"],
            "class_labels": {"http://example.org/o#Vigente": "clase vigente"},
            "deprecated_classes": 3,
            "subclass_relations": [],
        }

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getCoreJson.return_value = json.dumps(core)
            payload = self.client.get(
                f"/api/editor/{self.project.id}/structure/core/"
            ).json()

        self.assertEqual(payload["deprecated_classes"], 3)
        self.assertEqual(
            payload["class_labels"]["http://example.org/o#Vigente"], "clase vigente"
        )

    def test_the_graph_starts_where_it_is_asked_to(self):
        """El grafo nunca viene entero, así que hay que poder elegir el arranque.

        Un layout de fuerzas no sostiene decenas de miles de nodos: el gateway
        devuelve un vecindario acotado desde las clases raíz, o desde el nodo
        que se le pida.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            without_root = self.client.get(f"/api/editor/{self.project.id}/graph/")
            self.client.get(
                f"/api/editor/{self.project.id}/graph/", {"root": "http://e.org#A"}
            )

        first, second = gateway.getGraphJson.call_args_list
        self.assertEqual(first.args[0], "")
        self.assertEqual(second.args[0], "http://e.org#A")
        self.assertEqual(first.args[1], owl_utils.GRAPH_LIMIT)
        self.assertIn("nodes", without_root.json())

    def test_expanding_continues_where_it_left_off(self):
        """Un nodo con cientos de vecinos se recorre por tramos.

        Sin el desplazamiento, cada expansión traía los mismos primeros y el
        resto quedaba inalcanzable: en GO hay clases con más de 200 vecinos y el
        tope por nodo es 40.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self.client.get(
                f"/api/editor/{self.project.id}/graph/neighbors/",
                {"node": "http://e.org#A", "offset": "40"},
            )

        _, limit_used, offset_value, _ = gateway.getGraphNeighborsJson.call_args.args
        self.assertEqual(limit_used, owl_utils.GRAPH_NEIGHBORS_LIMIT)
        self.assertEqual(offset_value, 40)

    def test_the_neighbor_menu_pages_on_its_own_cursor(self):
        """El menú de vecinos cuenta vecinos; expandir cuenta aristas.

        Son dos cursores distintos sobre la misma lista: dos clases pueden estar
        unidas por más de una relación, así que mezclarlos saltea vecinos.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.get(
                f"/api/editor/{self.project.id}/graph/neighbors/list/",
                {"node": "http://e.org#A", "offset": "40"},
            )

        node_iri, limit_used, offset_value, _ = gateway.getGraphNeighborListJson.call_args.args
        self.assertEqual(node_iri, "http://e.org#A")
        self.assertEqual(limit_used, owl_utils.GRAPH_NEIGHBOR_PAGE)
        self.assertEqual(offset_value, 40)
        self.assertEqual(response.status_code, 200)

    def test_the_closure_asks_the_gateway_for_the_drawn_nodes(self):
        """El lienzo se arma de a vecindarios y las aristas entre ellos faltan.

        Sin esto un nodo queda suelto en el dibujo aunque en la ontología cuelgue
        de algo que ya está en pantalla.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/graph/closure/",
                data=json.dumps({"nodes": ["http://e.org#A", "http://e.org#B", 7]}),
                content_type="application/json",
            )

        iri_list, _ = gateway.getGraphClosureJson.call_args.args
        # El 7 no llega al gateway: py4j no sabe qué hacer con él.
        self.assertEqual(iri_list, ["http://e.org#A", "http://e.org#B"])
        self.assertEqual(response.status_code, 200)

    def test_the_axioms_of_a_node_come_from_the_gateway(self):
        """El dibujo es una proyección; el axioma es de donde sale cada arista."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.get(
                f"/api/editor/{self.project.id}/graph/axioms/",
                {"node": "http://e.org#A"},
            )

        node_iri, limit_used, _ = gateway.getEntityAxiomsJson.call_args.args
        self.assertEqual(node_iri, "http://e.org#A")
        self.assertEqual(limit_used, owl_utils.GRAPH_AXIOM_PAGE)
        self.assertEqual(response.status_code, 200)

    def test_the_rendering_options_come_from_the_gateway(self):
        """Solo se ofrece lo que el archivo trae: sus propiedades y sus idiomas.

        pizza.owl es una traducción al portugués con las IRIs en inglés, así que
        hay que poder elegir con qué texto se nombra cada nodo.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.get(
                f"/api/editor/{self.project.id}/rendering/options/"
            )

        gateway.getRenderingOptionsJson.assert_called_once_with()
        self.assertEqual(response.status_code, 200)
        self.assertIn("properties", response.json())

    def test_the_graph_is_named_with_the_users_preference(self):
        """El lienzo, el árbol y el buscador nombran como el editor de al lado."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        PreferenceProjectDisplay.objects.create(
            user=self.editor, project=self.project, render_mode="prefixed",
        )

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self.client.get(f"/api/editor/{self.project.id}/graph/")
            self.client.get(f"/api/editor/{self.project.id}/graph/classes/")
            self.client.get(f"/api/editor/{self.project.id}/graph/search/", {"q": "pizza"})

        for method in ("getGraphJson", "getClassTreeJson", "searchEntitiesJson"):
            with self.subTest(method=method):
                rendering = getattr(gateway, method).call_args.args[-1]
                self.assertEqual(json.loads(rendering)["mode"], "prefixed")

    def test_relabeling_asks_for_the_same_nodes(self):
        """Cambiar "Mostrar como" renombra lo dibujado sin rearmar el lienzo."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/graph/nodes/",
                data=json.dumps({"nodes": ["http://e.org#A", 7, "http://e.org#B"]}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        iri_list, rendering = gateway.getGraphForNodesJson.call_args.args
        self.assertEqual(iri_list, ["http://e.org#A", "http://e.org#B"])
        self.assertEqual(json.loads(rendering)["mode"], "short")

    def test_the_axioms_need_to_say_which_node(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        response = self.client.get(f"/api/editor/{self.project.id}/graph/axioms/")

        self.assertEqual(response.status_code, 400)

    def test_the_closure_needs_a_list_of_nodes(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        response = self.client.post(
            f"/api/editor/{self.project.id}/graph/closure/",
            data=json.dumps({}),
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)

    def test_the_neighbor_menu_needs_to_say_which_node(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        response = self.client.get(
            f"/api/editor/{self.project.id}/graph/neighbors/list/"
        )

        self.assertEqual(response.status_code, 400)

    def test_expanding_a_node_needs_to_say_which_one(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        response = self.client.get(f"/api/editor/{self.project.id}/graph/neighbors/")

        self.assertEqual(response.status_code, 400)

    def test_the_overview_counts_without_measuring_quality(self):
        """La ficha cuenta sobre las firmas, no midiendo la calidad.

        Es la pestaña que abre por defecto: si pidiera las métricas de calidad
        recorrería cada clase leyendo etiquetas, dominios y rangos en cada
        apertura, y sobre go-basic eso son 38.000 clases.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        overview = {
            'has_ontology': True,
            'iri': 'http://example.org/pizza',
            'version_iri': 'http://example.org/pizza/1.5',
            'imports': ['http://example.org/base'],
            'prefixes': {':': 'http://example.org/pizza#'},
            'entity_counts': {'classes': 3, 'individuals': 1},
            'axiom_counts': {'axioms': 9, 'subclass_of': 2},
        }

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getOntologyOverviewJson.return_value = json.dumps(overview)
            response = self.client.get(
                f"/api/editor/{self.project.id}/ontology-overview/"
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), overview)
        gateway.getQualityBaseMetrics.assert_not_called()

    def test_editing_an_ontology_annotation_travels_as_one_call(self):
        """Modificar una anotación del documento es una operación, no dos.

        Borrar y volver a escribir le perdería las anotaciones que la anotación
        lleva encima —los `hasDbXref` de una definición de OBO— y dejaría dos
        entradas en el diario donde hubo un solo cambio.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        title = 'http://purl.org/dc/terms/title'

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.editOntologyAnnotation.return_value = "OK"
            response = self.client.post(
                f"/api/editor/{self.project.id}/ontology-annotation/edit/",
                data=json.dumps({
                    'before': {'property': title, 'value': 'Pizzas', 'lang': 'es'},
                    'after': {'property': title, 'value': 'Ontología de pizzas',
                              'lang': 'es'},
                }),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        gateway.editOntologyAnnotation.assert_called_once_with(
            title, 'Pizzas', 'es', '',
            title, 'Ontología de pizzas', 'es', '',
        )
        gateway.removeOntologyAnnotation.assert_not_called()

    def test_editing_an_ontology_annotation_needs_both_properties(self):
        """Sin las dos propiedades no se sabe qué se cambia por qué."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/ontology-annotation/edit/",
                data=json.dumps({'before': {'value': 'Pizzas'}, 'after': {}}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 400)

    def test_changing_the_ontology_iri_can_be_saved_and_audited(self):
        """Cambiar la IRI de la ontología es un cambio guardable y auditable.

        No mueve ningún axioma, así que el diario del gateway no lo ve. Sin la
        comparación de cabecera, guardar se rechazaba con "no hay cambios" y el
        cambio se escribía en el archivo sin figurar en la auditoría.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.setOntologyId.return_value = "OK"
            response = self.client.post(
                f"/api/editor/{self.project.id}/ontology-id/",
                data=json.dumps({
                    'iri': 'http://example.org/pizzas',
                    'version_iri': 'http://example.org/pizzas/1.0',
                }),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        gateway.setOntologyId.assert_called_once_with(
            'http://example.org/pizzas', 'http://example.org/pizzas/1.0')

    def test_a_header_only_change_is_enough_to_commit(self):
        """Un diff que solo mueve la cabecera alcanza para guardar."""
        diff = {
            'added_total': 0, 'removed_total': 0,
            'added': [], 'removed': [], 'renames': [], 'truncated': False,
            'header': [{
                'kind': 'ontology_iri',
                'before': 'http://example.org/test',
                'after': 'http://example.org/pizzas',
            }],
        }

        changes = change_descriptors.changes_from_diff(diff)

        self.assertEqual(len(changes), 1)
        row = changes[0]
        self.assertEqual(row['change_type'], 'MODIFIED')
        # No es una entidad de la ontología sino el documento: sin tipo propio,
        # la columna "Entidad" quedaba vacía.
        self.assertEqual(row['entity_type'], 'OntologyHeader')
        self.assertEqual(row['entity_name'], 'IRI de la ontología')
        self.assertEqual(row['value']['after'], 'http://example.org/pizzas')
        # No describe un axioma, así que no hay con qué cancelarlo en un revert.
        self.assertEqual(row['canonical_axiom'], '')

    def test_adding_an_import_reports_what_it_brings_and_is_missing(self):
        """Lo que el import trae a su vez y no se pudo cargar vuelve en la response, y solo eso."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.addImport.return_value = "OK"
            gateway.getMissingImports.side_effect = [
                ['http://example.org/de-antes'],
                ['http://example.org/de-antes', 'http://example.org/nada'],
            ]
            response = self.client.post(
                f"/api/editor/{self.project.id}/imports/",
                data=json.dumps({'action': 'add', 'iri': 'http://example.org/base'}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['missing_imports'], ['http://example.org/nada'])

    def test_an_import_goes_to_the_gateway_and_is_audited_as_header(self):
        """Agregar un import llega al gateway y se audita como alta de cabecera."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.addImport.return_value = "OK"
            response = self.client.post(
                f"/api/editor/{self.project.id}/imports/",
                data=json.dumps({'action': 'add', 'iri': 'http://example.org/base'}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        gateway.addImport.assert_called_once_with('http://example.org/base')

        changes = change_descriptors.changes_from_diff({
            'added_total': 0, 'removed_total': 0,
            'added': [], 'removed': [], 'renames': [], 'truncated': False,
            'header': [{'kind': 'import', 'before': '', 'after': 'http://example.org/base'}],
        })
        self.assertEqual(changes[0]['change_type'], 'ADDED')
        self.assertEqual(changes[0]['entity_name'], 'Import')

    def test_a_prefix_edit_reaches_the_gateway_with_its_old_name(self):
        """Cambiar un prefijo manda el nombre viejo; agregar manda None.

        El nombre vacío es el prefijo por defecto, así que "no viene" tiene
        que llegar distinto de "el por defecto".
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.editPrefix.return_value = "OK"
            edited = self.client.post(
                f"/api/editor/{self.project.id}/prefixes/",
                data=json.dumps({'action': 'edit', 'old_name': '', 'name': 'pizza',
                                 'iri': 'http://example.org/pizza#'}),
                content_type="application/json",
            )
            added = self.client.post(
                f"/api/editor/{self.project.id}/prefixes/",
                data=json.dumps({'action': 'add', 'name': 'foaf',
                                 'iri': 'http://xmlns.com/foaf/0.1/'}),
                content_type="application/json",
            )

        self.assertEqual(edited.status_code, 200)
        self.assertEqual(added.status_code, 200)
        gateway.editPrefix.assert_any_call('', 'pizza', 'http://example.org/pizza#', False)
        gateway.editPrefix.assert_any_call(None, 'foaf', 'http://xmlns.com/foaf/0.1/', False)

    def _post_with_gateway(self, path, body, **returns):
        """Manda un POST con el gateway simulado y devuelve (respuesta, gateway)."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            for method, value in returns.items():
                getattr(gateway, method).return_value = value
            response = self.client.post(
                f"/api/editor/{self.project.id}/{path}",
                data=json.dumps(body), content_type="application/json")
        return response, gateway

    def test_replacing_an_axiom_is_one_edit_that_keeps_its_annotations(self):
        """Sale el de antes, entra el nuevo y el gateway le pasa las anotaciones al cerrar."""
        old = {"type": "SubClassOf", "editor": "structured",
               "fields": {"child": "http://e/Fruta", "parent": "http://e/Comida"}}
        new = {"type": "SubClassOf", "editor": "manchester",
               "manchester": "<http://e/Fruta> SubClassOf <http://e/Plato>"}

        response, gateway = self._post_with_gateway(
            "axioms/replace/", {"old": old, "new": new},
            beginAxiomEdit="OK", removeSubClassOf="OK", addManchesterAxiom="OK",
            finishAxiomEdit=json.dumps({"carried": 1, "annotated": 1}),
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True, "carried": 1, "annotated": 1})
        edit_calls = [
            name for name, _, _ in gateway.method_calls
            if name in {"beginAxiomEdit", "removeSubClassOf", "addManchesterAxiom",
                        "finishAxiomEdit", "abortAxiomEdit"}
        ]
        self.assertEqual(
            edit_calls,
            ["beginAxiomEdit", "removeSubClassOf", "addManchesterAxiom", "finishAxiomEdit"],
        )
        gateway.removeSubClassOf.assert_called_once_with("http://e/Fruta", "http://e/Comida")

    def test_a_replacement_that_does_not_parse_leaves_the_old_axiom(self):
        """El de antes vuelve desde el gateway, tal cual: el frontend ya no lo rearma."""
        old = {"type": "SubClassOf", "editor": "structured",
               "fields": {"child": "http://e/Fruta", "parent": "http://e/Comida"}}
        new = {"type": "SubClassOf", "editor": "manchester", "manchester": "Fruta SubClassOf ?"}

        response, gateway = self._post_with_gateway(
            "axioms/replace/", {"old": old, "new": new},
            beginAxiomEdit="OK", removeSubClassOf="OK",
            addManchesterAxiom="ERROR:no se entiende el texto",
        )

        self.assertEqual(response.status_code, 422)
        gateway.abortAxiomEdit.assert_called_once_with()
        gateway.finishAxiomEdit.assert_not_called()

    def test_names_are_resolved_with_the_users_rendering(self):
        """Los nombres de la auditoría salen con la preferencia guardada del usuario."""
        PreferenceProjectDisplay.objects.update_or_create(
            user=self.editor, project=self.project, defaults=_BY_LABEL_IN_PT)

        response, gateway = self._post_with_gateway(
            "names/", {'iris': ['http://e/Queso', 'http://e/Tomate']},
            getEntityNamesJson=json.dumps({
                'names': {'http://e/Queso': 'Queijo'}, 'prefixes': {':': 'http://e/'}}))

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['names'], {'http://e/Queso': 'Queijo'})
        iris, rendering = gateway.getEntityNamesJson.call_args.args
        self.assertEqual(json.loads(iris), ['http://e/Queso', 'http://e/Tomate'])
        self.assertEqual(json.loads(rendering)["annotations"][0]["languages"], ["pt"])

    def test_names_need_a_list(self):
        """Sin una lista de IRIs no se le pregunta nada al gateway."""
        response, gateway = self._post_with_gateway("names/", {'iris': 'http://e/Queso'})

        self.assertEqual(response.status_code, 400)
        gateway.getEntityNamesJson.assert_not_called()

    def test_an_annotation_swapped_one_for_one_is_one_modified_row(self):
        """Sale una etiqueta en portugués y entra otra: una fila "Modificado"."""

        def label(text, language, canonical):
            return {
                'typeId': 'AnnotationAssertion', 'editor': 'manchester',
                'manchester': text, 'canonical': canonical, 'fields': {},
                'subject': 'http://e/Queso', 'subjectKind': 'AnnotationAssertion',
                'sro': {
                    'subject': {'kind': 'entity', 'iri': 'http://e/Queso', 'entityKind': 'class'},
                    'relation': {'kind': 'entity', 'entityKind': 'annotation',
                                 'iri': 'http://www.w3.org/2000/01/rdf-schema#label'},
                    'objects': [{'kind': 'literal', 'value': text, 'lang': language,
                                 'datatype': ''}],
                    'negated': False,
                },
            }

        changes = change_descriptors.changes_from_diff({
            'added_total': 2, 'removed_total': 1, 'truncated': False,
            'renames': [], 'header': [],
            'added': [label('Picante', 'pt', 'A1'), label('Spicy', 'en', 'A2')],
            'removed': [label('Tempero', 'pt', 'R1')],
        })

        groups = [change for change in changes if change.get('is_group')]
        self.assertEqual(len(groups), 1)
        group = groups[0]
        self.assertEqual(group['change_type'], 'MODIFIED')
        self.assertEqual(group['value']['before']['value'], 'Tempero')
        self.assertEqual(group['value']['after']['value'], 'Picante')
        inside = [change['canonical_axiom'] for change in changes if change.get('parent') is group]
        self.assertEqual(sorted(inside), ['A1', 'R1'])
        # La de otro idioma no se toca: es otra anotación, no la misma editada.
        loose = next(change for change in changes if change['canonical_axiom'] == 'A2')
        self.assertNotIn('parent', loose)
        self.assertEqual(loose['value']['sro']['objects'][0]['lang'], 'en')

    def test_a_typed_value_reaches_the_gateway_with_its_type(self):
        """El tipo y el idioma del valor llegan al gateway; sin ellos, vacíos."""
        response, gateway = self._post_with_gateway(
            "assertion/data_property/add/",
            {'individual': 'http://e/ana', 'property': 'http://e/edad', 'value': '30',
             'datatype': 'http://www.w3.org/2001/XMLSchema#integer'},
            addDataPropertyAssertion="OK")

        self.assertEqual(response.status_code, 200, response.content)
        gateway.addDataPropertyAssertion.assert_called_once_with(
            'http://e/ana', 'http://e/edad', '30', 'http://www.w3.org/2001/XMLSchema#integer', '')

    def test_a_negative_value_goes_by_the_generic_route_with_its_type(self):
        """Por la ruta genérica los opcionales van siempre, vacíos si faltan."""
        response, gateway = self._post_with_gateway(
            "axioms/add/",
            {'type': 'NegativeDataPropertyAssertion', 'editor': 'structured',
             'fields': {'individual': 'http://e/ana', 'prop': 'http://e/apodo',
                        'value': 'Anita', 'lang': 'es'}},
            addNegativeDataPropertyAssertion="OK")

        self.assertEqual(response.status_code, 200, response.content)
        gateway.addNegativeDataPropertyAssertion.assert_called_once_with(
            'http://e/ana', 'http://e/apodo', 'Anita', '', 'es')

    def test_annotation_property_axioms_go_by_the_generic_route(self):
        """La jerarquía de las de anotación usa la ruta de cualquier axioma."""
        response, gateway = self._post_with_gateway(
            "axioms/add/",
            {'type': 'SubAnnotationPropertyOf', 'editor': 'structured',
             'fields': {'child': 'http://e/sinonimoExacto', 'parent': 'http://e/sinonimo'}},
            addSubAnnotationPropertyOf="OK")

        self.assertEqual(response.status_code, 200, response.content)
        gateway.addSubAnnotationPropertyOf.assert_called_once_with(
            'http://e/sinonimoExacto', 'http://e/sinonimo')

    def test_an_annotation_property_can_be_removed(self):
        """Borrar una de anotación llega al gateway."""
        response, gateway = self._post_with_gateway(
            "annotation-property/remove/", {'iri': 'http://e/sinonimo'},
            removeAnnotationProperty="OK")

        self.assertEqual(response.status_code, 200, response.content)
        gateway.removeAnnotationProperty.assert_called_once_with('http://e/sinonimo')

    def test_a_property_chain_can_be_removed(self):
        """Quitar una cadena manda la lista en orden."""
        response, gateway = self._post_with_gateway(
            "property/chain/remove/",
            {'chain': ['http://e/tieneMadre', 'http://e/tieneHermano'],
             'super': 'http://e/tieneTia'},
            removeSubPropertyChain="OK")

        self.assertEqual(response.status_code, 200, response.content)
        gateway.removeSubPropertyChain.assert_called_once_with(
            ['http://e/tieneMadre', 'http://e/tieneHermano'], 'http://e/tieneTia')

    def test_a_refactor_is_previewed_without_changes_and_applied_on_post(self):
        """La vista previa no aplica; el POST sí, con las propiedades elegidas."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.refactorClassJson.return_value = json.dumps({'add': ['x'], 'remove': []})
            preview = self.client.get(
                f"/api/editor/{self.project.id}/class/refactor/",
                {'action': 'closure', 'iri': 'http://e/Margherita', 'properties': 'http://e/p'})
            applied = self.client.post(
                f"/api/editor/{self.project.id}/class/refactor/apply/",
                data=json.dumps({'action': 'covering', 'iri': 'http://e/Cobertura'}),
                content_type="application/json")

        self.assertEqual(preview.status_code, 200, preview.content)
        self.assertEqual(applied.status_code, 200, applied.content)
        first, second = gateway.refactorClassJson.call_args_list
        self.assertEqual(first.args, (
            'closure', 'http://e/Margherita', json.dumps({'properties': ['http://e/p']}), False))
        self.assertEqual(second.args, ('covering', 'http://e/Cobertura', '{}', True))

    def test_an_unknown_refactor_is_rejected(self):
        """Una acción fuera del catálogo no llega al gateway."""
        response, gateway = self._post_with_gateway(
            "class/refactor/apply/", {'action': 'borrar_todo', 'iri': 'http://e/A'})
        self.assertEqual(response.status_code, 400)
        gateway.refactorClassJson.assert_not_called()

    def test_a_namespace_change_reaches_the_gateway(self):
        """Mudar un espacio de nombres manda el viejo y el nuevo."""
        response, gateway = self._post_with_gateway(
            "namespaces/change/", {'old': 'http://e/a#', 'new': 'http://e/b#'},
            changeNamespace=json.dumps({'renamed': 3}))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['renamed'], 3)
        gateway.changeNamespace.assert_called_once_with('http://e/a#', 'http://e/b#')

    def test_a_datatype_definition_reaches_the_gateway(self):
        """Definir un tipo manda la expresión; sin expresión, no se llama."""
        response, gateway = self._post_with_gateway(
            "datatype/",
            {'action': 'define', 'iri': 'http://e/edadAdulta', 'expression': 'xsd:integer[>= 18]'},
            addDatatypeDefinition="OK")
        self.assertEqual(response.status_code, 200, response.content)
        gateway.addDatatypeDefinition.assert_called_once_with(
            'http://e/edadAdulta', 'xsd:integer[>= 18]')

        without_expression, gateway = self._post_with_gateway(
            "datatype/", {'action': 'define', 'iri': 'http://e/edadAdulta'})
        self.assertEqual(without_expression.status_code, 400)
        gateway.addDatatypeDefinition.assert_not_called()

    def test_an_import_request_without_iri_is_rejected(self):
        """Sin IRI no se llama al gateway."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        # La ontología se da por cargada para llegar a la validación de la
        # vista; sin esto el 400 lo daba la carga previa, que leía el gateway
        # caído de la suite como "no hay ontología".
        with patch("editor.utils.ensure_ontology_loaded", return_value=True), \
                patch("editor.utils.add_import") as add_import:
            response = self.client.post(
                f"/api/editor/{self.project.id}/imports/",
                data=json.dumps({'action': 'add'}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 400)
        self.assertIn("iri", response.json()["error"])
        add_import.assert_not_called()

    def test_a_rename_is_audited_with_the_type_the_gateway_reports(self):
        """Un renombre dice qué se renombró.

        Antes se guardaba sin tipo, con la idea de que después de renombrar ya
        no se podía preguntar. Pero la auditoría se arma antes de guardar, con
        la entidad todavía en memoria bajo su IRI nueva, y renombrar no le
        cambia el tipo.
        """
        diff = {
            'added_total': 0, 'removed_total': 0,
            'added': [], 'removed': [], 'truncated': False, 'header': [],
            'renames': [{
                'old_iri': 'http://example.org/Pizza',
                'new_iri': 'http://example.org/Pizza2',
                'kind': 'OntologyClass',
            }],
        }

        row = change_descriptors.changes_from_diff(diff)[0]

        self.assertEqual(row['change_type'], 'RENAMED')
        self.assertEqual(row['entity_type'], 'OntologyClass')

    def test_a_rename_of_unknown_type_is_a_generic_entity(self):
        """Sin tipo —una propiedad de anotación no tiene uno propio— no queda vacío."""
        diff = {
            'added_total': 0, 'removed_total': 0,
            'added': [], 'removed': [], 'truncated': False, 'header': [],
            'renames': [{
                'old_iri': 'http://example.org/nota',
                'new_iri': 'http://example.org/nota2',
                'kind': '',
            }],
        }

        row = change_descriptors.changes_from_diff(diff)[0]

        self.assertEqual(row['entity_type'], 'Entity')

    def test_an_ontology_annotation_is_audited_as_added_or_deleted(self):
        """Anotar el documento entra a la auditoría como alta o baja.

        Editar una llega como las dos, igual que editar un axioma: juntarlas en
        una fila sola requiere que no haya ambigüedad, y con los axiomas ya se
        vio que la misma edición daba a veces una fila y a veces cuatro.
        """
        title = 'http://purl.org/dc/terms/title'
        diff = {
            'added_total': 0, 'removed_total': 0,
            'added': [], 'removed': [], 'renames': [], 'truncated': False,
            'header': [
                {'kind': 'annotation', 'before': '', 'after': f'{title} "Pizzas"@es'},
                {'kind': 'annotation', 'before': f'{title} "Pizza"@es', 'after': ''},
            ],
        }

        changes = change_descriptors.changes_from_diff(diff)

        self.assertEqual([row['change_type'] for row in changes],
                         ['ADDED', 'DELETED'])

    def _fake_converter(self, gateway, captured):
        """Un `convertOntology` que anota qué recibió y escribe una salida.

        Escribe de verdad en el destino porque la vista lo manda de a tramos:
        sin archivo no hay descarga que probar.
        """
        def convert(source, target_format, target):
            with open(source, 'rb') as infile:
                captured['origen'] = infile.read()
            captured['formato'] = target_format
            captured['carpeta'] = os.path.dirname(target)
            with open(target, 'w', encoding='utf-8') as outfile:
                outfile.write('@prefix : <http://example.org/> .\n')
            return 'OK'

        gateway.convertOntology.side_effect = convert

    def test_exporting_downloads_the_saved_version_in_the_requested_syntax(self):
        """Exportar da la última versión guardada, en la sintaxis pedida."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        saved = b'<rdf:RDF>version guardada</rdf:RDF>'
        self._upload("pizza.owl", content=saved)

        captured = {}
        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._fake_converter(gateway, captured)
            response = self.client.get(
                f"/api/editor/{self.project.id}/export/", {"format": "turtle"})
            body = b"".join(response.streaming_content)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "text/turtle")
        # El nombre es el del archivo con la extensión de la sintaxis.
        self.assertEqual(
            response["Content-Disposition"], 'attachment; filename="pizza.ttl"')
        self.assertIn(b"@prefix", body)
        self.assertEqual(captured["formato"], "turtle")
        # Lo que se convirtió es lo que está en el repositorio, byte por byte.
        self.assertEqual(captured["origen"], saved)

    def test_exporting_cleans_up_after_itself(self):
        """La carpeta temporal se borra cuando termina la descarga.

        Después y no antes: en Windows un archivo abierto no se puede borrar,
        y leerlo entero para borrarlo enseguida es justo lo que no se quiere
        con una ontología de cien megas.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        captured = {}
        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._fake_converter(gateway, captured)
            response = self.client.get(
                f"/api/editor/{self.project.id}/export/", {"format": "owlxml"})
            self.assertTrue(os.path.isdir(captured["carpeta"]))
            # Agotar la descarga alcanza: el generador borra en su `finally`.
            # Cerrar la respuesta a mano dispara `request_finished`, que en un
            # TestCase cierra la conexión a la base para los tests que siguen.
            b"".join(response.streaming_content)

        self.assertFalse(os.path.exists(captured["carpeta"]))

    def test_exporting_an_unknown_syntax_is_rejected(self):
        """Una clave que no es de las ofrecidas no llega al gateway."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.get(
                f"/api/editor/{self.project.id}/export/", {"format": "docx"})

        self.assertEqual(response.status_code, 400)
        gateway.convertOntology.assert_not_called()

    def test_entity_usage_asks_the_gateway_with_a_cap(self):
        """Los usos se piden con tope: el total viene entero igual.

        En go-basic un término general se usa en miles de axiomas, y
        describirlos todos sería armar una lista que nadie recorre.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        usages = {'total': 1, 'truncated': False, 'groups': [{
            'subject': 'http://e.org#Carnosa', 'kind': 'OntologyClass',
            'axioms': [{'typeId': 'SubClassOf', 'manchesterIris': '<a> SubClassOf <b>'}],
        }]}

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getEntityUsageJson.return_value = json.dumps(usages)
            response = self.client.get(
                f"/api/editor/{self.project.id}/entity/usage/",
                {"iri": "http://e.org#Pizza"},
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), usages)
        gateway.getEntityUsageJson.assert_called_once_with(
            "http://e.org#Pizza", owl_utils.ENTITY_USAGE_LIMIT)

    def test_entity_usage_needs_an_iri(self):
        """Sin entidad no hay de qué buscar usos."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.get(f"/api/editor/{self.project.id}/entity/usage/")

        self.assertEqual(response.status_code, 400)
        gateway.getEntityUsageJson.assert_not_called()

    def test_axiom_annotations_travel_as_a_whole_list(self):
        """Anotar un axioma manda la lista entera, que reemplaza a la que tenía."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        annotations = [{
            'property': 'http://www.w3.org/2000/01/rdf-schema#comment',
            'value': 'Sin masa no es pizza', 'lang': 'es', 'datatype': '',
        }]

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.setAxiomAnnotations.return_value = "OK"
            response = self.client.post(
                f"/api/editor/{self.project.id}/axiom/annotations/set/",
                data=json.dumps({
                    'subject': 'http://e.org#Pizza',
                    'key': 'SubClassOf(<http://e.org#Pizza> <http://e.org#Comida>)',
                    'annotations': annotations,
                }),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200, response.content)
        subject, key, sent_annotations = gateway.setAxiomAnnotations.call_args.args
        self.assertEqual(subject, 'http://e.org#Pizza')
        self.assertEqual(json.loads(sent_annotations), annotations)

    def test_axiom_annotations_need_a_list(self):
        """Sin lista no se sabe con qué reemplazar: vacía sí vale, y quita todas."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/axiom/annotations/set/",
                data=json.dumps({'subject': 'http://e.org#Pizza', 'key': 'x'}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 400)
        gateway.setAxiomAnnotations.assert_not_called()

    def test_the_audit_keeps_the_annotations_of_an_axiom(self):
        """Anotar un axioma no queda como dos filas iguales en la auditoría.

        El Manchester no trae anotaciones: sin guardarlas aparte, salía y
        entraba el mismo texto y no se veía qué había cambiado.
        """
        row = {
            'typeId': 'SubClassOf', 'editor': 'manchester',
            'manchester': 'Pizza SubClassOf Comida',
            'manchesterIris': '<http://e.org#Pizza> SubClassOf <http://e.org#Comida>',
            'canonical': 'SubClassOf(Annotation(rdfs:comment "x") <a> <b>)',
            'subject': '', 'subjectKind': '', 'fields': {},
            'annotations': [{
                'property': 'http://www.w3.org/2000/01/rdf-schema#comment', 'value': 'x',
            }],
        }

        change = change_descriptors.changes_from_diff({
            'added_total': 1, 'removed_total': 0, 'added': [row], 'removed': [],
            'renames': [], 'header': [], 'truncated': False,
        })[0]

        self.assertEqual(change['value']['annotations'][0]['value'], 'x')

    _GO_POLICY = {
        'mode': 'id', 'iri_start': 'specified', 'iri_base': 'http://purl.obolibrary.org/obo',
        'separator': '/', 'id_kind': 'numeric', 'id_prefix': 'GO_', 'id_suffix': '',
        'id_digits': 7, 'range_start': '5000000', 'range_end': '5999999',
        'label_property': '', 'label_lang': '',
    }

    def test_a_project_without_policy_names_by_name(self):
        """Sin política se crea por nombre, que es como funcionaba."""
        self.client.force_login(self.editor)
        response = self.client.get(f"/api/editor/{self.project.id}/naming/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['mode'], 'name')

    def test_an_id_policy_is_checked_by_the_gateway_before_saving(self):
        """Se valida con las mismas reglas con las que después se crea.

        Guardar una política que no sirve se descubriría recién al crear la
        primera entidad.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.peekNextEntityIri.return_value = json.dumps(
                {'iri': 'http://purl.obolibrary.org/obo/GO_5000000'})
            response = self.client.post(
                f"/api/editor/{self.project.id}/naming/save/",
                data=json.dumps(self._GO_POLICY), content_type="application/json")

        self.assertEqual(response.status_code, 200, response.content)
        # Los extremos del rango viajan como texto: pueden pasar del entero de
        # 32 bits.
        gateway.peekNextEntityIri.assert_called_once()
        self.assertEqual(
            json.loads(gateway.peekNextEntityIri.call_args.args[0]), self._GO_POLICY)
        stored = self.client.get(f"/api/editor/{self.project.id}/naming/").json()
        self.assertEqual(stored, self._GO_POLICY)

    def test_a_policy_the_gateway_rejects_is_not_saved(self):
        """Una política que no sirve no se guarda."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.peekNextEntityIri.return_value = (
                "ERROR:La base tiene que ser una IRI absoluta terminada en / o #")
            response = self.client.post(
                f"/api/editor/{self.project.id}/naming/save/",
                data=json.dumps({**self._GO_POLICY, 'iri_base': 'no-es-iri'}),
                content_type="application/json")

        self.assertEqual(response.status_code, 422)
        self.assertEqual(
            self.client.get(f"/api/editor/{self.project.id}/naming/").json()['mode'], 'name')

    def test_creating_by_id_uses_the_project_policy(self):
        """El alta toma la política guardada y devuelve la IRI para seguir."""
        from editor.models import EntityNamingPolicy

        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        EntityNamingPolicy.objects.create(
            project=self.project, mode='id', iri_start='specified',
            iri_base='http://purl.obolibrary.org/obo', separator='/',
            id_prefix='GO_', id_digits=7, range_start=5000000, range_end=5999999)

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._go_series(gateway)
            gateway.createEntityWithId.return_value = self._created_go(5000000)
            response = self.client.post(
                f"/api/editor/{self.project.id}/entity/create-with-id/",
                data=json.dumps({'kind': 'class', 'label': 'transporte de iones'}),
                content_type="application/json")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json(), {'iri': 'http://purl.obolibrary.org/obo/GO_5000000'})
        kind, policy, label = gateway.createEntityWithId.call_args.args
        self.assertEqual((kind, label), ('class', 'transporte de iones'))
        self.assertEqual(json.loads(policy), {**self._GO_POLICY, 'issued_ids': {}})

    _GO_SERIES = 'http://purl.obolibrary.org/obo/GO_||5000000-5999999'

    def _go_series(self, gateway):
        """El gateway falso responde la serie de la política de GO."""
        gateway.entityCounterKeyJson.return_value = json.dumps({
            'counter_key': self._GO_SERIES,
            'begin': 'http://purl.obolibrary.org/obo/GO_', 'suffix': '',
        })

    def _created_go(self, number):
        """Lo que responde el gateway al crear `GO_<number>`."""
        return json.dumps({
            'iri': f'http://purl.obolibrary.org/obo/GO_{number:07d}',
            'counter_key': self._GO_SERIES, 'number': number,
        })

    def _go_policy(self):
        from editor.models import EntityNamingPolicy

        return EntityNamingPolicy.objects.create(
            project=self.project, mode='id', iri_start='specified',
            iri_base='http://purl.obolibrary.org/obo', separator='/',
            id_prefix='GO_', id_digits=7, range_start=5000000, range_end=5999999)

    def _create_by_id(self, gateway, number):
        gateway.createEntityWithId.return_value = self._created_go(number)
        response = self.client.post(
            f"/api/editor/{self.project.id}/entity/create-with-id/",
            data=json.dumps({'kind': 'class', 'label': 'algo'}),
            content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        return json.loads(gateway.createEntityWithId.call_args.args[1])

    def test_an_issued_number_is_saved_and_sent_back(self):
        """Lo entregado se guarda, para que no vuelva aunque se borre la entidad.

        El gateway calculaba el siguiente mirando solo lo que hay hoy en la
        ontología: borrar GO_5000001 y crear otra volvía a dar GO_5000001.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        policy = self._go_policy()

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._go_series(gateway)
            self._create_by_id(gateway, 5000000)
            sent = self._create_by_id(gateway, 5000001)

        self.assertEqual(sent['issued_ids'], {self._GO_SERIES: [5000000, 5000000]})
        policy.refresh_from_db()
        self.assertEqual(policy.issued_ids, {self._GO_SERIES: [5000000, 5000001]})

    def test_the_counter_starts_from_what_the_audit_saw(self):
        """Lo entregado antes de que existiera el contador sale de la auditoría.

        Cuenta solo lo de la serie y dentro del rango: GO_7770088 es del rango
        de otro editor, y `GO_5000003_v` es de otra serie.
        """
        from audit.utils import record_full_commit

        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        policy = self._go_policy()
        record_full_commit(
            versioning_utils.create_commit(
                versioning_utils.get_open_version(self.project), self.editor,
                commit_hash='go1'),
            self.project, 'Guardar', user=self.editor,
            changes=[
                {'change_type': ProjectCommitChange.ChangeType.ADDED,
                 'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
                 'entity_name': f'http://purl.obolibrary.org/obo/{name}'}
                for name in ('GO_5000002', 'GO_5000007', 'GO_7770088', 'GO_5000003_v')
            ],
        )

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._go_series(gateway)
            sent = self._create_by_id(gateway, 5000008)

        self.assertEqual(sent['issued_ids'], {self._GO_SERIES: [5000002, 5000007]})
        policy.refresh_from_db()
        self.assertEqual(policy.issued_ids, {self._GO_SERIES: [5000002, 5000008]})

    def test_the_audit_is_read_once_per_save(self):
        """La vista previa no vuelve a recorrer la auditoría hasta que hay un guardado nuevo."""
        from audit.utils import record_full_commit

        def save(name, commit_hash):
            record_full_commit(
                versioning_utils.create_commit(
                    versioning_utils.get_open_version(self.project), self.editor,
                    commit_hash=commit_hash),
                self.project, 'Guardar', user=self.editor,
                changes=[{'change_type': ProjectCommitChange.ChangeType.ADDED,
                          'entity_type': OntologyEntityType.ONTOLOGY_CLASS,
                          'entity_name': f'http://purl.obolibrary.org/obo/{name}'}],
            )

        begin = 'http://purl.obolibrary.org/obo/GO_'
        save('GO_5000002', 'cache1')
        with self.assertNumQueries(2):
            first = owl_utils.issued_span_in_audit(self.project.id, begin, '', '5000000', '5999999')
        with self.assertNumQueries(1):
            again = owl_utils.issued_span_in_audit(self.project.id, begin, '', '5000000', '5999999')
        self.assertEqual(first, [5000002, 5000002])
        self.assertEqual(again, first)

        save('GO_5000009', 'cache2')
        self.assertEqual(
            owl_utils.issued_span_in_audit(self.project.id, begin, '', '5000000', '5999999'),
            [5000002, 5000009])

    def test_the_preview_counts_the_issued_numbers(self):
        """La vista previa muestra el mismo número que después da el alta."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")
        policy = self._go_policy()
        policy.issued_ids = {self._GO_SERIES: [5000000, 5000004]}
        policy.save()

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self._go_series(gateway)
            gateway.peekNextEntityIri.return_value = json.dumps(
                {'iri': 'http://purl.obolibrary.org/obo/GO_5000005'})
            response = self.client.get(
                f"/api/editor/{self.project.id}/naming/next/", self._GO_POLICY)

        self.assertEqual(response.status_code, 200, response.content)
        sent = json.loads(gateway.peekNextEntityIri.call_args.args[0])
        self.assertEqual(sent['issued_ids'], {self._GO_SERIES: [5000000, 5000004]})

    def test_an_unknown_separator_is_rejected_without_asking_the_gateway(self):
        """Un valor fuera de las opciones no llega al gateway."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/naming/save/",
                data=json.dumps({**self._GO_POLICY, 'separator': '|'}),
                content_type="application/json")

        self.assertEqual(response.status_code, 400)
        gateway.peekNextEntityIri.assert_not_called()

    def test_creating_by_id_needs_an_id_policy(self):
        """Sin política por identificador no hay de dónde sacar el número."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            response = self.client.post(
                f"/api/editor/{self.project.id}/entity/create-with-id/",
                data=json.dumps({'kind': 'class', 'label': 'algo'}),
                content_type="application/json")

        self.assertEqual(response.status_code, 409)
        gateway.createEntityWithId.assert_not_called()

    def test_searching_the_graph_needs_a_term(self):
        """Sin texto no se consulta al gateway: seria recorrer el indice entero."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            empty = self.client.get(f"/api/editor/{self.project.id}/graph/search/")
            self.client.get(
                f"/api/editor/{self.project.id}/graph/search/", {"q": "  pizza  "}
            )

        self.assertEqual(empty.json()["results"], [])
        gateway.searchEntitiesJson.assert_called_once()
        query, limit, _ = gateway.searchEntitiesJson.call_args.args
        self.assertEqual((query, limit), ("pizza", owl_utils.GRAPH_SEARCH_LIMIT))

    def test_the_class_tree_comes_one_level_at_a_time(self):
        """El navegador del grafo abre ramas, no se trae la jerarquia entera.

        El arbol del editor manda las 38.000 clases de golpe; para ubicarse en
        el grafo alcanza con el nivel que se esta mirando.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            roots = self.client.get(f"/api/editor/{self.project.id}/graph/classes/")
            self.client.get(
                f"/api/editor/{self.project.id}/graph/classes/",
                {"parent": "http://e.org#Pizza"},
            )

        first, second = gateway.getClassTreeJson.call_args_list
        self.assertEqual(first.args[0], "")
        self.assertEqual(second.args[0], "http://e.org#Pizza")
        self.assertIn("classes", roots.json())

    def test_the_class_tree_says_what_it_left_out(self):
        """Un nivel puede tener miles de hijas y solo llegan las primeras.

        El total viaja aparte para que el panel avise cuántas quedaron sin
        listar, en vez de dar a entender que la rama termina donde termina la
        lista que llegó.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.getClassTreeJson.return_value = json.dumps(
                {
                    "parent": "http://e.org#Raiz",
                    "classes": [
                        {
                            "id": "http://e.org#Hija",
                            "iri": "http://e.org#Hija",
                            "label": "Hija",
                            "has_children": False,
                        }
                    ],
                    "total": 900,
                    "truncated": True,
                }
            )
            response = self.client.get(
                f"/api/editor/{self.project.id}/graph/classes/",
                {"parent": "http://e.org#Raiz"},
            )

        payload = response.json()
        self.assertEqual(payload["total"], 900)
        self.assertTrue(payload["truncated"])
        self.assertEqual(len(payload["classes"]), 1)

    def test_the_class_tree_keeps_its_shape_without_an_ontology(self):
        """El estado vacío responde con la misma forma que uno real.

        Si le faltaran `total` o `truncated`, la vista tendría que distinguir
        este caso para saber si el nivel vino recortado.
        """
        self.client.force_login(self.editor)

        payload = self.client.get(
            f"/api/editor/{self.project.id}/graph/classes/"
        ).json()

        self.assertEqual(payload["classes"], [])
        self.assertEqual(payload["total"], 0)
        self.assertFalse(payload["truncated"])

    def test_the_graph_is_empty_without_an_ontology(self):
        """Un proyecto sin ontología abre la pantalla, no da error.

        Importa que sea 200 y no 404: el cliente cae en la ontología de muestra
        cuando el endpoint no existe, y acá lo que corresponde es el lienzo
        vacío del proyecto.
        """
        self.client.force_login(self.editor)

        response = self.client.get(f"/api/editor/{self.project.id}/graph/")

        payload = response.json()
        self.assertEqual(response.status_code, 200)
        self.assertFalse(payload["has_ontology"])
        self.assertEqual(payload["nodes"], [])

    def test_the_graph_says_the_gateway_is_down_instead_of_empty(self):
        """Con una ontología registrada y el gateway caído, no se dice que no la hay.

        La suite corre con el gateway cortado (`core.test_runner`), que es justo
        este caso: antes respondía `has_ontology: False` y la pantalla mandaba a
        importar una ontología que ya existía.
        """
        owl_utils.set_current_ontology_filename(self.project.id, "universidad.owl")
        Path(owl_utils.get_project_file_path(self.project.id, "universidad.owl")).write_text(
            "<rdf:RDF/>", encoding="utf-8"
        )
        self.client.force_login(self.editor)

        response = self.client.get(f"/api/editor/{self.project.id}/graph/")

        self.assertEqual(response.status_code, 503)
        # El detalle de py4j queda en el registro del servidor, no en pantalla.
        self.assertEqual(response.json(), {
            "error": UNAVAILABLE_MESSAGE, "code": "gateway_unavailable",
        })

    def test_an_unknown_section_is_not_found(self):
        self.client.force_login(self.editor)

        response = self.client.get(f"/api/editor/{self.project.id}/structure/inventada/")

        self.assertEqual(response.status_code, 404)

    def test_sections_answer_empty_without_an_ontology(self):
        """Un proyecto recién creado no tiene ontología y el editor igual abre."""
        self.client.force_login(self.editor)

        response = self.client.get(f"/api/editor/{self.project.id}/structure/properties/")

        payload = response.json()
        self.assertFalse(payload["has_ontology"])
        self.assertEqual(payload["data_properties"], [])
        self.assertEqual(payload["data_property_ranges"], {})

    def test_the_class_names_follow_the_users_preference(self):
        """Con qué nombre se ven las clases lo decide quien mira, no el pedido.

        El modo sale de la preferencia guardada y no de la query string: si
        viniera en la URL, cualquiera podría pedir la vista de otro, y habría
        dos fuentes de verdad para lo mismo.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        PreferenceProjectDisplay.objects.create(
            user=self.editor, project=self.project, **_BY_LABEL_IN_PT
        )

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self.client.get(f"/api/editor/{self.project.id}/structure/core/")

        (rendering,) = gateway.getCoreJson.call_args.args
        self.assertEqual(json.loads(rendering)["mode"], "annotation")
        self.assertEqual(json.loads(rendering)["annotations"][0]["languages"], ["pt"])

    def test_every_section_with_entities_gets_the_rendering(self):
        """No solo las clases: propiedades e individuos también.

        Cuando el modo llegaba solo al núcleo, la misma pantalla nombraba las
        clases con su etiqueta y las propiedades e individuos con el final de
        la IRI, uno al lado del otro.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        PreferenceProjectDisplay.objects.create(
            user=self.editor, project=self.project, **_BY_LABEL_IN_PT
        )

        for section, method in (
            ("core", "getCoreJson"),
            ("properties", "getPropertiesJson"),
            ("individuals", "getIndividualsJson"),
        ):
            with self.subTest(section=section):
                with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
                    gateway = self._measurable_gateway(mock_get_owl)
                    self.client.get(
                        f"/api/editor/{self.project.id}/structure/{section}/")

                (rendering,) = getattr(gateway, method).call_args.args
                self.assertEqual(json.loads(rendering)["annotations"][0]["languages"], ["pt"])

    def test_the_class_names_default_to_the_short_name(self):
        """Sin preferencia elegida, el final de la IRI: lo único que tiene toda entidad."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            self.client.get(f"/api/editor/{self.project.id}/structure/core/")

        (rendering,) = gateway.getCoreJson.call_args.args
        self.assertEqual(json.loads(rendering)["mode"], "short")

    def test_big_reads_travel_compressed(self):
        """La estructura de una ontología grande es JSON muy repetitivo.

        Miles de IRIs comparten prefijo, así que comprime muchísimo. Sin el
        middleware viajaba tal cual, que sobre go-basic son decenas de MB.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        large = dict(EMPTY_SECTIONS["getCoreJson"])
        large["classes"] = [f"http://example.org/ontologia#Clase{n}" for n in range(200)]

        gateway = FakeGateway()
        gateway.getCoreJson = lambda rendering="": json.dumps(large)

        with patch("editor.utils.get_owl", autospec=True, return_value=gateway):
            response = self.client.get(
                f"/api/editor/{self.project.id}/structure/core/",
                headers={"accept-encoding": "gzip"},
            )

        self.assertEqual(response["Content-Encoding"], "gzip")
        self.assertLess(len(response.content), len(json.dumps(large)) // 4)

    def test_unsaved_work_in_the_gateway_counts_even_with_a_clean_tree(self):
        """La edición ya no se vuelca al archivo, así que el árbol no alcanza.

        Serializar RDF/XML es todo o nada y cuesta segundos sobre una ontología
        grande. Desde que el volcado ocurre al guardar, el árbol puede estar
        limpio y haber trabajo pendiente igual: de esta señal depende el cierre
        de versión, así que tiene que salir también del gateway.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("pizza.owl")

        with patch("editor.utils.get_owl", autospec=True) as mock_get_owl:
            gateway = self._measurable_gateway(mock_get_owl)
            gateway.hasUnsavedChanges.return_value = True
            response = self.client.get(f"/api/editor/{self.project.id}/structure/core/")

        # El árbol quedó como lo dejó el commit del import.
        self.assertFalse(repository.is_dirty(self.project))
        self.assertTrue(response.json()["has_unsaved_changes"])

    def test_a_pending_finish_blocks_committing(self):
        """`ensure_can_commit` es la red de seguridad detrás del modo edición:
        hoy el lock ya impide llegar hasta acá, pero es lo que garantiza que un
        archivo nunca se escriba si el commit no va a poder entrar."""
        version = versioning_utils.get_open_version(self.project)
        versioning_utils.request_finish_version(version.id, requested_by=self.owner)

        with self.assertRaises(ValidationError):
            versioning_utils.ensure_can_commit(self.project)

    # --- guardar ---

    def test_save_overwrites_the_original_file_and_commits(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("existing.owl", b"<rdf>uno</rdf>")

        original_path = self.repos_root / str(self.project.id) / "existing.owl"

        def fake_save(path):
            Path(path).write_text("<rdf>dos</rdf>", encoding="utf-8")
            return "OK:"

        with patch("editor.utils.get_owl") as mock_get_owl:
            mock_get_owl.return_value.saveOntology.side_effect = fake_save
            mock_get_owl.return_value.getPendingChangesJson.return_value = (
                self._journal("http://example.org/Pizza"))
            response = self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps({"project_id": self.project.id, "filename": "existing.owl"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        payload = json.loads(response.content)
        self.assertTrue(payload["changes"])
        self.assertEqual(payload["commit"]["label"], "v0.2")
        self.assertEqual(original_path.read_text(encoding="utf-8"), "<rdf>dos</rdf>")

    def _save_with_prefixes(self, names_response):
        """Guarda con el gateway contestando `names_response` a los prefijos."""
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("existing.owl", b"<rdf>uno</rdf>")

        def fake_save(path):
            Path(path).write_text("<rdf>dos</rdf>", encoding="utf-8")
            return "OK:"

        with patch("editor.utils.get_owl") as mock_get_owl:
            gateway = mock_get_owl.return_value
            gateway.saveOntology.side_effect = fake_save
            gateway.getPendingChangesJson.return_value = self._journal("http://example.org/Pizza")
            if isinstance(names_response, Exception):
                gateway.getEntityNamesJson.side_effect = names_response
            else:
                gateway.getEntityNamesJson.return_value = names_response
            response = self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps({"project_id": self.project.id, "filename": "existing.owl"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        commit = ProjectCommit.objects.get(
            project_version__project=self.project, label=response.json()["commit"]["label"],
        )
        return ProjectHistory.objects.get(project_commit=commit)

    def test_save_keeps_the_document_prefixes_with_the_entry(self):
        """La auditoría abrevia con ellos aunque después se cargue otra ontología,
        sin tener que leer el .owl de ese momento."""
        document = {
            "prefixes": {"pizza:": "http://example.org/pizza#"},
            "ontology_iri": "http://example.org/pizza",
        }

        infile = self._save_with_prefixes(json.dumps({"names": {}, **document}))

        self.assertEqual(infile.metadata["document"], document)

    def test_save_goes_on_without_prefixes_if_the_gateway_cannot_tell(self):
        infile = self._save_with_prefixes(RuntimeError("gateway ocupado"))

        self.assertNotIn("document", infile.metadata or {})

    def test_saving_without_changes_does_not_consume_a_version_number(self):
        """Se rechaza antes de escribir, y no al no encontrar nada que commitear.

        Con el diario vacío y el árbol limpio ya se sabe que no hay estado nuevo,
        así que el archivo no se toca. Antes se escribía igual y el commit vacío
        se descartaba después.
        """
        self.client.force_login(self.editor)
        self._take_editing_mode()
        self._upload("existing.owl", b"<rdf>uno</rdf>")

        with patch("editor.utils.get_owl") as mock_get_owl:
            mock_get_owl.return_value.saveOntology.return_value = "OK:"
            # Nada editado desde el import.
            mock_get_owl.return_value.getPendingChangesJson.return_value = self._journal()
            response = self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps({"project_id": self.project.id, "filename": "existing.owl"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["code"], "no_changes")
        self.assertEqual(ProjectCommit.objects.count(), 1)

    def test_inferred_axioms_ignore_the_deprecated_disjoint_flag(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch(
                "editor.utils.get_inferred_axioms",
                return_value={"reasoner_usable": True, "axioms": []},
            ) as inferred,
        ):
            response = self.client.get(
                f"/api/editor/{self.project.id}/reasoner/inferred-axioms/",
                {"include_disjoint": "true"},
            )

        self.assertEqual(response.status_code, 200)
        inferred.assert_called_once_with(self.project.id, str(self.editor.pk))

    def test_materialize_inferred_axioms_ignores_disjoint_option_and_bumps_revision(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch(
                "editor.utils.materialize_inferred_axioms",
                return_value={
                    "reasoner_usable": True,
                    "added_count": 3,
                    "skipped_count": 0,
                },
            ) as materialize,
            patch("editor.utils.bump_revision") as bump_revision,
        ):
            response = self.client.post(
                f"/api/editor/{self.project.id}/reasoner/materialize/",
                data=json.dumps({"include_disjoint": True}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["added_count"], 3)
        materialize.assert_called_once_with(
            self.project.id,
            str(self.editor.pk),
        )
        bump_revision.assert_called_once_with(self.project.id)

    def test_materialize_with_a_stale_reasoner_is_a_conflict(self):
        self.client.force_login(self.editor)
        self._take_editing_mode()

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch(
                "editor.utils.materialize_inferred_axioms",
                return_value={"reasoner_usable": False, "added_count": 0, "skipped_count": 0},
            ),
            patch("editor.utils.bump_revision") as bump_revision,
        ):
            response = self.client.post(
                f"/api/editor/{self.project.id}/reasoner/materialize/",
                data=json.dumps({}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 409)
        bump_revision.assert_not_called()

    def test_each_reasoner_call_says_who_asks(self):
        # Sin el modo edición: razonar no cambia la ontología, y cada uno
        # prende el suyo.
        self.client.force_login(self.owner)
        user = str(self.owner.pk)
        status = {"reasoner_active": True, "reasoner_id": "hermit", "stale": False}

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch("editor.utils.activate_reasoner", return_value=status) as activate,
            patch("editor.utils.deactivate_reasoner", return_value=status) as deactivate,
            patch("editor.utils.sync_reasoner", return_value=status) as sync,
            patch("editor.utils.get_reasoner_status", return_value=status) as current,
        ):
            base = f"/api/editor/{self.project.id}/reasoner"
            responses = [
                self.client.post(
                    f"{base}/activate/",
                    data=json.dumps({"reasoner": "elk"}),
                    content_type="application/json",
                ),
                self.client.post(f"{base}/sync/"),
                self.client.get(f"{base}/status/"),
                self.client.post(f"{base}/deactivate/"),
            ]

        self.assertEqual([r.status_code for r in responses], [200, 200, 200, 200])
        activate.assert_called_once_with(self.project.id, user, reasoner_id="elk")
        sync.assert_called_once_with(self.project.id, user)
        current.assert_called_once_with(self.project.id, user)
        deactivate.assert_called_once_with(self.project.id, user)

    def test_while_someone_edits_only_they_sync_the_reasoner(self):
        """Sincronizar cambia lo que ven todos los que comparten el razonador y
        ocupa el proyecto: quien edita no tiene que padecerlo por otro."""
        self.editor.first_name, self.editor.last_name = "Romina", "Pérez"
        self.editor.save()
        self._take_editing_mode()
        status = {"reasoner_active": True, "reasoner_id": "hermit", "stale": False}

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch("editor.utils.sync_reasoner", return_value=status) as sync,
        ):
            self.client.force_login(self.owner)
            refused = self.client.post(f"/api/editor/{self.project.id}/reasoner/sync/")
            self.client.force_login(self.editor)
            allowed = self.client.post(f"/api/editor/{self.project.id}/reasoner/sync/")

        self.assertEqual(refused.status_code, 409)
        self.assertIn("Romina Pérez está editando", refused.json()["error"])
        self.assertEqual(allowed.status_code, 200)
        sync.assert_called_once_with(self.project.id, str(self.editor.pk))

    def test_while_someone_edits_others_join_without_calculating(self):
        self._take_editing_mode()
        self.client.force_login(self.owner)
        status = {"reasoner_active": True, "reasoner_id": "hermit", "stale": True}

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch("editor.utils.activate_reasoner") as activate,
            patch("editor.utils.join_reasoner", return_value=status) as join,
        ):
            response = self.client.post(
                f"/api/editor/{self.project.id}/reasoner/activate/",
                data=json.dumps({"reasoner": "hermit"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), status)
        join.assert_called_once_with(self.project.id, str(self.owner.pk), reasoner_id="hermit")
        activate.assert_not_called()

    def test_while_someone_edits_a_reasoner_nobody_runs_cannot_be_turned_on(self):
        self._take_editing_mode()
        self.client.force_login(self.owner)

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch(
                "editor.utils.join_reasoner",
                return_value={"joined": False, "reasoner_name": "HermiT"},
            ),
        ):
            response = self.client.post(
                f"/api/editor/{self.project.id}/reasoner/activate/",
                data=json.dumps({"reasoner": "hermit"}),
                content_type="application/json",
            )

        self.assertEqual(response.status_code, 409)
        self.assertIn("nadie tiene HermiT prendido", response.json()["error"])

    def test_the_status_does_not_need_an_ontology(self):
        # El editor pregunta al abrirse aunque el proyecto todavía no tenga
        # ontología: la respuesta es "apagado", no un 400.
        self.client.force_login(self.owner)
        status = {"reasoner_active": False, "reasoner_id": None, "stale": False}

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=False) as ensure,
            patch("editor.utils.get_reasoner_status", return_value=status),
        ):
            response = self.client.get(f"/api/editor/{self.project.id}/reasoner/status/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), status)
        ensure.assert_not_called()

    def test_the_gateway_status_answers_members_only(self):
        # La URL trae el project_id y la vista no lo recibía: daba 500 siempre.
        with patch("editor.views.is_gateway_running", return_value=True):
            self.client.force_login(self.editor)
            member = self.client.get(f"/api/editor/{self.project.id}/status/")
            self.client.force_login(self.other)
            outsider = self.client.get(f"/api/editor/{self.project.id}/status/")

        self.assertEqual(member.status_code, 200)
        self.assertEqual(member.json(), {"gateway_running": True})
        self.assertEqual(outsider.status_code, 403)

    def test_the_revision_carries_the_users_reasoner(self):
        self.client.force_login(self.owner)
        status = {"reasoner_active": True, "stale": True}

        with (
            patch("editor.utils.get_revision", return_value=7),
            patch("editor.utils.get_reasoner_status", return_value=status) as current,
        ):
            response = self.client.get(f"/api/editor/{self.project.id}/revision/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["reasoner"], status)
        current.assert_called_once_with(self.project.id, str(self.owner.pk))

    def test_the_axiom_list_searches_with_the_users_names(self):
        self.client.force_login(self.owner)
        PreferenceProjectDisplay.objects.update_or_create(
            user=self.owner, project=self.project, defaults=_BY_LABEL_IN_ES,
        )
        page = {"axioms": [], "total": 0, "offset": 100}

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch("editor.utils.list_axioms", return_value=page) as listed,
        ):
            response = self.client.get(
                f"/api/editor/{self.project.id}/axioms/",
                {"q": "cobertura", "category": "class", "offset": "100"},
            )

        self.assertEqual(response.status_code, 200)
        listed.assert_called_once_with(
            self.project.id,
            query="cobertura",
            limit=owl_utils.AXIOMS_PAGE,
            offset=100,
            category="class",
            rendering={"mode": "annotation", "annotations": _BY_LABEL_IN_ES["annotations"]},
        )

    def test_details_ask_for_the_users_inferences(self):
        self.client.force_login(self.owner)
        iri = "http://example.org/x#A"

        with (
            patch("editor.utils.ensure_ontology_loaded", return_value=True),
            patch("editor.utils.get_class_details", return_value={"iri": iri}) as details,
        ):
            response = self.client.get(
                f"/api/editor/{self.project.id}/class/details/", {"iri": iri},
            )

        self.assertEqual(response.status_code, 200)
        details.assert_called_once_with(self.project.id, iri, str(self.owner.pk))

    def test_inferred_disjoint_endpoint_is_disabled(self):
        self.client.force_login(self.owner)

        response = self.client.get(
            f"/api/editor/{self.project.id}/class/inferred-disjoints/",
            {"iri": "http://example.org/x#A"},
        )

        self.assertEqual(response.status_code, 404)

class AxiomVocabularyTests(TestCase):
    """El vocabulario de auditoría tiene que cubrir todos los tipos de axioma."""

    def test_every_axiom_type_has_its_own_entity_type(self):
        """Sin esto, un tipo nuevo se audita como 'Axiom' y deja de filtrarse."""
        missing = owl_utils.axiom_types() - set(OntologyEntityType.values)

        self.assertEqual(missing, set())

    def test_every_axiom_type_declares_who_is_its_subject(self):
        """De ahí sale el nombre de la entidad que muestra el historial."""
        without_subject = {
            type_id
            for type_id in owl_utils.axiom_types()
            if not owl_utils.axiom_subject_fields(type_id)
        }

        self.assertEqual(without_subject, set())

    def test_an_unknown_axiom_type_falls_back_instead_of_storing_garbage(self):
        """La red de contención, probada donde vive.

        El caso que importa es que alguien sume un tipo de axioma al editor y se
        olvide del vocabulario de auditoría. Ahí la fila tiene que degradar a
        `Axiom`, no romper el guardado.
        """
        changes = change_descriptors.changes_from_diff({
            "added": [{
                "typeId": "AxiomaQueTodaviaNoExiste",
                "editor": "structured",
                "fields": {"algo": "http://example.org/X"},
                "subject": "http://example.org/X",
            }],
            "removed": [],
        })

        self.assertEqual(changes[0]["entity_type"], OntologyEntityType.AXIOM)
        # El tipo exacto no se pierde: queda en el valor del cambio.
        self.assertEqual(changes[0]["value"]["type"], "AxiomaQueTodaviaNoExiste")


class NaryAxiomTests(TestCase):
    """Los axiomas entre varios miembros, como los manda la lista del editor estructurado."""

    def test_the_list_reaches_the_gateway_whole(self):
        with patch("editor.utils.call_owl", return_value="OK") as call:
            owl_utils.apply_axiom(
                7, "EquivalentClasses", {"members": "http://e/A, http://e/B, http://e/C"}, "add",
            )

        call.assert_called_once_with(
            7, "addEquivalentClasses", ["http://e/A", "http://e/B", "http://e/C"],
        )

    def test_a_pair_still_works(self):
        """Los paneles que arman de a dos siguen mandando el par."""
        with patch("editor.utils.call_owl", return_value="OK") as call:
            owl_utils.apply_axiom(
                7, "SameIndividual", {"indA": "http://e/a", "indB": "http://e/b"}, "remove",
            )

        call.assert_called_once_with(7, "removeSameIndividual", ["http://e/a", "http://e/b"])

    def test_a_single_member_is_rejected_before_the_gateway(self):
        with (
            patch("editor.utils.call_owl") as call,
            self.assertRaises(owl_utils.InvalidAxiomFields),
        ):
            owl_utils.apply_axiom(7, "DifferentIndividuals", {"members": "http://e/a"}, "add")

        call.assert_not_called()

    def test_the_audit_names_the_first_member(self):
        """La lista llega como texto con comas: el sujeto es el primero, no el texto entero."""
        subject = change_descriptors._axiom_subject(
            "DisjointClasses", {"members": "http://e/A, http://e/B, http://e/C"},
        )

        self.assertEqual(subject, "http://e/A")


class FakeGateway:
    """Gateway falso donde toda operación responde OK.

    Un MagicMock no sirve acá: las vistas hacen `result.startswith('ERROR:')`,
    y sobre un mock eso devuelve otro mock, que es truthy. O sea que todas las
    mutaciones parecerían haber fallado.
    """

    def __init__(self, failing=()):
        self._failing = set(failing)
        self._loaded_path = ""
        self._unsaved = False
        # Lo que el gateway real lleva solo: qué axiomas entraron desde el
        # último guardado. De acá sale la auditoría del commit.
        self._journal = []
        # Los renombres van aparte, como en el real: renombrar no agrega ni
        # saca axiomas, reescribe los que ya estaban.
        self._renames = {}
        # Contenido que `saveOntology` escribe. None deja el archivo como está,
        # que es como se simula un guardado que no cambia nada.
        self.contents = None

    def loadOntology(self, path, project_folder=None):
        self._loaded_path = path
        # Cargar no es editar: el diario arranca en cero, igual que el real.
        self._journal = []
        self._renames = {}
        return "OK:http://example.org/test"

    def addClass(self, iri):
        self._journal.append(iri)
        return "OK"

    def renameEntity(self, old_iri, new_iri, allow_merge=False):
        self._journal = [
            new_iri if iri == old_iri else iri for iri in self._journal
        ]
        self._renames[old_iri] = new_iri
        return "OK"

    def removeClass(self, iri):
        # Un axioma que entró y volvió a salir deja el modelo como estaba, así
        # que se cancela en vez de anotarse como una segunda operación.
        if iri in self._journal:
            self._journal.remove(iri)
        return "OK"

    def getPendingChangesJson(self, limit):
        rows = [
            {
                "typeId": "Declaration",
                "category": "core",
                "editor": "structured",
                "logic": "",
                "manchester": f"Class: <{iri}>",
                "canonical": f"Declaration(Class(<{iri}>))",
                "fields": {"entity": iri},
                "subject": iri,
                "subjectKind": OntologyEntityType.ONTOLOGY_CLASS,
            }
            for iri in self._journal
        ]
        return json.dumps({
            "added_total": len(rows),
            "removed_total": 0,
            "added": rows,
            "removed": [],
            "truncated": False,
            "renames": [
                {"old_iri": old_iri, "new_iri": new_iri}
                for old_iri, new_iri in self._renames.items()
            ],
        })

    def saveOntology(self, path):
        if self.contents is not None:
            Path(path).write_text(self.contents, encoding="utf-8")
        # Guardar deja el diario en cero: lo que siga se mide contra esto.
        self._journal = []
        self._renames = {}
        return "OK:"

    def getLoadedPath(self):
        return self._loaded_path

    def getMissingImports(self):
        return []

    # Explícito y no vía __getattr__: el catch-all devuelve "OK", que es
    # truthy, y esto se lee como booleano.
    def hasUnsavedChanges(self):
        return self._unsaved

    def set_unsaved(self, value):
        """Simula que el gateway tiene ediciones sin volcar al archivo."""
        self._unsaved = value

    def getQualityBaseMetrics(self):
        return BASE_MEASUREMENTS

    def getOntologyIRI(self):
        return "http://example.org/test"

    # Explícitos y no vía __getattr__: las lecturas se parsean como JSON, y el
    # "OK" genérico del catch-all no lo es.
    def getCoreJson(self, rendering=""):
        return json.dumps(EMPTY_SECTIONS["getCoreJson"])

    def getIndividualsJson(self, rendering=""):
        return json.dumps(EMPTY_SECTIONS["getIndividualsJson"])

    def getPropertiesJson(self, rendering=""):
        return json.dumps(EMPTY_SECTIONS["getPropertiesJson"])

    def getAnnotationsJson(self, query, limit, offset):
        return json.dumps(EMPTY_SECTIONS["getAnnotationsJson"])

    def getGraphJson(self, root, limit, rendering):
        return json.dumps(EMPTY_SECTIONS["getGraphJson"])

    def getGraphNeighborsJson(self, node, limit, offset, rendering):
        return json.dumps(EMPTY_SECTIONS["getGraphJson"])

    def searchEntitiesJson(self, query, limit, rendering):
        return json.dumps({"results": []})

    def getClassTreeJson(self, parent, rendering):
        return json.dumps(
            {"parent": parent, "classes": [], "total": 0, "truncated": False}
        )

    def getSummaryJson(self):
        return json.dumps(EMPTY_SUMMARY)

    def __getattr__(self, name):
        if name in self._failing:
            return lambda *args, **kwargs: "ERROR:no se pudo"
        return lambda *args, **kwargs: "OK"


class CommitAuditTests(TestCase):
    """Lo que un commit deja anotado es el estado que cambió, no lo que se pidió.

    Un solo gateway para toda la prueba, como en la realidad: el diario es suyo
    y tiene que sobrevivir de una edición a la siguiente y morir al guardar.
    """

    def setUp(self):
        project_utils.sync_roles_and_permissions()

        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-commit-audit-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

        self.owner = User.objects.create_user(username="owner", password="x")
        self.project = project_utils.create_project(name="Proyecto test", owner=self.owner)
        # MANAGE_ONTOLOGY es del rol ontology_expert, no del de administrador.
        self.editor = User.objects.create_user(username="editor", password="x")
        project_utils.add_member(self.project, self.editor, role_codes=["ontology_expert"])

        self.client.force_login(self.editor)
        editing.acquire(self.project, self.editor)

        self.gateway = FakeGateway()

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    def _patched(self):
        return patch("editor.utils.get_owl", autospec=True, return_value=self.gateway)

    def _upload(self, name="test.owl"):
        from django.core.files.uploadedfile import SimpleUploadedFile

        with self._patched():
            return self.client.post(
                f"/api/editor/{self.project.id}/upload/",
                {
                    "project_id": self.project.id,
                    "file": SimpleUploadedFile(
                        name, b"<rdf></rdf>", content_type="application/rdf+xml"
                    ),
                },
            )

    def _add_class(self, iri):
        with self._patched():
            return self.client.post(
                f"/api/editor/{self.project.id}/class/add/",
                data=json.dumps({"project_id": self.project.id, "iri": iri}),
                content_type="application/json",
            )

    def _save(self, content="<rdf>editado</rdf>", justification=None):
        self.gateway.contents = content
        body = {"project_id": self.project.id, "filename": "test.owl"}
        if justification is not None:
            body["commit_description"] = justification
        with self._patched():
            return self.client.post(
                f"/api/editor/{self.project.id}/save/",
                data=json.dumps(body),
                content_type="application/json",
            )

    def test_saving_with_a_justification_records_it_in_the_audit(self):
        self._upload()
        self._add_class("http://example.org/A")

        response = self._save(justification="  Pedido del ticket #12  ")

        self.assertEqual(response.status_code, 200)
        entry = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.COMMIT
        ).order_by("-recorded_at").first()
        self.assertEqual(entry.justification, "Pedido del ticket #12")

    def test_justifying_a_save_requires_the_justify_permission(self):
        from projects.models import Role

        self._upload()
        self._add_class("http://example.org/A")
        Role.objects.get(code="ontology_expert").permissions.remove(
            *Role.objects.get(code="ontology_expert").permissions.filter(
                code="JUSTIFY_CHANGES")
        )

        response = self._save(justification="sin permiso")

        self.assertEqual(response.status_code, 403)
        # No se guardó nada: el rechazo llega antes de escribir.
        self.assertEqual(
            ProjectHistory.objects.filter(
                event_type=ProjectHistory.EventType.COMMIT).count(),
            1,
        )

    def test_importing_records_the_file_under_its_commit(self):
        self._upload()

        history = ProjectHistory.objects.get(event_type=ProjectHistory.EventType.COMMIT)
        change = history.changes.get()
        self.assertEqual(change.entity_type, OntologyEntityType.ONTOLOGY_FILE)
        self.assertEqual(change.entity_name, "test.owl")

    def test_importing_over_an_existing_name_is_refused(self):
        """Reemplazar una ontología dejaría un commit imposible de auditar.

        El archivo se pisaba en silencio, así que ese commit cambiaba la
        ontología entera sin registrar qué axiomas entraron ni cuáles se fueron.
        Componer los cambios de ese archivo para volver a un estado anterior
        cruzaría ese punto y daría un resultado incorrecto sin fallar.
        """
        self._upload("test.owl")

        response = self._upload("test.owl")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "name_taken")
        # Ni se escribió el archivo ni se generó un commit.
        self.assertEqual(ProjectCommit.objects.count(), 1)

    def test_the_name_is_taken_regardless_of_capitalisation(self):
        """En Windows son el mismo archivo y en Linux no; la regla es una sola."""
        self._upload("test.owl")

        response = self._upload("TEST.owl")

        self.assertEqual(response.status_code, 409)

    def test_importing_under_another_name_is_allowed(self):
        """Es el camino para subir una versión corregida: otro nombre y a activarla."""
        self._upload("test.owl")

        response = self._upload("test-v2.owl")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(ProjectCommit.objects.count(), 2)

    def test_importing_is_its_own_change_type(self):
        """Importar reemplaza la ontología entera: no es un axioma modificado."""
        self._upload()

        change = ProjectCommitChange.objects.get()

        self.assertEqual(change.change_type, ProjectCommitChange.ChangeType.IMPORTED)

    def test_saving_groups_the_edits_under_the_commit(self):
        self._upload()
        self._add_class("http://example.org/A")
        self._add_class("http://example.org/B")

        self._save()

        commit_entries = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.COMMIT
        ).order_by("recorded_at")
        self.assertEqual(commit_entries.count(), 2)
        self.assertEqual(commit_entries.last().changes.count(), 2)

    def test_two_saves_do_not_mix_their_changes(self):
        """Lo que impide que un pendiente viejo se pegue a un commit posterior."""
        self._upload()
        self._add_class("http://example.org/A")
        self._save("<rdf>uno</rdf>")
        self._add_class("http://example.org/B")
        self._save("<rdf>dos</rdf>")

        commits = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.COMMIT
        ).order_by("recorded_at")
        self.assertEqual(
            [entry.changes.count() for entry in commits], [1, 1, 1]
        )
        names = [entry.changes.first().entity_name for entry in commits]
        self.assertEqual(names, ["test.owl", "http://example.org/A", "http://example.org/B"])

    def test_what_is_done_and_undone_is_not_a_state_to_save(self):
        """El escenario que motivó todo esto.

        Agregar una clase y borrarla deja la ontología igual que antes. Antes se
        auditaba como dos cambios y se commiteaba, consumiendo un número de
        versión para registrar que no había pasado nada.
        """
        self._upload()
        self._add_class("http://example.org/test")

        with self._patched():
            self.client.post(
                f"/api/editor/{self.project.id}/class/remove/",
                data=json.dumps({
                    "project_id": self.project.id, "iri": "http://example.org/test",
                }),
                content_type="application/json",
            )

        response = self._save()

        self.assertEqual(response.status_code, 400)
        self.assertIn("No hay cambios", response.json()["error"])
        # Solo el commit del import: guardar no llegó a escribir el archivo.
        self.assertEqual(ProjectCommit.objects.count(), 1)

    def test_the_built_in_classes_cannot_be_removed(self):
        """owl:Thing y owl:Nothing son de OWL, no del proyecto.

        Borrar owl:Thing con sus descendientes se llevaba cada rama con un
        SubClassOf owl:Thing escrito. Se corta antes de llegar al gateway.
        """
        self._upload()

        for iri in ("http://www.w3.org/2002/07/owl#Thing",
                    "http://www.w3.org/2002/07/owl#Nothing"):
            for with_descendants in (False, True):
                with self._patched(), patch.object(
                    self.gateway, "removeClass", autospec=True,
                ) as remove:
                    response = self.client.post(
                        f"/api/editor/{self.project.id}/class/remove/",
                        data=json.dumps({
                            "project_id": self.project.id,
                            "iri": iri,
                            "with_descendants": with_descendants,
                        }),
                        content_type="application/json",
                    )

                self.assertEqual(response.status_code, 400, iri)
                self.assertIn("no se pueden eliminar", response.json()["error"])
                remove.assert_not_called()

    def test_a_rename_alone_is_something_to_save(self):
        """Un renombre no agrega ni saca ningún axioma.

        El gateway reescribe su diario con la IRI nueva en vez de anotar N
        bajas y N altas, así que los totales quedan en cero. Mirando solo esos
        totales, renombrar se veía igual que no haber hecho nada: la pantalla
        decía que había cambios sin guardar y el guardado los rechazaba.
        """
        self._upload()

        with self._patched():
            self.client.post(
                f"/api/editor/{self.project.id}/entity/rename/",
                data=json.dumps({
                    "project_id": self.project.id,
                    "old_iri": "http://example.org/Pizza",
                    "new_iri": "http://example.org/Pizza2",
                }),
                content_type="application/json",
            )

        response = self._save()

        self.assertEqual(response.status_code, 200, response.content)
        # El del import y el del renombre.
        self.assertEqual(ProjectCommit.objects.count(), 2)
        change = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.COMMIT,
        ).latest("recorded_at").changes.get()
        self.assertEqual(change.change_type, ProjectCommitChange.ChangeType.RENAMED)

    def test_an_independent_axiom_is_saved_even_if_something_else_was_undone(self):
        """La otra mitad del escenario: lo que quedó en pie sí se guarda, solo."""
        self._upload()
        self._add_class("http://example.org/test")
        self._add_class("http://example.org/Comida")

        with self._patched():
            self.client.post(
                f"/api/editor/{self.project.id}/class/remove/",
                data=json.dumps({
                    "project_id": self.project.id, "iri": "http://example.org/test",
                }),
                content_type="application/json",
            )

        self._save()

        commit = ProjectHistory.objects.filter(
            event_type=ProjectHistory.EventType.COMMIT
        ).order_by("recorded_at").last()
        change = commit.changes.get()
        self.assertEqual(change.entity_name, "http://example.org/Comida")

    def test_the_change_keeps_the_axiom_identity_and_not_only_its_display(self):
        """La auditoría guarda las dos formas, y sirven para cosas distintas.

        El Manchester se lee; la forma canónica identifica. Sin la segunda, el
        mismo axioma queda escrito distinto en dos commits en cuanto alguien le
        cambia una etiqueta a la entidad, y comparar commits deja de funcionar.
        """
        self._upload()
        self._add_class("http://example.org/Pizza")

        self._save()

        change = ProjectCommitChange.objects.order_by("id").last()

        self.assertEqual(
            change.canonical_axiom,
            "Declaration(Class(<http://example.org/Pizza>))",
        )
        # Lo que se muestra sigue estando, y sigue siendo otra cosa.
        self.assertEqual(change.value["type"], "Declaration")

    def test_a_change_that_is_not_an_axiom_has_no_canonical_form(self):
        """Importar reemplaza el archivo entero: no hay un axioma que nombrar."""
        self._upload()

        change = ProjectCommitChange.objects.get()

        self.assertEqual(change.canonical_axiom, "")

    def test_the_recorded_change_describes_the_axiom_and_not_the_endpoint(self):
        """Lo que se guarda sale del diario del gateway, no del pedido HTTP."""
        self._upload()
        self._add_class("http://example.org/Pizza")

        self._save()

        change = ProjectCommitChange.objects.order_by("id").last()

        self.assertEqual(change.entity_type, OntologyEntityType.ONTOLOGY_CLASS)
        self.assertEqual(change.entity_name, "http://example.org/Pizza")
        self.assertEqual(change.value["type"], "Declaration")

    def test_an_audit_failure_undoes_the_commit(self):
        """Si la auditoría no se pudo escribir, el guardado no ocurrió.

        Antes era al revés: se registraba el fallo en el log y el commit quedaba
        hecho igual, con el argumento de que auditar no puede romper una edición.
        Eso deja puntos de la historia de los que no se sabe qué cambió, y es
        justo lo que impide reconstruir un estado desde la auditoría.
        """
        self._upload()
        self._add_class("http://example.org/A")

        with patch(
            "audit.utils.record_full_commit", side_effect=RuntimeError("base caida")
        ):
            with self.assertRaises(RuntimeError):
                self._save()

        # Solo queda el commit del import: el de guardar se deshizo entero, en
        # git y en la base.
        self.assertEqual(ProjectCommit.objects.count(), 1)
        # Pero lo editado no se perdió. `undo_last_commit` hace `reset --soft`,
        # así que el archivo escrito sigue en el árbol y se puede reintentar.
        self.assertTrue(repository.is_dirty(self.project))

    def test_selecting_another_ontology_records_a_history_entry(self):
        self._upload("test.owl")
        self._upload("otra.owl")

        with self._patched():
            self.client.post(
                f"/api/editor/{self.project.id}/ontologies/select/",
                data=json.dumps({"project_id": self.project.id, "filename": "test.owl"}),
                content_type="application/json",
            )

        entry = ProjectHistory.objects.get(
            event_type=ProjectHistory.EventType.ONTOLOGY_SELECTED
        )
        self.assertEqual(entry.metadata["filename"], "test.owl")
        self.assertIsNone(entry.project_commit)


class GatewayErrorTranslationTests(SimpleTestCase):
    """Los errores de Java que no llegan como "ERROR:", y cómo se le dicen a la pantalla."""

    @staticmethod
    def _java_error(class_name):
        # py4j arma con `_target_id` el comando para pedir la traza, que acá
        # nunca se pide.
        java_exception = Mock(_target_id='o1')
        java_exception.getClass.return_value.getName.return_value = class_name
        return Py4JJavaError('An error occurred while calling o1.x', java_exception)

    def test_a_reasoner_timeout_is_an_operation_error(self):
        """El tope de tiempo del razonador no es una caída del gateway."""
        gateway = Mock()
        gateway.getInferredHierarchyJson.side_effect = self._java_error(
            owl_utils.REASONER_TIMEOUT_CLASS)

        with patch("editor.utils.get_owl", return_value=gateway), \
                self.assertRaises(owl_utils.GatewayOperationError) as raised:
            owl_utils.call_owl(1, 'getInferredHierarchyJson', 'u')

        self.assertIn('ELK', raised.exception.message)

    def test_any_other_java_error_is_left_as_is(self):
        gateway = Mock()
        gateway.getRevision.side_effect = self._java_error('java.lang.NullPointerException')

        with patch("editor.utils.get_owl", return_value=gateway), \
                self.assertRaises(Py4JJavaError):
            owl_utils.call_owl(1, 'getRevision')

    def test_a_java_error_does_not_say_the_gateway_is_down(self):
        """Si Java levantó una excepción, el gateway está vivo: falló la operación.

        Un rango `xsd:decimal[>= 0, <= 100]` rompía la pestaña de propiedades y
        la pantalla decía que el servidor no estaba disponible, con un botón de
        reintentar que fallaba siempre.
        """
        failing = Mock(side_effect=self._java_error('java.lang.ClassCastException'))

        with patch("ontoitera.owl_gateway.logger") as logger:
            result, response = editor_views._call_gateway(failing)

        self.assertIsNone(result)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(json.loads(response.content), {
            "error": FAILED_MESSAGE, "code": "gateway_failed",
        })
        logger.warning.assert_called_once()

    def test_a_refused_connection_still_says_the_gateway_is_down(self):
        failing = Mock(side_effect=Py4JNetworkError('An error occurred while trying to connect'))

        with patch("ontoitera.owl_gateway.logger"):
            _, response = editor_views._call_gateway(failing)

        self.assertEqual(response.status_code, 503)
        self.assertEqual(json.loads(response.content), {
            "error": UNAVAILABLE_MESSAGE, "code": "gateway_unavailable",
        })


class AxiomAnnotationEditTests(SimpleTestCase):
    """Anotar un axioma —el "@"— es sacarlo y poner el anotado: una operación.

    En OWL las anotaciones de un axioma son parte del axioma, así que el diff
    trae una baja y un alta del mismo axioma. Separadas decían que se borró y se
    creó lo mismo; juntas dicen que se le agregó una anotación.
    """

    P = 'http://example.org/pizza#'
    COMMENT = 'http://www.w3.org/2000/01/rdf-schema#comment'
    LABEL = 'http://www.w3.org/2000/01/rdf-schema#label'

    def _subclass(self, annotations=()):
        manchester = f'<{self.P}Margherita> SubClassOf <{self.P}Pizza>'
        return {
            'typeId': 'SubClassOf', 'editor': 'manchester', 'manchester': manchester,
            'manchesterIris': manchester, 'fields': {},
            'canonical': f'SubClassOf({len(annotations)} <{self.P}Margherita> <{self.P}Pizza>)',
            'subject': self.P + 'Margherita', 'subjectKind': 'OntologyClass',
            'annotations': list(annotations),
        }

    def _label(self, text, annotations=()):
        manchester = f'<{self.P}Pizza> rdfs:label "{text}"@pt'
        return {
            'typeId': 'AnnotationAssertion', 'editor': 'manchester', 'manchester': manchester,
            'manchesterIris': manchester, 'fields': {},
            'canonical': f'AnnotationAssertion({len(annotations)} "{text}")',
            'subject': self.P + 'Pizza', 'subjectKind': 'AnnotationAssertion',
            'annotations': list(annotations),
            'sro': {
                'subject': {'kind': 'entity', 'iri': self.P + 'Pizza', 'entityKind': 'class'},
                'relation': {'kind': 'entity', 'entityKind': 'annotation', 'iri': self.LABEL},
                'objects': [{'kind': 'literal', 'value': text, 'lang': 'pt', 'datatype': ''}],
                'negated': False,
            },
        }

    def _group(self, removed, added):
        changes = change_descriptors.changes_from_diff({'removed': removed, 'added': added})
        groups = [c for c in changes if c.get('is_group')]
        return changes, groups

    def test_annotating_an_axiom_is_one_operation(self):
        comment = {'property': self.COMMENT, 'value': 'la clásica'}

        changes, (group,) = self._group([self._subclass()], [self._subclass([comment])])

        self.assertEqual(group['change_type'], 'MODIFIED')
        self.assertEqual(group['value']['type'], 'AxiomAnnotationEdit')
        self.assertEqual(group['value']['axiom_type'], 'SubClassOf')
        self.assertEqual(group['value']['annotations_added'], [comment])
        self.assertEqual(group['value']['annotations_removed'], [])
        # Las dos filas quedan adentro: la restauración sigue componiendo axiomas.
        self.assertEqual(len([c for c in changes if c.get('parent') is group]), 2)

    def test_a_new_at_on_an_annotation_is_not_a_value_edit(self):
        """El caso que se leía `goslim_pir → goslim_pir`: el valor es el mismo."""
        note = {'property': self.COMMENT, 'value': 'revisar', 'lang': 'es'}

        _, (group,) = self._group([self._label('Tempero')], [self._label('Tempero', [note])])

        self.assertEqual(group['value']['type'], 'AxiomAnnotationEdit')
        self.assertEqual(group['value']['annotations_added'], [note])

    def test_removing_the_at_says_what_left(self):
        note = {'property': self.COMMENT, 'value': 'revisar'}

        _, (group,) = self._group([self._subclass([note])], [self._subclass()])

        self.assertEqual(group['value']['annotations_added'], [])
        self.assertEqual(group['value']['annotations_removed'], [note])

    def test_changing_the_value_is_still_a_value_edit(self):
        _, (group,) = self._group([self._label('Tempero')], [self._label('Picante')])

        self.assertEqual(group['value']['type'], 'AnnotationEdit')

    def test_two_candidates_are_not_joined(self):
        """Con dos bajas iguales no se sabe cuál es la que se anotó."""
        note = {'property': self.COMMENT, 'value': 'revisar'}

        _, groups = self._group(
            [self._subclass(), self._subclass([{'property': self.COMMENT, 'value': 'otra'}])],
            [self._subclass([note])],
        )

        self.assertEqual(groups, [])


class OntologyStateFileTests(SimpleTestCase):
    """Cuál es la ontología actual, en `.ontology_state.json`."""

    def setUp(self):
        self.repos_root = Path(tempfile.mkdtemp(prefix="ontoitera-state-"))
        self.settings_override = override_settings(ONTOLOGY_REPOS_ROOT=self.repos_root)
        self.settings_override.enable()

    def tearDown(self):
        self.settings_override.disable()
        remove_tree(self.repos_root)

    def test_reading_does_not_create_the_project_folder(self):
        """El pulso de un proyecto recién borrado no le vuelve a crear la carpeta."""
        self.assertIsNone(owl_utils.get_current_ontology_filename(42))

        self.assertFalse((self.repos_root / "42").exists())

    def test_writing_creates_the_folder(self):
        owl_utils.set_current_ontology_filename(42, "pizza.owl")

        self.assertEqual(owl_utils.get_current_ontology_filename(42), "pizza.owl")
