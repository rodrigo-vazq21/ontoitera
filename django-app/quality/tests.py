from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from editor.utils import get_project_file_path
from projects import utils as project_service
from versioning import editing
from versioning import utils as version_service
from versioning.models import ProjectEditingLock

from . import recording
from .models import QualityEvaluation, QualityMetricValue
from .views import UNREADABLE_MESSAGE
from .services import (
    CALCULATOR_VERSION,
    calculate_findings,
    calculate_metrics,
    evaluate_current,
)


BASE_MEASUREMENTS = {
    "classes": 10.0,
    "leaf_classes": 4.0,
    "root_classes": 1.0,
    "individuals": 20.0,
    "populated_classes": 5.0,
    "object_properties": 4.0,
    "data_properties": 3.0,
    "annotation_assertions": 8.0,
    "property_usages": 6.0,
    "subclass_relations": 9.0,
    "classes_with_multiple_parents": 1.0,
    "classes_without_labels": 2.0,
    "object_properties_without_domain": 1.0,
    "object_properties_without_range": 0.0,
    "data_properties_without_domain": 0.0,
    "data_properties_without_range": 1.0,
    "maximum_depth": 4.0,
    "total_direct_parents": 9.0,
    "total_direct_children": 9.0,
}


class FakeOwlGateway:
    def __init__(self, loaded_path=""):
        self.loaded_paths = []
        # Lo que el gateway dice tener cargado antes de que este test cargue
        # nada. Sirve para probar que medir la ontologia actual no la recarga.
        self._loaded_path = loaded_path

    def loadOntology(self, path, project_folder=None):
        self.loaded_paths.append(path)
        self._loaded_path = path
        return "OK:http://example.org/test"

    def getLoadedPath(self):
        return self._loaded_path

    def getOntologyIRI(self):
        return "http://example.org/test"

    def getQualityBaseMetrics(self):
        return BASE_MEASUREMENTS


class MetricCalculationTests(TestCase):
    def test_calculates_expected_ontoqa_values(self):
        metrics = {(item.framework, item.code): item for item in calculate_metrics(BASE_MEASUREMENTS)}

        self.assertAlmostEqual(metrics[("ONTOQA", "RR")].value, 4 / 13)
        self.assertAlmostEqual(metrics[("ONTOQA", "AR")].value, 3 / 10)
        self.assertAlmostEqual(metrics[("ONTOQA", "IR")].value, 9 / 10)
        self.assertAlmostEqual(metrics[("ONTOQA", "CR")].value, 5 / 10)

    def test_oquare_scores_use_documented_bands(self):
        metrics = {(item.framework, item.code): item for item in calculate_metrics(BASE_MEASUREMENTS)}

        self.assertEqual(metrics[("OQUARE", "DITOnto")].score, 4)
        self.assertEqual(metrics[("OQUARE", "NOCOnto")].score, 5)
        self.assertEqual(metrics[("OQUARE", "TMOnto")].score, 4)

    def test_zero_denominators_are_safe(self):
        empty = {key: 0.0 for key in BASE_MEASUREMENTS}
        metrics = calculate_metrics(empty)

        self.assertTrue(metrics)
        self.assertTrue(all(item.value == 0.0 for item in metrics))

    def test_findings_only_include_non_zero_problems(self):
        findings = calculate_findings(BASE_MEASUREMENTS)

        self.assertEqual({item["code"] for item in findings}, {"Q001", "Q002", "Q005"})


