"""Dar de baja una cuenta, o eliminarla como si nunca hubiera existido.

Las dos se hacen solo desde el panel de administración (ver `accounts.admin`):
nadie puede darse de baja a sí mismo. Las dos son irreversibles. Para cortarle
el acceso a alguien un tiempo está el "Activo" de siempre.

**Dar de baja** (`retire_account`) es para una cuenta real cuyo trabajo
importa. Se borran sus proyectos propios, con sus participantes adentro, y la
cuenta queda sin acceso. Conserva su nombre y su email: lo que hizo en
proyectos ajenos se sigue viendo como suyo, "Ana López (Usuario eliminado)", y
nadie puede registrarse con ese email (ver `accounts.retirement`). No se la
borra porque la auditoría muestra una acción sin usuario como hecha por el
sistema, y se perdería quién hizo qué.

**Eliminar por completo** (`erase_account`) es para una cuenta que no
importa. Se borran todos los proyectos donde dejó algún rastro, sean suyos o
no, con todo lo que tienen, y después la cuenta, su auditoría y las
notificaciones que provocó.

En las dos, a quienes pierden un proyecto se les avisa sin nombrar a la cuenta.
"""

from django.apps import apps
from django.contrib.admin.models import LogEntry
from django.contrib.auth import get_user_model
from django.contrib.contenttypes.models import ContentType
from django.db import models
from django.db.models import Q

from audit.models import AuditLog, ProjectHistory
from audit.serializers import display_name, display_name_and_email
from audit.utils import log_delete, record_project_history
from core.entity_types import EntityType
from notifications.models import Notification
from notifications.utils import notify
from projects import utils as projects
from projects.models import Project, ProjectInvitation, ProjectMember

from .models import (
    EmailChange,
    EmailVerification,
    PasswordReset,
    PreferenceGraphView,
    PreferenceProjectDisplay,
    UserPreference,
)
from .retirement import RETIRED_USERNAME_PREFIX
from .sessions import close_user_sessions

# Dónde puede quedar el rastro de alguien en un proyecto: el modelo, el campo
# que apunta a la persona y el camino hasta el proyecto. Un proyecto donde
# aparece en cualquiera de estos lugares se borra al eliminarla por completo,
# aunque ya no sea parte de él.
PROJECT_TRACES = (
    ('projects.Project', 'owner', 'pk'),
    ('projects.ProjectMember', 'user', 'project_id'),
    ('projects.ProjectOntologyFile', 'created_by', 'project_id'),
    ('projects.ProjectOntologyFile', 'deleted_by', 'project_id'),
    ('projects.GraphView', 'owner', 'project_id'),
    ('projects.CompetencyQuestion', 'created_by', 'project_id'),
    ('projects.CompetencyQuestion', 'updated_by', 'project_id'),
    ('audit.ProjectHistory', 'user', 'project_id'),
    ('versioning.ProjectVersion', 'finish_request_user', 'project_id'),
    ('versioning.ProjectVersion', 'finish_approver', 'project_id'),
    ('versioning.ProjectCommit', 'commit_user', 'project_version__project_id'),
    ('enrichment.EnrichmentSession', 'created_by', 'project_id'),
    ('enrichment.EnrichmentRun', 'started_by', 'project_id'),
    ('enrichment.EnrichmentRun', 'applied_by', 'project_id'),
    ('enrichment.CorpusDocument', 'uploaded_by', 'project_id'),
)

# Los demás campos que apuntan a una cuenta no marcan un proyecto: son de la
# persona y se van con ella (preferencias, códigos, notificaciones recibidas,
# invitaciones, el modo edición), o se borran aparte (la auditoría y las
# notificaciones que provocó). Si se agrega un modelo con un campo hacia la
# cuenta, un test obliga a ubicarlo en una de las dos listas.
NOT_PROJECT_TRACES = (
    ('accounts.UserPreference', 'user'),
    ('accounts.EmailVerification', 'user'),
    ('accounts.PasswordReset', 'user'),
    ('accounts.EmailChange', 'user'),
    ('accounts.PreferenceProjectDisplay', 'user'),
    ('accounts.PreferenceGraphView', 'user'),
    ('admin.LogEntry', 'user'),
    ('audit.AuditLog', 'user'),
    ('notifications.Notification', 'recipient'),
    ('notifications.Notification', 'actor'),
    ('notifications.NotificationPreference', 'user'),
    ('projects.ProjectInvitation', 'user'),
    ('projects.ProjectInvitation', 'invited_by'),
    ('versioning.ProjectEditingLock', 'user'),
)

