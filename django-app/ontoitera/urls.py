"""
URL configuration for ontoitera project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.0/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""
from django.contrib import admin
from django.urls import include, path
from django.conf import settings
from django.conf.urls.static import static

# El panel lleva el nombre del sistema y no el de Django. Sin enlace a "Ver el
# sitio": un superusuario entra solo al panel y la aplicación lo rechaza.
admin.site.site_header = 'Administración de OntoItera'
admin.site.site_title = 'OntoItera'
admin.site.index_title = 'Panel de administración'
admin.site.site_url = None

urlpatterns = [
    path('api/auth/', include('accounts.urls')),
    path('api/notifications/', include('notifications.urls')),
    path('admin/', admin.site.urls),
    path('api/projects/', include('projects.urls')),
    path('api/versioning/', include('versioning.urls')),
    path('api/quality/', include('quality.urls')),
    path('api/audit/', include('audit.urls')),
    path('api/editor/', include('editor.urls')),
    path('api/enrichment/', include('enrichment.urls')),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
