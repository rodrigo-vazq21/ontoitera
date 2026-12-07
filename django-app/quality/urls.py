from django.urls import path

from . import views

urlpatterns = [
    path("versions/<int:version_id>/evaluate/", views.evaluate, name="quality-evaluate"),
    path(
        "versions/<int:version_id>/evaluation/",
        views.version_evaluation,
        name="quality-version-evaluation",
    ),
    path(
        "projects/<int:project_id>/evaluations/",
        views.project_evaluations,
        name="quality-project-evaluations",
    ),
]