class QualityEvaluationModelTests(TestCase):
    """El esquema tiene que poder guardar lo que el cálculo produce de verdad.

    El modelo anterior (`versioning.VersionMetric`) no podía: su `numeric_value`
    era un FloatField obligatorio, y buena parte de lo que se mide no tiene un
    puntaje. Estos tests fijan justamente esa capacidad.
    """

    def setUp(self):
        self.owner = User.objects.create_user(username="owner", password="x")
        self.project = project_service.create_project(name="Calidad", owner=self.owner)
        self.version = version_service.get_last_version(self.project)
        self.commit = version_service.create_commit(
            self.version, self.owner, commit_hash="a" * 40, ontology_file="pizza.owl"
        )

    def _evaluation(self, **overrides):
        fields = {
            "project_version": self.version,
            "commit": self.commit,
            "ontology_iri": "http://example.org/test",
            "calculator_version": CALCULATOR_VERSION,
            "payload": {},
        }
        fields.update(overrides)
        return QualityEvaluation.objects.create(**fields)

    def test_scores_can_be_null(self):
        """Seis de las once métricas y una característica no se puntúan."""
        evaluation = self._evaluation(overall_score=None)
        QualityMetricValue.objects.create(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.METRIC,
            framework="ONTOQA",
            code="RR",
            raw_value=4 / 13,
            score=None,
        )
        QualityMetricValue.objects.create(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.CHARACTERISTIC,
            code="quality_in_use",
            raw_value=None,
            score=None,
        )

        evaluation.refresh_from_db()
        self.assertIsNone(evaluation.overall_score)
        self.assertEqual(evaluation.values.count(), 2)
        self.assertTrue(all(value.score is None for value in evaluation.values.all()))

    def test_characteristic_scores_keep_their_decimals(self):
        """Las características promedian y redondean a dos decimales: 4.33 es válido."""
        evaluation = self._evaluation(overall_score=4.33)
        QualityMetricValue.objects.create(
            evaluation=evaluation,
            kind=QualityMetricValue.Kind.CHARACTERISTIC,
            code="maintainability",
            score=4.33,
        )

        evaluation.refresh_from_db()
        self.assertAlmostEqual(evaluation.overall_score, 4.33)
        self.assertAlmostEqual(evaluation.values.get(code="maintainability").score, 4.33)

    def test_payload_round_trips_the_full_document(self):
        payload = {
            "metrics": [{"code": "RR", "formula": "obj / (obj + sub)", "operands": {"obj": 4.0}}],
            "findings": [{"code": "Q001", "severity": "minor", "count": 2}],
        }
        evaluation = self._evaluation(payload=payload)

        evaluation.refresh_from_db()
        self.assertEqual(evaluation.payload["metrics"][0]["operands"], {"obj": 4.0})
        self.assertEqual(evaluation.payload["findings"][0]["code"], "Q001")

    def test_a_version_has_a_single_evaluation(self):
        """Una versión tiene una calidad: la de su estado más reciente."""
        self._evaluation()

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                self._evaluation()

    def test_the_same_code_cannot_repeat_within_an_evaluation(self):
        evaluation = self._evaluation()
        QualityMetricValue.objects.create(
            evaluation=evaluation, kind=QualityMetricValue.Kind.METRIC, code="RR", score=3
        )

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                QualityMetricValue.objects.create(
                    evaluation=evaluation,
                    kind=QualityMetricValue.Kind.METRIC,
                    code="RR",
                    score=4,
                )

    def test_the_same_code_can_repeat_across_kinds(self):
        """`kind` discrimina: una medida base y una métrica pueden compartir código."""
        evaluation = self._evaluation()
        QualityMetricValue.objects.create(
            evaluation=evaluation, kind=QualityMetricValue.Kind.BASE, code="classes", raw_value=10
        )
        QualityMetricValue.objects.create(
            evaluation=evaluation, kind=QualityMetricValue.Kind.METRIC, code="classes", score=3
        )

        self.assertEqual(evaluation.values.filter(code="classes").count(), 2)

    def test_deleting_the_version_removes_its_evaluation(self):
        evaluation = self._evaluation()
        QualityMetricValue.objects.create(
            evaluation=evaluation, kind=QualityMetricValue.Kind.METRIC, code="RR", score=3
        )

        self.version.delete()

        self.assertEqual(QualityEvaluation.objects.count(), 0)
        self.assertEqual(QualityMetricValue.objects.count(), 0)

    def test_losing_the_commit_keeps_the_measurement(self):
        """El ancla se pierde, el número no: sigue siendo la calidad de la versión."""
        evaluation = self._evaluation()

        self.commit.delete()

        evaluation.refresh_from_db()
        self.assertIsNone(evaluation.commit)
        self.assertEqual(QualityEvaluation.objects.count(), 1)


