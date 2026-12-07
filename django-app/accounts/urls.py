from django.urls import path

from . import views


urlpatterns = [
    path('csrf/', views.csrf, name='accounts-csrf'),
    path('session/', views.session, name='accounts-session'),
    path('register/', views.register, name='accounts-register'),
    path('verify-email/', views.verify_email, name='accounts-verify-email'),
    path('verify-email/resend/', views.resend_email_verification, name='accounts-resend-email-verification'),
    path('forgot-password/', views.forgot_password, name='accounts-forgot-password'),
    path('reset-password/', views.reset_password, name='accounts-reset-password'),
    path('login/', views.login_view, name='accounts-login'),
    path('logout/', views.logout_view, name='accounts-logout'),
    path('users/', views.search_users, name='accounts-user-search'),
    path('profile/', views.update_profile, name='accounts-profile'),
    path('email-change/', views.email_change, name='accounts-email-change'),
    path('email-change/confirm/', views.confirm_email_change, name='accounts-email-change-confirm'),
    path('profile/image/', views.profile_image, name='accounts-profile-image'),
    path('profile/image/content/', views.profile_image_content, name='accounts-profile-image-content'),
    path('password/', views.change_password, name='accounts-password'),
]