# Las entradas del historial que hablan de alguien sin que esa persona las haya
# hecho: que la sumaron, que le cambiaron los roles, que la quitaron.
HISTORY_KEYS_ABOUT_A_USER = ('member_user_id', 'removed_user_id')


class ScopeChanged(Exception):
    """Se borraría un proyecto que la confirmación no mostró.

    Pasa si la cuenta entra a un proyecto, o crea uno, mientras la
    confirmación está abierta. Hay que volver a mostrarla.
    """


def refusal(users, admin):
    """Por qué no se puede dar de baja o eliminar alguna de esas cuentas.

    Args:
        users: las cuentas elegidas.
        admin: quien lo pide.

    Returns:
        El mensaje, o None si se puede.
    """
    if any(user.pk == admin.pk for user in users):
        return 'No podés dar de baja ni eliminar tu propia cuenta.'
    superusers = [user.get_username() for user in users if user.is_superuser]
    if superusers:
        return (
            'Las cuentas de superusuario no se pueden dar de baja ni eliminar: '
            + ', '.join(superusers)
            + '. Quitales primero ese permiso.'
        )
    return None


def traced_project_ids(user):
    """Los proyectos donde la cuenta dejó algún rastro.

    Args:
        user: la cuenta.

    Returns:
        El conjunto de PKs de proyecto.
    """
    ids = set()
    for label, field, project_path in PROJECT_TRACES:
        model = apps.get_model(label)
        ids.update(model.objects.filter(**{field: user}).values_list(project_path, flat=True))
    about_the_user = Q()
    for key in HISTORY_KEYS_ABOUT_A_USER:
        about_the_user |= Q(**{f'metadata__{key}': user.pk})
    ids.update(ProjectHistory.objects.filter(about_the_user).values_list('project_id', flat=True))
    ids.discard(None)
    return ids


def _project_summary(project, leaving):
    """Lo que la confirmación muestra de un proyecto.

    Args:
        project: el proyecto.
        leaving: las cuentas que se dan de baja o se eliminan en esta tanda.

    Returns:
        Dict con el PK, el nombre, el dueño, los integrantes que lo pierden y
        quién lo está editando, si alguien.
    """
    leaving_ids = {user.pk for user in leaving}
    members = [
        display_name(member.user)
        for member in project.members.select_related('user').order_by('user__username')
        if member.user_id not in leaving_ids
    ]
    lock = getattr(project, 'editing_lock', None)
    editing = None
    if lock is not None and not lock.is_stale and lock.user_id not in leaving_ids:
        editing = display_name(lock.user)
    return {
        'id': project.pk,
        'name': project.name,
        'owner': display_name(project.owner),
        'members': members,
        'editing': editing,
    }


def retirement_plan(user, leaving):
    """Qué pasa si se da de baja la cuenta, para confirmarlo antes.

    Args:
        user: la cuenta.
        leaving: las cuentas que se dan de baja en esta tanda.

    Returns:
        Dict con la cuenta, los proyectos propios que se borran y aquellos de
        los que sale, que se conservan.
    """
    owned = Project.objects.filter(owner=user).select_related('owner').order_by('name')
    joined = (
        Project.objects.filter(members__user=user).exclude(owner=user)
        .select_related('owner').order_by('name')
    )
    return {
        'user': user,
        'label': _account_label(user),
        'deleted_projects': [_project_summary(project, leaving) for project in owned],
        'kept_projects': [project.name for project in joined],
    }


