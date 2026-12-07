from django.contrib import admin

from .models import AuditLog, ProjectHistory, ProjectCommitChange


# ---------------------------------------------------------------------------
# Inline: cambios de un commit mostrados dentro del formulario del historial
# ---------------------------------------------------------------------------

class ProjectCommitChangeInline(admin.TabularInline):
    """Los axiomas que movio un commit, dentro de su entrada de historial.

    Solo lectura: es el registro de lo que le paso al archivo, no una lista
    editable.
    """

    model = ProjectCommitChange
    extra = 0
    # Los registros de auditoría no deben modificarse desde el admin
    readonly_fields = ('change_type', 'entity_type', 'entity_name', 'canonical_axiom', 'value')
    can_delete = False

    def has_add_permission(self, request, obj=None):
        return False


# ---------------------------------------------------------------------------
# AuditLog
# ---------------------------------------------------------------------------

@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    """El registro forense del sistema: accesos, altas, bajas.

    Es distinto del historial de proyecto, que es lo que ve el usuario en la
    pantalla de auditoria. Este no tiene clave foranea al proyecto, asi que
    sobrevive a su borrado, y es donde queda el rastro de lo que ya no existe.
    """

    # Columnas visibles en el listado
    list_display = ('timestamp', 'user', 'action', 'description')
    # Filtros laterales para acotar resultados rápidamente
    list_filter = ('action', 'timestamp')
    # Búsqueda por texto libre
    search_fields = ('user__username', 'description')
    # Todos los campos son solo lectura; la auditoría no se edita manualmente
    readonly_fields = ('user', 'timestamp', 'action', 'description', 'metadata')
    ordering = ('-timestamp',)

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


# ---------------------------------------------------------------------------
# ProjectHistory
# ---------------------------------------------------------------------------

@admin.register(ProjectHistory)
class ProjectHistoryAdmin(admin.ModelAdmin):
    """El historial de un proyecto, con los cambios de cada commit colgando.

    Es la misma informacion que muestra la pantalla de auditoria; aca sirve para
    diagnosticar, con los campos crudos a la vista.
    """

    list_display = ('project_commit', 'user', 'recorded_at', 'message')
    list_filter = ('recorded_at',)
    search_fields = (
        'project_commit__commit_hash', 'project_commit__label',
        'user__username', 'message', 'justification',
    )
    readonly_fields = (
        'project_commit', 'project',
        'user', 'recorded_at', 'message', 'justification',
    )
    ordering = ('-recorded_at',)
    # Muestra los cambios del commit directamente en la misma página, si existen
    inlines = [ProjectCommitChangeInline]

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


# ---------------------------------------------------------------------------
# ProjectCommitChange (acceso directo, sin inline)
# ---------------------------------------------------------------------------

@admin.register(ProjectCommitChange)
class ProjectCommitChangeAdmin(admin.ModelAdmin):
    """Los cambios de axiomas sueltos, para seguir una entidad en el tiempo.

    Verlos dentro de su commit es la vista normal; esta sirve para buscar todo
    lo que le paso a una misma IRI a lo largo de varios commits.
    """

    list_display = ('project_history', 'change_type', 'entity_type', 'entity_name')
    list_filter = ('change_type', 'entity_type')
    search_fields = (
        'entity_name', 'entity_type', 'project_history__project_commit__commit_hash',
    )
    readonly_fields = (
        'project_history', 'change_type', 'entity_type', 'entity_name',
        'canonical_axiom', 'value',
    )
    ordering = ('project_history', 'id')

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