class RecordingTests(TestCase):
    """Guardar una evaluación real, la que produce `evaluate_current`."""

    def setUp(self):
        self.owner = User.objects.create_user(username="owner", password="x")
        self.project = project_service.create_project(name="Calidad", owner=self.owner)
        self.version = version_service.get_last_version(self.project)
        self.payload = evaluate_current(owl=FakeOwlGateway())

    def _commit(self, commit_hash="a" * 40):
        return version_service.create_commit(
            self.version, self.owner, commit_hash=commit_hash, ontology_file="pizza.owl"
        )

    def test_stores_every_number_the_calculation_produces(self):
        evaluation = recording.record_completed(commit=self._commit(), payload=self.payload)

        by_kind = {
            kind: evaluation.values.filter(kind=kind).count()
            for kind in QualityMetricValue.Kind.values
        }
        self.assertEqual(by_kind["BASE"], 19)
        self.assertEqual(by_kind["METRIC"], 11)
        self.assertEqual(by_kind["CHARACTERISTIC"], 8)

    def test_descriptive_metrics_keep_their_null_score(self):
        """La razón de ser del modelo nuevo.

        Seis de las once métricas son descriptivas y no se puntúan, y una
        característica no tiene métricas automáticas. El esquema anterior
        (`VersionMetric.numeric_value`, FloatField obligatorio) no podía
        guardarlas sin inventarles un número.
        """
        evaluation = recording.record_completed(commit=self._commit(), payload=self.payload)
        metrics = evaluation.values.filter(kind=QualityMetricValue.Kind.METRIC)
        characteristics = evaluation.values.filter(
            kind=QualityMetricValue.Kind.CHARACTERISTIC
        )

        self.assertEqual(metrics.filter(score__isnull=True).count(), 6)
        self.assertEqual(metrics.filter(score__isnull=False).count(), 5)
        self.assertEqual(characteristics.filter(score__isnull=True).count(), 1)
        self.assertIsNone(characteristics.get(code="quality_in_use").score)

    def test_the_projection_matches_the_payload(self):
        """Los valores son derivados: si dejan de coincidir, mienten."""
        evaluation = recording.record_completed(commit=self._commit(), payload=self.payload)

        for metric in self.payload["metrics"]:
            stored = evaluation.values.get(
                kind=QualityMetricValue.Kind.METRIC, code=metric["code"]
            )
            self.assertEqual(stored.framework, metric["framework"])
            self.assertAlmostEqual(stored.raw_value, metric["raw_value"])
            self.assertEqual(stored.score, metric["score"])

        for code, value in self.payload["base_measurements"].items():
            stored = evaluation.values.get(kind=QualityMetricValue.Kind.BASE, code=code)
            self.assertAlmostEqual(stored.raw_value, value)

    def test_keeps_the_explanation_that_does_not_fit_in_a_column(self):
        evaluation = recording.record_completed(commit=self._commit(), payload=self.payload)

        stored_metric = next(
            item for item in evaluation.payload["metrics"] if item["code"] == "RR"
        )
        self.assertTrue(stored_metric["formula"])
        self.assertTrue(stored_metric["operands"])
        self.assertTrue(stored_metric["interpretation"])
        self.assertEqual(
            {item["code"] for item in evaluation.payload["findings"]},
            {"Q001", "Q002", "Q005"},
        )

    def test_stamps_the_catalogue_version(self):
        evaluation = recording.record_completed(commit=self._commit(), payload=self.payload)

        self.assertEqual(evaluation.calculator_version, CALCULATOR_VERSION)
        self.assertEqual(evaluation.status, QualityEvaluation.Status.COMPLETED)
        self.assertEqual(evaluation.ontology_iri, "http://example.org/test")

    def test_a_failure_is_recorded_without_values(self):
        evaluation = recording.record_failed(
            commit=self._commit(), error="Gateway no disponible"
        )

        self.assertEqual(evaluation.status, QualityEvaluation.Status.FAILED)
        self.assertEqual(evaluation.error, "Gateway no disponible")
        self.assertIsNone(evaluation.overall_score)
        self.assertEqual(evaluation.values.count(), 0)

    def test_recording_again_replaces_instead_of_duplicating(self):
        """Permite recalcular uno que quedó en FAILED, sin borrar a mano."""
        commit = self._commit()
        failed = recording.record_failed(commit=commit, error="Gateway no disponible")

        recovered = recording.record_completed(commit=commit, payload=self.payload)

        self.assertEqual(QualityEvaluation.objects.count(), 1)
        self.assertNotEqual(recovered.pk, failed.pk)
        self.assertEqual(recovered.status, QualityEvaluation.Status.COMPLETED)
        self.assertEqual(recovered.values.count(), 19 + 11 + 8)

    def test_a_new_commit_updates_the_version_instead_of_adding_a_row(self):
        """La versión tiene una sola calidad: la de su último commit."""
        first = self._commit(commit_hash="a" * 40)
        second = self._commit(commit_hash="b" * 40)

        recording.record_completed(commit=first, payload=self.payload)
        recording.record_completed(commit=second, payload=self.payload)

        self.assertEqual(first.label, "v0.1")
        self.assertEqual(second.label, "v0.2")
        self.assertEqual(QualityEvaluation.objects.count(), 1)

        evaluation = self.version.quality_evaluation
        self.assertEqual(evaluation.commit_id, second.pk)
        self.assertEqual(evaluation.values.count(), 19 + 11 + 8)

    def test_each_version_keeps_its_own_measurement(self):
        """Es lo que hace posible comparar v0 con v1."""
        approver = User.objects.create_user(username="ana", password="x")
        project_service.add_member(self.project, approver, versions_approver=True)

        recording.record_completed(commit=self._commit(), payload=self.payload)
        version_service.request_finish_version(self.version.id, requested_by=approver)
        version_service.approve_version_finish(self.version.id, approved_by=approver)

        # Al cerrarse v0 se abre v1 sola; el commit siguiente cae en ella.
        self.version = version_service.get_open_version(self.project)
        recording.record_completed(
            commit=self._commit(commit_hash="b" * 40), payload=self.payload
        )

        self.assertEqual(QualityEvaluation.objects.count(), 2)

        # La consulta que motiva la tabla hija: una métrica a lo largo de las
        # versiones del proyecto, sin tocar el JSON.
        series = QualityMetricValue.objects.filter(
            kind=QualityMetricValue.Kind.METRIC,
            code="DITOnto",
            evaluation__project_version__project=self.project,
        ).order_by("evaluation__project_version__number")
        self.assertEqual(series.count(), 2)


class QualityApiTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user(username="owner", password="x")
        self.outsider = User.objects.create_user(username="outsider", password="x")
        self.project = project_service.create_project(name="Calidad", owner=self.owner)
        self.version = version_service.get_last_version(self.project)

    @patch("quality.views.get_current_ontology_filename", return_value=None)
    @patch("quality.views.os.path.isfile", return_value=True)
    # autospec: el doble respeta la firma real de get_owl(project_id). Sin esto
    # un llamado sin el id pasa el test y falla recien en produccion, que es
    # exactamente como se colo el bug al migrar a una ontologia por proyecto.
    @patch("quality.views.get_owl", autospec=True, return_value=FakeOwlGateway())
    def test_evaluate_returns_transient_explainable_metrics(
        self, gateway_mock, _isfile, _current
    ):
        self.client.force_login(self.owner)

        response = self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={"ontology_file": "universidad.owl"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["ontology_iri"], "http://example.org/test")
        self.assertEqual(payload["ontology_file"], "universidad.owl")
        self.assertTrue(gateway_mock.return_value.loaded_paths[0].endswith("universidad.owl"))
        self.assertEqual(payload["scope"], "explicit_axioms")
        self.assertEqual(len(payload["metrics"]), 11)
        rr = next(item for item in payload["metrics"] if item["code"] == "RR")
        self.assertIn("propiedades_objeto", rr["formula"])
        self.assertIn("object_properties", rr["operands"])
        self.assertEqual(len(payload["characteristics"]), 8)
        quality_in_use = next(
            item for item in payload["characteristics"]
            if item["code"] == "quality_in_use"
        )
        self.assertIsNone(quality_in_use["score"])
        self.assertEqual(quality_in_use["status"], "not_evaluated")

    def _evaluate(self, filename="universidad.owl"):
        return self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={"ontology_file": filename},
            content_type="application/json",
        )

    @patch("quality.views.get_current_ontology_filename", return_value="actual.owl")
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch("quality.views.get_owl", autospec=True, return_value=FakeOwlGateway())
    def test_cannot_switch_ontology_while_someone_is_editing(
        self, gateway_mock, _isfile, _current
    ):
        """Cambiar de ontologia con una edicion en curso pisaria lo que el editor
        tiene en memoria, asi que se corta antes de tocar el gateway."""
        editing.acquire(self.project, self.owner)
        self.client.force_login(self.outsider)
        project_service.add_member(self.project, self.outsider)

        response = self._evaluate("otra.owl")

        self.assertEqual(response.status_code, 409)
        self.assertIn("owner", response.json()["error"])
        self.assertEqual(gateway_mock.return_value.loaded_paths, [])

    @patch("quality.views.get_current_ontology_filename", return_value="actual.owl")
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch("quality.views.get_owl", autospec=True, return_value=FakeOwlGateway())
    def test_the_current_ontology_can_always_be_measured(
        self, gateway_mock, _isfile, _current
    ):
        """Con edicion en curso se puede medir la actual: es lo que permite ver
        la calidad de los cambios que todavia no se guardaron."""
        editing.acquire(self.project, self.owner)
        self.client.force_login(self.owner)

        response = self._evaluate("actual.owl")

        self.assertEqual(response.status_code, 200)

    @patch("quality.views.get_current_ontology_filename", return_value="actual.owl")
    @patch("quality.views.os.path.isfile", return_value=True)
    def test_measuring_the_loaded_ontology_does_not_reload_it(self, _isfile, _current):
        """Recargar descartaria los cambios en memoria del editor."""
        editing.acquire(self.project, self.owner)
        self.client.force_login(self.owner)
        already_loaded = get_project_file_path(self.project.id, "actual.owl")

        with patch(
            "quality.views.get_owl",
            autospec=True,
            return_value=FakeOwlGateway(loaded_path=already_loaded),
        ) as gateway_mock:
            response = self._evaluate("actual.owl")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(gateway_mock.return_value.loaded_paths, [])

    @patch("quality.views.get_current_ontology_filename", return_value="actual.owl")
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch("quality.views.get_owl", autospec=True, return_value=FakeOwlGateway())
    def test_a_stale_lock_does_not_block_selecting_another_ontology(
        self, gateway_mock, _isfile, _current
    ):
        """Un lock vencido no protege a nadie: esa sesion ya se abandono."""
        lock = editing.acquire(self.project, self.owner)[0]
        ProjectEditingLock.objects.filter(pk=lock.pk).update(
            last_heartbeat=timezone.now() - settings.EDITING_LOCK_TTL - timedelta(minutes=1)
        )
        self.client.force_login(self.owner)

        response = self._evaluate("otra.owl")

        self.assertEqual(response.status_code, 200)

    @patch("quality.views.get_current_ontology_filename", return_value="actual.owl")
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch("quality.views.get_owl", autospec=True, return_value=FakeOwlGateway())
    def test_without_editing_lock_any_ontology_can_be_selected(
        self, gateway_mock, _isfile, _current
    ):
        self.client.force_login(self.owner)

        response = self._evaluate("otra.owl")

        self.assertEqual(response.status_code, 200)
        self.assertTrue(gateway_mock.return_value.loaded_paths[0].endswith("otra.owl"))

    def test_outsider_cannot_calculate_quality(self):
        self.client.force_login(self.outsider)

        response = self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={"ontology_file": "universidad.owl"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 403)

    def test_anonymous_user_cannot_trigger_evaluation(self):
        response = self.client.post(reverse("quality-evaluate", args=[self.version.id]))

        self.assertEqual(response.status_code, 401)

    @patch("quality.views.get_current_ontology_filename", return_value=None)
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch(
        "quality.views.get_owl",
        autospec=True,
        side_effect=ConnectionError("gateway apagado"),
    )
    def test_gateway_failure_does_not_persist_partial_results(
        self, _get_owl, _isfile, _current
    ):
        self.client.force_login(self.owner)

        response = self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={"ontology_file": "universidad.owl"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 503)
        error = response.json()["error"]
        self.assertIn("administrador", error)
        # El detalle de la excepción va al registro del servidor, no a la pantalla.
        self.assertNotIn("gateway apagado", error)

    @patch("quality.views.get_current_ontology_filename", return_value=None)
    @patch("quality.views.os.path.isfile", return_value=True)
    @patch("quality.views.get_owl", autospec=True)
    def test_a_file_the_gateway_cannot_open_is_reported_briefly(
        self, get_owl, _isfile, _current
    ):
        # Lo que pasa con un archivo cortado por una caída a mitad de un
        # guardado: la OWL API contesta con cientos de líneas y la ruta del
        # archivo en el servidor, que van al registro y no a la pantalla.
        gateway = FakeOwlGateway()
        gateway.loadOntology = lambda path, folder=None: (
            "ERROR:Problem parsing file:/srv/owl_files/projects/1/universidad.owl"
        )
        get_owl.return_value = gateway
        self.client.force_login(self.owner)

        with self.assertLogs("quality.views", level="WARNING"):
            response = self._evaluate()

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"], UNREADABLE_MESSAGE)

    def test_ontology_file_is_required(self):
        self.client.force_login(self.owner)

        response = self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)

    @patch("quality.views.get_current_ontology_filename", return_value=None)
    @patch("quality.views.os.path.isfile", return_value=False)
    def test_selected_ontology_must_belong_to_project(self, _isfile, _current):
        self.client.force_login(self.owner)

        response = self.client.post(
            reverse("quality-evaluate", args=[self.version.id]),
            data={"ontology_file": "missing.owl"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 400)


class StoredEvaluationApiTests(TestCase):
    """Lectura de lo persistido: el detalle de una version y la lista del proyecto."""

    def setUp(self):
        self.owner = User.objects.create_user(username="owner", password="x")
        self.outsider = User.objects.create_user(username="outsider", password="x")
        self.approver = User.objects.create_user(username="ana", password="x")
        self.project = project_service.create_project(name="Calidad", owner=self.owner)
        project_service.add_member(self.project, self.approver, versions_approver=True)
        self.version = version_service.get_last_version(self.project)
        self.payload = evaluate_current(owl=FakeOwlGateway())

    def _commit(self, version=None, commit_hash="a" * 40):
        return version_service.create_commit(
            version or self.version,
            self.owner,
            commit_hash=commit_hash,
            ontology_file="pizza.owl",
        )

    def _record(self, version=None, commit_hash="a" * 40):
        return recording.record_completed(
            commit=self._commit(version, commit_hash), payload=self.payload
        )

    def test_version_evaluation_returns_the_stored_detail(self):
        self._record()
        self.client.force_login(self.owner)

        response = self.client.get(
            reverse("quality-version-evaluation", args=[self.version.id])
        )

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["version_label"], "v0")
        self.assertEqual(body["commit_label"], "v0.1")
        self.assertEqual(body["ontology_file"], "pizza.owl")
        self.assertEqual(body["status"], QualityEvaluation.Status.COMPLETED)
        self.assertEqual(len(body["evaluation"]["metrics"]), 11)
        self.assertEqual(len(body["evaluation"]["characteristics"]), 8)
        self.assertEqual(body["evaluation"]["project_version_id"], self.version.id)

    def test_a_version_without_metrics_returns_404(self):
        self.client.force_login(self.owner)

        response = self.client.get(
            reverse("quality-version-evaluation", args=[self.version.id])
        )

        self.assertEqual(response.status_code, 404)

    def test_a_failed_evaluation_has_no_detail(self):
        recording.record_failed(commit=self._commit(), error="Gateway no disponible")
        self.client.force_login(self.owner)

        response = self.client.get(
            reverse("quality-version-evaluation", args=[self.version.id])
        )

        body = response.json()
        self.assertEqual(body["status"], QualityEvaluation.Status.FAILED)
        self.assertEqual(body["error"], "Gateway no disponible")
        self.assertIsNone(body["evaluation"])

    def test_project_evaluations_lists_one_line_per_version(self):
        self._record()
        version_service.request_finish_version(self.version.id, requested_by=self.approver)
        version_service.approve_version_finish(self.version.id, approved_by=self.approver)
        self._record(version_service.get_open_version(self.project), commit_hash="b" * 40)
        self.client.force_login(self.owner)

        response = self.client.get(
            reverse("quality-project-evaluations", args=[self.project.id])
        )

        self.assertEqual(response.status_code, 200)
        rows = response.json()["evaluations"]
        self.assertEqual([row["version_label"] for row in rows], ["v0", "v1"])
        self.assertTrue(all(row["overall_score"] is not None for row in rows))

    def test_outsider_cannot_read_stored_metrics(self):
        self._record()
        self.client.force_login(self.outsider)

        detail = self.client.get(
            reverse("quality-version-evaluation", args=[self.version.id])
        )
        listing = self.client.get(
            reverse("quality-project-evaluations", args=[self.project.id])
        )

        self.assertEqual(detail.status_code, 403)
        self.assertEqual(listing.status_code, 403)

    def test_anonymous_user_cannot_read_stored_metrics(self):
        self._record()

        response = self.client.get(
            reverse("quality-version-evaluation", args=[self.version.id])
        )

        self.assertEqual(response.status_code, 401)
