from django.contrib import admin


from .models import (
    ProjectCommit,
    ProjectEditingLock,
    ProjectVersion,
)


class ReadOnlyAdmin(admin.ModelAdmin):
    """Se puede mirar, no tocar.

    Versiones y commits son consecuencia de acciones hechas desde la
    aplicación: un commit existe como objeto en el repositorio git y una versión
    cerrada tiene su tag anotado. Editarlos a mano desde el admin
    desincronizaría la base del repositorio, que es exactamente lo que se cerró
    del lado de la API.
    """

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


class ProjectCommitInline(admin.TabularInline):
    """Los guardados de una version, dentro de la version.

    Solo lectura: un commit existe en git antes que en la base, y esta fila es
    su registro, no su origen.
    """

    model = ProjectCommit
    extra = 0
    fields = ("label", "commit_hash", "ontology_file", "commit_user", "creation_date")
    readonly_fields = fields
    can_delete = False
    show_change_link = True

    def has_add_permission(self, request, obj=None):
        return False


@admin.register(ProjectVersion)
class ProjectVersionAdmin(ReadOnlyAdmin):
    """Las iteraciones de un proyecto, con sus commits colgando.

    Sirve para ver de un vistazo cual esta abierta y cuales se cerraron.
    """

    list_display = (
        "label",
        "project",
        "is_finished",
        "is_pending_approval",
        "start_date",
        "finish_date",
    )
    list_filter = ("project",)
    search_fields = ("project__name",)
    inlines = [ProjectCommitInline]


@admin.register(ProjectCommit)
class ProjectCommitAdmin(ReadOnlyAdmin):
    """Los guardados sueltos, para buscar uno por hash o por etiqueta."""

    list_display = (
        "label",
        "project_version",
        "commit_hash",
        "ontology_file",
        "commit_user",
        "creation_date",
    )
    list_filter = ("project_version__project",)
    search_fields = ("commit_hash", "label", "commit_description", "ontology_file")


@admin.register(ProjectEditingLock)
class ProjectEditingLockAdmin(admin.ModelAdmin):
    """Este sí se puede borrar a mano, a propósito.

    Si un lock queda trabado por algo inesperado, soltarlo desde acá es la
    salida de emergencia. Borrar la fila libera el modo edición. Lo que no hace
    es tocar el repositorio ni la ontología cargada: si el árbol de trabajo
    quedó sucio, sigue sucio y hay que limpiarlo aparte —salir del modo edición
    desde la aplicación sí descarta las dos cosas—.
    """

    list_display = (
        "project", "user", "acquired_at", "last_heartbeat", "expired",
    )
    list_filter = ("project",)
    readonly_fields = ("acquired_at", "last_heartbeat")

    @admin.display(boolean=True, description="Vencido")
    def expired(self, obj):
        """Si el lock dejo de recibir heartbeats y otro lo puede tomar.

        Args:
            obj: el lock que se esta listando.

        Returns:
            True si esta vencido.
        """
        return obj.is_stale

    def has_add_permission(self, request):
        # Tomar el modo edición es una acción de la aplicación, no del admin.
        return False
