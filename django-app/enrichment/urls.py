from django.urls import path

from . import views

urlpatterns = [
    path('<int:project_id>/runs/', views.runs, name='enrichment-runs'),
    path('<int:project_id>/runs/<int:run_id>/', views.run_detail, name='enrichment-run'),
    path(
        '<int:project_id>/runs/<int:run_id>/apply/',
        views.apply_run,
        name='enrichment-run-apply',
    ),
    path(
        '<int:project_id>/runs/<int:run_id>/retry-conversion/',
        views.retry_conversion,
        name='enrichment-run-retry-conversion',
    ),
    path('<int:project_id>/review/', views.review, name='enrichment-review'),
    path('<int:project_id>/documents/', views.documents, name='enrichment-documents'),
    path(
        '<int:project_id>/documents/<int:document_id>/',
        views.document_detail,
        name='enrichment-document',
    ),
]
