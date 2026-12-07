from django.urls import path

from . import views

urlpatterns = [
    path(
        'projects/<int:project_id>/history/',
        views.project_history,
        name='audit-project-history',
    ),
    path(
        'projects/<int:project_id>/entity-history/',
        views.entity_history,
        name='audit-entity-history',
    ),
    path(
        'projects/<int:project_id>/history/filters/',
        views.history_filters,
        name='audit-history-filters',
    ),
    path(
        'projects/<int:project_id>/history/export/',
        views.export_history,
        name='audit-history-export',
    ),
    path(
        'projects/<int:project_id>/history/<int:entry_id>/',
        views.history_entry,
        name='audit-history-entry',
    ),
    path(
        'projects/<int:project_id>/history/<int:entry_id>/changes/<int:change_id>/',
        views.change_children,
        name='audit-change-children',
    ),
    path(
        'projects/<int:project_id>/history/<int:entry_id>/justification/',
        views.update_justification,
        name='audit-history-justification',
    ),
]
