from django.contrib import admin

from . import utils as svc
from .models import (
    CompetencyQuestion,
    GraphView,
    Project,
    ProjectInvitation,
    ProjectMember,
    ProjectOntologyFile,
    ProjectPermission,
    Role,
)


@admin.register(ProjectInvitation)
class ProjectInvitationAdmin(admin.ModelAdmin):
    list_display = ("user", "project", "invited_by", "status", "created_at")
    list_filter = ("status",)
    search_fields = ("user__username", "project__name", "invited_by__username")


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    """Los proyectos, que desde acá se pueden crear igual que desde la app.

    Crear uno por el admin pasa por `ensure_project_workspace`, así que queda
    con su versión inicial y su repositorio como cualquier otro.
    """

    list_display = ("name", "owner", "creation_date")
    # `owner` no puede quedar vacío: es quien queda como administrador del
    # proyecto y como autor del commit inicial del repositorio. Al ser una FK
    # no nulable el formulario ya lo exige, se explicita para que se vea.
    fields = ("name", "owner", "description")

    def save_model(self, request, obj, form, change):
        """Guarda el proyecto y lo deja en condiciones de trabajar.

        Args:
            request: pedido del admin.
            obj: el proyecto.
            form: el formulario del admin.
            change: True si es una edición, False si es un alta.
        """
        super().save_model(request, obj, form, change)
        if not change:
            # El alta desde el admin no pasa por svc.create_project, así que
            # la membresía admin, la versión inicial y el repositorio git se
            # garantizan acá.
            svc.ensure_owner_is_admin_member(obj)
            svc.ensure_project_workspace(obj)


@admin.register(ProjectMember)
class ProjectMemberAdmin(admin.ModelAdmin):
    """Quién participa de qué proyecto y con qué roles."""

    list_display = ("user", "project", "versions_approver", "join_date")
    filter_horizontal = ("roles",)  # widget de doble lista para elegir varios roles


@admin.register(Role)
class RoleAdmin(admin.ModelAdmin):
    """Los roles y los permisos que agrupa cada uno.

    Se siembran solos después de cada migración, así que editarlos acá dura
    hasta la próxima: lo permanente se cambia en `roles_and_permissions.py`.
    """

    list_display = ("code", "name", "description")
    filter_horizontal = ("permissions",)  # widget de doble lista para elegir varios permisos


@admin.register(ProjectPermission)
class ProjectPermissionAdmin(admin.ModelAdmin):
    """El catálogo de permisos, sembrado junto con los roles."""

    # Catálogo fijo definido en código: no se administra desde el admin.
    list_display = ("code", "name")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(GraphView)
class GraphViewAdmin(admin.ModelAdmin):
    """Los recortes guardados de la vista de grafo.

    Editable a propósito: una vista es una preferencia de pantalla, no un
    registro de lo que pasó. Corregirle el nombre o cambiar con quién se
    comparte desde acá no rompe nada — a lo sumo alguien abre otro recorte.

    Sirve sobre todo para diagnosticar: los nodos son las IRIs que estaban en el
    lienzo, y ahí se ve por qué una vista abre lo que abre.
    """

    list_display = ("name", "project", "ontology", "is_public", "owner", "updated_at")
    list_filter = ("is_public", "project")
    search_fields = ("name", "description", "project__name", "ontology__filename")
    readonly_fields = ("created_at", "updated_at")
    ordering = ("project", "name")

    def get_queryset(self, request):
        """El listado con el proyecto, la ontología y el dueño ya cargados.

        Args:
            request: pedido del admin.

        Returns:
            El QuerySet, sin una consulta por fila para resolver las columnas.
        """
        return super().get_queryset(request).select_related("project", "ontology", "owner")


@admin.register(ProjectOntologyFile)
class ProjectOntologyFileAdmin(admin.ModelAdmin):
    """Las ontologías de cada proyecto, también las eliminadas.

    De solo lectura: crear, renombrar y eliminar pasan por la aplicación, que
    además mueve el archivo en el repositorio y deja el guardado en la
    auditoría. Cambiarlas desde acá dejaría la base contando otra historia que
    git.
    """

    list_display = ("filename", "project", "created_by", "created_at", "deleted_at")
    list_filter = ("project",)
    search_fields = ("filename", "project__name")
    readonly_fields = ("project", "filename", "created_at", "created_by", "deleted_at", "deleted_by")
    ordering = ("project", "filename")

    def has_add_permission(self, request):
        """Ninguna se crea desde el panel.

        Args:
            request: pedido del admin.

        Returns:
            False.
        """
        return False

    def has_delete_permission(self, request, obj=None):
        """Ninguna se borra desde el panel.

        Args:
            request: pedido del admin.
            obj: la ontología, o None en el listado.

        Returns:
            False.
        """
        return False


@admin.register(CompetencyQuestion)
class CompetencyQuestionAdmin(admin.ModelAdmin):
    """Las preguntas de competencia de cada proyecto."""

    list_display = ("text", "project", "position", "created_by", "updated_at")
    list_filter = ("project",)
    search_fields = ("text",)