def erasure_plan(user, leaving):
    """Qué pasa si se elimina la cuenta por completo, para confirmarlo antes.

    Args:
        user: la cuenta.
        leaving: las cuentas que se eliminan en esta tanda.

    Returns:
        Dict con la cuenta y todos los proyectos que se borran con ella.
    """
    traced = (
        Project.objects.filter(pk__in=traced_project_ids(user))
        .select_related('owner').order_by('name')
    )
    return {
        'user': user,
        'label': _account_label(user),
        'deleted_projects': [_project_summary(project, leaving) for project in traced],
        'kept_projects': [],
    }


def _account_label(user):
    """Cómo se nombra la cuenta en la confirmación.

    Args:
        user: la cuenta.

    Returns:
        El usuario, con el nombre y el email si los tiene.
    """
    details = [part for part in (user.get_full_name().strip(), user.email) if part]
    if not details:
        return user.get_username()
    return f'{user.get_username()} ({", ".join(details)})'


def _ensure_authorized(projects_to_delete, authorized):
    """Corta si se borraría un proyecto que no se confirmó.

    Args:
        projects_to_delete: los proyectos que se van a borrar.
        authorized: los PKs de proyecto que se confirmó borrar, o None si no
            hay una confirmación de por medio.

    Raises:
        ScopeChanged: si alguno no está entre los confirmados. Que falte
            alguno no importa: se borra menos de lo confirmado.
    """
    if authorized is None:
        return
    if any(project.pk not in authorized for project in projects_to_delete):
        raise ScopeChanged()


def _delete_project(project, leaving):
    """Borra un proyecto, avisándoles a quienes lo pierden.

    El aviso no nombra a la cuenta que se da de baja ni lleva a ningún lado: el
    proyecto ya no existe.

    Args:
        project: el proyecto.
        leaving: las cuentas que se dan de baja o se eliminan en esta tanda, a
            las que no se les avisa.
    """
    leaving_ids = {user.pk for user in leaving}
    for member in project.members.select_related('user'):
        if member.user_id in leaving_ids:
            continue
        notify(
            member.user,
            Notification.Type.DELETED_FROM_PROJECT,
            f'El proyecto "{project.name}" fue eliminado por un administrador del sistema.',
        )
    projects.delete_project(project.pk)


def _retired_username(user):
    """El nombre de usuario que queda en una cuenta dada de baja.

    Args:
        user: la cuenta.

    Returns:
        `eliminado-<id>`, con un sufijo si ya lo usa otra cuenta, creada
        desde el panel o antes de que el registro los rechazara.
    """
    User = get_user_model()
    candidate = f'{RETIRED_USERNAME_PREFIX}{user.pk}'
    suffix = 1
    while User.objects.filter(username=candidate).exclude(pk=user.pk).exists():
        suffix += 1
        candidate = f'{RETIRED_USERNAME_PREFIX}{user.pk}-{suffix}'
    return candidate


