import logging

from django import forms
from django.contrib import admin, messages
from django.contrib.auth import get_user_model
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import UserChangeForm
from django.db import transaction
from django.template.response import TemplateResponse

from .models import (
    EmailChange,
    EmailVerification,
    PasswordReset,
    PreferenceGraphView,
    PreferenceProjectDisplay,
    UserPreference,
)
from . import removal
from .unique_email import is_email_taken


User = get_user_model()
logger = logging.getLogger(__name__)


class UniqueEmailUserChangeForm(UserChangeForm):
    """El formulario de Django, avisando si el email es de otra cuenta.

    Sin esto el panel choca contra el índice y responde un 500.
    """

    def clean_email(self):
        email = self.cleaned_data.get("email", "")
        if is_email_taken(email, exclude=self.instance):
            raise forms.ValidationError("Ese email ya está registrado en otra cuenta.")
        return email


def _authorized_projects(request):
    """Los proyectos que la confirmación mostró, como volvieron con ella.

    Args:
        request: el pedido que confirma.

    Returns:
        El conjunto de PKs. Vacío si alguno no es un número: así cualquier
        proyecto que se fuera a borrar obliga a confirmar de nuevo.
    """
    try:
        return {int(pk) for pk in request.POST.getlist("authorized_project")}
    except ValueError:
        return set()


admin.site.unregister(User)


@admin.register(User)
class UniqueEmailUserAdmin(UserAdmin):
    """Las cuentas, como las administra Django, con el email sin repetir.

    En lugar del "Eliminar" de Django hay dos acciones, las dos con una
    confirmación que muestra antes qué proyectos se borran (ver
    `accounts.removal`). El de Django no sirve: casi cualquier cuenta tiene algo
    que la protege, como un proyecto propio o un cambio guardado, y no se borra.
    """

    form = UniqueEmailUserChangeForm
    actions = ["retire_accounts", "erase_accounts"]

    def get_actions(self, request):
        actions = super().get_actions(request)
        actions.pop("delete_selected", None)
        return actions

    def has_delete_permission(self, request, obj=None):
        # Sin cuenta es la pregunta de las acciones, que piden este permiso.
        # Con una es la del botón "Eliminar" de su ficha, que no se ofrece.
        if obj is not None:
            return False
        return super().has_delete_permission(request)

    @admin.action(
        description="Dar de baja (conserva lo que hizo en proyectos ajenos)",
        permissions=["delete"],
    )
    def retire_accounts(self, request, queryset):
        return self._remove_accounts(
            request,
            queryset,
            action="retire_accounts",
            title="Dar de baja",
            intro=(
                "Se eliminan sus proyectos propios, con sus participantes. La cuenta "
                "queda sin acceso, pero conserva su nombre y su email: lo que hizo en "
                "otros proyectos se sigue viendo como suyo, y nadie puede registrarse "
                "con ese email."
            ),
            confirm_label="Sí, dar de baja",
            plan=removal.retirement_plan,
            run=removal.retire_account,
            done="Se dio de baja",
        )

    @admin.action(
        description="Eliminar por completo (y todos los proyectos donde participó)",
        permissions=["delete"],
    )
    def erase_accounts(self, request, queryset):
        return self._remove_accounts(
            request,
            queryset,
            action="erase_accounts",
            title="Eliminar por completo",
            intro=(
                "Se eliminan la cuenta, todo lo que hizo y todos los proyectos donde "
                "dejó algún rastro, aunque no sean suyos y aunque ya no participe."
            ),
            confirm_label="Sí, eliminar por completo",
            plan=removal.erasure_plan,
            run=removal.erase_account,
            done="Se eliminó por completo",
        )

    def _remove_accounts(self, request, queryset, *, action, title, intro,
                         confirm_label, plan, run, done):
        """Muestra qué se borra y, una vez confirmado, lo hace.

        Args:
            request: el pedido del panel.
            queryset: las cuentas elegidas.
            action: el nombre de la acción, para volver a mandarla al confirmar.
            title: el título de la confirmación.
            intro: qué hace, en una frase.
            confirm_label: el texto del botón de confirmar.
            plan: la función que dice qué se borra de una cuenta.
            run: la función que lo hace.
            done: el principio del mensaje de éxito.

        Returns:
            La confirmación, o None para volver al listado.
        """
        users = list(queryset.order_by("username"))
        refused = removal.refusal(users, request.user)
        if refused:
            self.message_user(request, refused, messages.ERROR)
            return None

        def confirmation():
            # Las cuentas se vuelven a leer: una baja revertida deja cambiado
            # el nombre de usuario en el objeto, aunque no en la base.
            fresh = list(queryset.order_by("username"))
            plans = [plan(user, fresh) for user in fresh]
            context = {
                **self.admin_site.each_context(request),
                "opts": self.model._meta,
                "title": title,
                "intro": intro,
                "confirm_label": confirm_label,
                "action": action,
                "users": fresh,
                "plans": plans,
                # Viajan con la confirmación: es lo único que se puede borrar.
                "authorized": sorted({
                    project["id"]
                    for account in plans
                    for project in account["deleted_projects"]
                }),
            }
            return TemplateResponse(
                request, "admin/auth/user/account_removal.html", context,
            )

        if request.POST.get("post") != "yes":
            return confirmation()

        authorized = _authorized_projects(request)
        names = ", ".join(user.get_username() for user in users)
        try:
            with transaction.atomic():
                deleted = []
                for user in users:
                    deleted += run(
                        user, admin=request.user, leaving=users, authorized=authorized,
                    )
        except removal.ScopeChanged:
            self.message_user(
                request,
                "Desde que se mostró la confirmación cambiaron los proyectos que se "
                "eliminan. No se hizo nada: revisalos y volvé a confirmar.",
                messages.WARNING,
            )
            return confirmation()
        except Exception:
            logger.exception("No se pudo terminar: %s", title)
            self.message_user(
                request,
                "No se pudo terminar y no se cambió nada. Si el problema persiste, "
                "revisá el registro del servidor.",
                messages.ERROR,
            )
            return None

        self.message_user(
            request,
            f"{done}: {names}. Se eliminaron {len(set(deleted))} proyecto(s).",
            messages.SUCCESS,
        )
        return None


