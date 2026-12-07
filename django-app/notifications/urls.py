from django.urls import path

from . import views


urlpatterns = [
    path('', views.notifications_list, name='notifications-list'),
    path('read-all/', views.notifications_mark_all_read, name='notifications-mark-all-read'),
    path('preferences/', views.notification_preferences_view, name='notifications-preferences'),
    path('<int:notification_id>/read/', views.notifications_mark_read, name='notifications-mark-read'),
    path('<int:notification_id>/', views.notifications_delete, name='notifications-delete'),
]
