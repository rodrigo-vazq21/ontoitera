from django.urls import path

from . import views

urlpatterns = [
    path('list/', views.list_projects_owner, name='project-list'),
    path('member-of/', views.list_projects_member, name='project-list-member-of'),
    path('pulse/', views.account_pulse, name='account-pulse'),
    path('create/', views.create_project, name='project-create'),
    path('<int:project_id>/', views.get_project, name='project-detail'),
    path('<int:project_id>/update/', views.update_project, name='project-update'),
    path('<int:project_id>/delete/', views.delete_project, name='project-delete'),
    path('<int:project_id>/pulse/', views.project_pulse, name='project-pulse'),
    path('<int:project_id>/members/', views.list_members, name='member-list'),
    path('<int:project_id>/members/add/', views.add_member, name='member-add'),
    path('<int:project_id>/invitations/', views.invite_member, name='project-invitation-create'),
    path('invitations/<int:invitation_id>/cancel/', views.cancel_invitation, name='project-invitation-cancel'),
    path('invitations/<int:invitation_id>/accept/', views.accept_invitation, name='project-invitation-accept'),
    path('invitations/<int:invitation_id>/decline/', views.decline_invitation, name='project-invitation-decline'),
    path('members/<int:member_id>/roles/', views.set_member_roles, name='member-set-roles'),
    path(
        'members/<int:member_id>/versions-approver/',
        views.set_member_versions_approver,
        name='member-set-versions-approver',
    ),
    path('members/<int:member_id>/remove/', views.remove_member, name='member-remove'),
    path('roles/', views.list_roles, name='role-list'),
    path(
        '<int:project_id>/display-preference/',
        views.display_preference,
        name='project-display-preference',
    ),
    path(
        '<int:project_id>/graph-views/',
        views.list_graph_views,
        name='graph-view-list',
    ),
    path(
        '<int:project_id>/graph-views/save/',
        views.save_graph_view,
        name='graph-view-save',
    ),
    path(
        'graph-views/<int:view_id>/content/',
        views.graph_view_content,
        name='graph-view-content',
    ),
    path(
        'graph-views/<int:view_id>/update/',
        views.update_graph_view,
        name='graph-view-update',
    ),
    path(
        'graph-views/<int:view_id>/',
        views.delete_graph_view,
        name='graph-view-delete',
    ),
    path(
        '<int:project_id>/competency-questions/',
        views.list_competency_questions,
        name='competency-question-list',
    ),
    path(
        '<int:project_id>/competency-questions/create/',
        views.create_competency_questions,
        name='competency-question-create',
    ),
    path(
        '<int:project_id>/competency-questions/<int:question_id>/',
        views.competency_question_detail,
        name='competency-question-detail',
    ),
]