@admin.register(EmailVerification)
class EmailVerificationAdmin(admin.ModelAdmin):
    list_display = ("user", "expires_at", "resend_available_at", "failed_attempts")
    search_fields = ("user__username", "user__email")
    readonly_fields = ("code_hash", "created_at")


@admin.register(PasswordReset)
class PasswordResetAdmin(admin.ModelAdmin):
    list_display = ("user", "expires_at", "failed_attempts", "sent_count", "sent_window_started_at")
    search_fields = ("user__username", "user__email")
    readonly_fields = ("code_hash", "created_at")


@admin.register(EmailChange)
class EmailChangeAdmin(admin.ModelAdmin):
    list_display = ("user", "new_email", "expires_at", "failed_attempts", "sent_count")
    search_fields = ("user__username", "user__email", "new_email")
    readonly_fields = ("code_hash", "created_at")


@admin.register(UserPreference)
class UserPreferenceAdmin(admin.ModelAdmin):
    list_display = (
        "user", "language", "text_size", "theme",
        "email_notifications_enabled", "has_profile_image",
    )
    list_filter = ("language", "text_size", "theme", "email_notifications_enabled")
    search_fields = ("user__username", "user__email")

    @admin.display(boolean=True, description="foto de perfil")
    def has_profile_image(self, preference):
        return bool(preference.profile_image_data)


@admin.register(PreferenceProjectDisplay)
class PreferenceProjectDisplayAdmin(admin.ModelAdmin):
    """Con qué nombre ve cada persona las entidades de un proyecto.

    Editable: es una preferencia de pantalla. Borrar una fila devuelve a esa
    persona al nombre corto, que es el comportamiento por defecto.
    """

    list_display = ("user", "project", "render_mode")
    list_filter = ("render_mode", "project")
    search_fields = ("user__username", "project__name")
    ordering = ("project", "user")

    def get_queryset(self, request):
        """El listado con el usuario y el proyecto ya cargados.

        Args:
            request: pedido del admin.

        Returns:
            El QuerySet, sin una consulta por fila para resolver las columnas.
        """
        return super().get_queryset(request).select_related("user", "project")


@admin.register(PreferenceGraphView)
class PreferenceGraphViewAdmin(admin.ModelAdmin):
    """Qué vista de grafo abre cada persona al entrar a una ontología.

    Es donde se responde "¿por qué a esta persona se le abre este recorte?":
    la marca no vive en la vista sino acá, porque es de cada uno.

    Editable, y borrar una fila solo hace que esa persona vuelva a entrar por
    las clases raíz.
    """

    list_display = ("user", "project", "ontology", "view")
    list_filter = ("project",)
    search_fields = ("user__username", "view__name", "project__name")
    ordering = ("project", "user")

    def get_queryset(self, request):
        """El listado con el usuario, el proyecto y la vista ya cargados.

        Args:
            request: pedido del admin.

        Returns:
            El QuerySet, sin una consulta por fila para resolver las columnas.
        """
        return super().get_queryset(request).select_related("user", "project", "view", "ontology")