def retire_account(user, *, admin, leaving=(), authorized=None):
    """Da de baja una cuenta y conserva lo que hizo en proyectos ajenos.

    Tiene que correr dentro de una transacción.

    Args:
        user: la cuenta.
        admin: quien la da de baja, para la auditoría.
        leaving: todas las cuentas de esta tanda.
        authorized: los PKs de proyecto que se confirmó borrar, o None si no
            hay una confirmación de por medio.

    Returns:
        Los nombres de los proyectos borrados.

    Raises:
        ScopeChanged: si se borraría un proyecto que no se confirmó. No se
            llega a tocar nada.
    """
    leaving = list(leaving) or [user]
    previous_name = display_name(user)
    previous_label = display_name_and_email(user)
    previous_username = user.get_username()

    owned = list(Project.objects.filter(owner=user).order_by('name'))
    _ensure_authorized(owned, authorized)
    deleted = []
    for project in owned:
        deleted.append(project.name)
        _delete_project(project, leaving)

    # Sale del resto, que se conserva. `remove_member` le quita el modo edición
    # si lo tenía, con lo que no hubiera guardado, cuando confirma la
    # transacción: si la baja falla, no pierde nada.
    for member in ProjectMember.objects.filter(user=user).select_related('project'):
        project = member.project
        projects.remove_member(member.pk)
        record_project_history(
            project,
            ProjectHistory.EventType.MEMBER_REMOVED,
            f'Un administrador del sistema quitó a "{previous_name}" del proyecto '
            f'"{project.name}" al dar de baja su cuenta.',
            target_type='ProjectMember',
            metadata={'removed_user_id': user.pk, 'removed_user': previous_label},
        )

    # Lo personal, salvo el nombre y el email. Las invitaciones que mandó
    # siguen valiendo para quien las recibió.
    ProjectInvitation.objects.filter(user=user).delete()
    Notification.objects.filter(recipient=user).delete()
    apps.get_model('notifications.NotificationPreference').objects.filter(user=user).delete()
    for model in (
        UserPreference, PreferenceProjectDisplay, PreferenceGraphView,
        EmailVerification, PasswordReset, EmailChange,
    ):
        model.objects.filter(user=user).delete()
    close_user_sessions(user)

    user.username = _retired_username(user)
    user.is_active = False
    user.is_staff = False
    user.set_unusable_password()
    user.save()
    user.groups.clear()
    user.user_permissions.clear()

    log_delete(
        description=(
            f'Se dio de baja la cuenta "{previous_username}", que pasó a llamarse '
            f'"{user.username}". Se eliminaron {len(deleted)} proyecto(s).'
        ),
        user=admin,
        metadata={
            'user_id': user.pk,
            'previous_username': previous_username,
            'deleted_projects': deleted,
        },
    )
    return deleted


def erase_account(user, *, admin, leaving=(), authorized=None):
    """Elimina una cuenta como si nunca hubiera existido.

    Tiene que correr dentro de una transacción. Lo único que queda es una
    entrada en la auditoría, a nombre de quien la eliminó.

    Args:
        user: la cuenta.
        admin: quien la elimina, para la auditoría.
        leaving: todas las cuentas de esta tanda.
        authorized: los PKs de proyecto que se confirmó borrar, o None si no
            hay una confirmación de por medio.

    Returns:
        Los nombres de los proyectos borrados.

    Raises:
        ScopeChanged: si se borraría un proyecto que no se confirmó. No se
            llega a tocar nada.
    """
    leaving = list(leaving) or [user]
    username = user.get_username()

    traced = list(
        Project.objects.filter(pk__in=traced_project_ids(user)).order_by('name')
    )
    _ensure_authorized(traced, authorized)
    deleted = []
    deleted_ids = []
    for project in traced:
        deleted.append(project.name)
        deleted_ids.append(str(project.pk))
        _delete_project(project, leaving)

    # Lo que no cuelga de un proyecto ni de la cuenta: la auditoría y las
    # notificaciones que la nombran o llevan a lo que se borró. Un intento de
    # entrar fallido no tiene cuenta: se lo reconoce por el texto.
    failed_login = f'Intento de inicio de sesión fallido para el usuario "{username}".'
    AuditLog.objects.filter(
        Q(user=user)
        | Q(user__isnull=True, description=failed_login)
    ).delete()
    Notification.objects.filter(
        Q(actor=user)
        | Q(entity_type=EntityType.PROJECT, entity_id__in=deleted_ids)
        | Q(entity_type=EntityType.USER, entity_id=str(user.pk))
    ).delete()
    LogEntry.objects.filter(
        content_type=ContentType.objects.get_for_model(user),
        object_id=str(user.pk),
    ).delete()
    close_user_sessions(user)
    user.delete()

    log_delete(
        description=(
            f'Se eliminó por completo la cuenta "{username}" y '
            f'{len(deleted)} proyecto(s).'
        ),
        user=admin,
        metadata={'deleted_projects': deleted},
    )
    return deleted


def user_foreign_keys():
    """Todos los campos de la base que apuntan a una cuenta.

    Returns:
        Pares (modelo, campo), como en `PROJECT_TRACES`.
    """
    User = get_user_model()
    found = set()
    for model in apps.get_models():
        for field in model._meta.get_fields():
            if (
                isinstance(field, (models.ForeignKey, models.OneToOneField))
                and field.related_model is User
            ):
                found.add((model._meta.label, field.name))
    return found
