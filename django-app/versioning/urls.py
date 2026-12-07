from django.urls import path

from . import views

urlpatterns = [
    path('projects/<int:project_id>/versions/', views.list_versions, name='version-list'),
    path('versions/<int:version_id>/', views.get_version, name='version-detail'),
    path('versions/<int:version_id>/update/', views.update_version, name='version-update'),
    path('versions/<int:version_id>/request-finish/', views.request_finish_version, name='version-request-finish'),
    path('versions/<int:version_id>/approve-finish/', views.approve_version_finish, name='version-approve-finish'),
    path('versions/<int:version_id>/reject-finish/', views.reject_version_finish, name='version-reject-finish'),
    path('versions/<int:version_id>/commits/', views.list_commits, name='commit-list'),
    path(
        'commits/<int:commit_id>/revert/preview/',
        views.preview_revert,
        name='commit-revert-preview',
    ),
    path('commits/<int:commit_id>/revert/', views.revert_to_commit, name='commit-revert'),

    # Modo edición de la ontología (un solo usuario a la vez por proyecto)
    path('projects/<int:project_id>/editing/', views.editing_status, name='editing-status'),
    path('projects/<int:project_id>/editing/acquire/', views.acquire_editing, name='editing-acquire'),
    path('projects/<int:project_id>/editing/heartbeat/', views.editing_heartbeat, name='editing-heartbeat'),
    path('projects/<int:project_id>/editing/leaving/', views.announce_editing_leaving, name='editing-leaving'),
    path('projects/<int:project_id>/editing/release/', views.release_editing, name='editing-release'),
]
