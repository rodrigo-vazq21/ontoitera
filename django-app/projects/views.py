import functools
import hashlib
import json
import re

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Max
from django.http import HttpResponseNotModified, JsonResponse
from django.views.decorators.http import require_GET, require_POST, require_http_methods
from django.utils import timezone

from audit.models import ProjectHistory
from audit.serializers import display_name, display_name_and_email
from audit.utils import log_delete, record_project_history
from django.contrib.auth import get_user_model

from core.entity_types import EntityType
from editor import utils as owl_utils
from notifications.models import Notification
from notifications.utils import notify, unread_count
from ontoitera.owl_gateway import peek_reasoner_stamp, peek_revision, unavailable_response
from quality.models import QualityEvaluation
from versioning import editing
from versioning.utils import get_open_version

from . import utils as svc
from accounts.models import PreferenceProjectDisplay
from accounts.profile_images import profile_image_url

from .models import (
    CompetencyQuestion, GraphView, Project, ProjectInvitation, ProjectMember,
    ProjectOntologyFile, ProjectPermission, Role,
)

User = get_user_model()


def api_login_required(view_func):
    """Exige sesión, respondiendo 401 en JSON en vez de redirigir.

    El `@login_required` de Django manda a una pantalla de login, que acá no
    existe: el cliente espera JSON y sabe qué hacer con un 401.

    Args:
        view_func: la vista a proteger.

    Returns:
        La vista envuelta.
    """
    @functools.wraps(view_func)
    def wrapper(request, *args, **kwargs):
        if not request.user.is_authenticated:
            return JsonResponse({'error': 'No autenticado'}, status=401)
        return view_func(request, *args, **kwargs)

    return wrapper


def _json_body(request):
    """El cuerpo del pedido interpretado como JSON.

    Args:
        request: pedido HTTP.

    Returns:
        El dict del cuerpo, `{}` si vino vacío, o None si no es JSON válido.
    """
    try:
        return json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return None


def _project_payload(project):
    """Un proyecto con la forma que espera el cliente, con sus miembros.

    Args:
        project: proyecto a serializar, idealmente traído con sus miembros y
            roles ya cargados.

    Returns:
        Dict listo para JSON.
    """
    return {
        'id': project.id,
        'name': project.name,
        'description': project.description,
        'owner_id': project.owner_id,
        'owner_username': project.owner.get_username(),
        'creation_date': project.creation_date.isoformat(),
        # Se incluyen los miembros para que el listado pueda dibujar el stack
        # de integrantes de cada tarjeta sin un pedido HTTP extra por proyecto.
        'members': [_member_payload(member) for member in project.members.all()],
    }


def _member_payload(member):
    """Una membresía con la forma que espera el cliente.

    Lleva los roles y si puede aprobar versiones, que es con lo que la
    interfaz decide qué botones mostrarle a esa persona.

    Args:
        member: la membresía a serializar.

    Returns:
        Dict listo para JSON.
    """
    return {
        'id': member.id,
        'project_id': member.project_id,
        'user_id': member.user_id,
        'username': member.user.get_username(),
        'full_name': member.user.get_full_name(),
        'profile_image_url': profile_image_url(member.user),
        # `.all()` y no `values_list`: así aprovecha los roles que la consulta
        # ya trajo con `prefetch_related`. `values_list` ignora lo precargado y
        # haría una consulta por cada miembro de cada proyecto.
        'roles': [role.code for role in member.roles.all()],
        'versions_approver': member.versions_approver,
        'join_date': member.join_date.isoformat(),
    }


def _role_payload(role):
    """Un rol con sus permisos, con la forma que espera el cliente.

    Args:
        role: el rol a serializar.

    Returns:
        Dict listo para JSON.
    """
    return {
        'id': role.id,
        'code': role.code,
        'name': role.name,
        'description': role.description,
        'permissions': list(role.permissions.values_list('code', flat=True)),
    }


def _parse_members(raw_members):
    """Convierte los participantes del pedido en datos usables, validándolos.

    Se valida acá y no al crear porque un id inexistente o un rol inventado
    tienen que cortar antes de tocar la base.

    Quien crea el proyecto puede venir en la lista: es como elige sus propios
    roles. Se valida igual que los demás; el de administrador lo tiene siempre.

    Args:
        raw_members: la lista tal como llegó del cliente.

    Returns:
        `(members, None)` si está todo bien, o `(None, respuesta_error)`. El
        error se arma acá y no en el servicio para poder distinguir el código:
        404 si el usuario no existe, 400 si el rol es inválido.
    """
    if not isinstance(raw_members, list):
        return None, JsonResponse({'error': "'members' debe ser una lista"}, status=400)

    valid_role_codes = set(Role.objects.values_list('code', flat=True))
    members = []
    seen_user_ids = set()

    for entry in raw_members:
        if not isinstance(entry, dict):
            return None, JsonResponse(
                {'error': 'Cada participante debe ser un objeto'}, status=400,
            )

        user_id = entry.get('user_id')
        if user_id in seen_user_ids:
            return None, JsonResponse(
                {'error': 'Hay un participante repetido en la lista'}, status=400,
            )

        try:
            user = User.objects.get(pk=user_id, is_active=True)
        except (User.DoesNotExist, TypeError, ValueError):
            return None, JsonResponse(
                {'error': f'Usuario no encontrado: {user_id}'}, status=404,
            )

        seen_user_ids.add(user_id)

        role_codes = entry.get('role_codes', [])
        if not isinstance(role_codes, list):
            return None, JsonResponse(
                {'error': "'role_codes' debe ser una lista"}, status=400,
            )

        invalid = [code for code in role_codes if code not in valid_role_codes]
        if invalid:
            return None, JsonResponse({'error': f'Rol invalido: {invalid[0]}'}, status=400)

        members.append({
            'user': user,
            'role_codes': role_codes,
            'versions_approver': bool(entry.get('versions_approver', False)),
        })

    return members, None


def _require_project_permission(request, project, permission_code):
    """Exige que quien pide tenga ese permiso en ese proyecto.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto sobre el que se actúa.
        permission_code: el permiso necesario, por ejemplo `MANAGE_MEMBERS`.

    Returns:
        None si puede, o un JsonResponse 403 si no.
    """
    member = svc.get_project_member(project, request.user)
    if member is None or not member.has_permission(permission_code):
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    return None


def _notify_project_event(*, recipient, actor, notification_type, message, project, metadata=None):
    """Avisa a alguien de algo que pasó en un proyecto.

    Envuelve a `notify` fijando la referencia a la entidad, para que la
    notificación lleve al proyecto correcto al hacer clic.

    Args:
        recipient: a quién se le avisa.
        actor: quién lo provocó.
        notification_type: valor de `Notification.Type`.
        message: el texto que se le muestra.
        project: proyecto al que se refiere.
        metadata: datos sueltos que la pantalla quiera mostrar.

    Omite las auto-notificaciones (cuando el actor es el propio destinatario,
    ej. alguien que edita sus propios roles) para evitar ruido.
    """
    if recipient == actor:
        return
    notify(
        recipient=recipient,
        actor=actor,
        notification_type=notification_type,
        message=message,
        entity_type=EntityType.PROJECT,
        entity_id=project.id,
        metadata=metadata,
    )


def _invitation_payload(invitation):
    """Forma pública de una invitación pendiente para quien gestiona el proyecto."""
    return {
        'id': invitation.id,
        'project_id': invitation.project_id,
        'project_name': invitation.project.name,
        'user_id': invitation.user_id,
        'username': invitation.user.get_username(),
        'full_name': invitation.user.get_full_name(),
        'profile_image_url': profile_image_url(invitation.user),
        'role_codes': invitation.role_codes,
        'versions_approver': invitation.versions_approver,
        'status': invitation.status,
    }


def _locked_pending_invitation(invitation_id, **filters):
    """Una invitación que sigue pendiente, bloqueada hasta que termine la transacción.

    Aceptar, rechazar y cancelar compiten por la misma invitación. Sin el
    bloqueo, cancelar mientras la persona acepta decía que se canceló y la
    dejaba como miembro igual. Con él, la segunda en llegar espera, y encuentra
    que ya no está pendiente.

    Args:
        invitation_id: la invitación.
        **filters: qué más tiene que cumplir, como ser de quien responde.

    Returns:
        La invitación, con su proyecto, su destinatario y quien la envió.

    Raises:
        ProjectInvitation.DoesNotExist: si no existe, no cumple o ya se resolvió.
    """
    return (
        ProjectInvitation.objects
        # Solo su fila: las que trae `select_related` no se bloquean.
        .select_for_update(of=('self',))
        .select_related('project', 'user', 'invited_by')
        .get(pk=invitation_id, status=ProjectInvitation.Status.PENDING, **filters)
    )


def _validated_invitation_roles(raw_codes):
    if not isinstance(raw_codes, list):
        raise ValidationError("'role_codes' debe ser una lista")
    valid = set(Role.objects.values_list('code', flat=True))
    invalid = [code for code in raw_codes if code not in valid]
    if invalid:
        raise ValidationError(f'Rol inválido: {invalid[0]}')
    return list(dict.fromkeys(raw_codes))


# Project

@require_GET
@api_login_required
def list_projects_owner(request):
    """GET /projects/owner/ — los proyectos que el usuario creó.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `projects`. 401 sin sesión.
    """
    projects = svc.list_projects(owner=request.user)
    return JsonResponse({'projects': [_project_payload(p) for p in projects]})

@require_GET
@api_login_required
def list_projects_member(request):
    """GET /projects/member/ — los proyectos en los que el usuario participa.

    Incluye los propios, porque el dueño también es miembro.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `projects`. 401 sin sesión.
    """
    projects = svc.list_member_projects(request.user)
    return JsonResponse({'projects': [_project_payload(p) for p in projects]})

@require_POST
@api_login_required
def create_project(request):
    """POST /projects/ — crea un proyecto con quien lo pide como dueño.

    El proyecto y sus miembros se crean en una sola transacción, así que un
    participante inválido no deja un proyecto a medio armar.

    Args:
        request: pedido con `name`, `description` opcional, y `members`
            opcional: la lista que arma la pantalla de creación, cada uno con
            sus roles y si puede aprobar versiones. Puede incluir a quien
            crea, con los roles que se eligió además del de administrador.

    Returns:
        JSON con el proyecto creado, ya con su versión inicial. 400 si falta el
        nombre o si algún participante no es válido; 404 si alguno no existe.
    """
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    name = body.get('name', '').strip()
    if not name:
        return JsonResponse({'error': 'El nombre es obligatorio'}, status=400)

    members, members_error = _parse_members(body.get('members', []))
    if members_error is not None:
        return members_error

    invite_members = bool(body.get('invite_members', False))
    direct_members = (
        [entry for entry in members if entry['user'] == request.user]
        if invite_members
        else members
    )
    try:
        with transaction.atomic():
            project = svc.create_project(
                name=name,
                owner=request.user,
                description=body.get('description', ''),
                members=direct_members,
            )
            invitations = [
                ProjectInvitation.objects.create(
                    project=project,
                    user=entry['user'],
                    invited_by=request.user,
                    role_codes=entry['role_codes'],
                    versions_approver=entry['versions_approver'],
                )
                for entry in members
                if invite_members and entry['user'] != request.user
            ]
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    # Registra el evento en el historial del proyecto
    record_project_history(
        project,
        ProjectHistory.EventType.PROJECT_CREATED,
        message=(
            f'El usuario "{display_name(request.user)}" creó el proyecto '
            f'"{project.name}" e inició la versión v0.'
        ),
        user=request.user,
        metadata={
            'name': project.name,
            'description': project.description,
            'initial_version': 'v0',
        },
    )
    # Se notifica recién acá: si la transacción hubiera fallado no habría que
    # avisarle a nadie que lo sumaron a un proyecto que no existe. A quien lo
    # creó no: viene en la lista solo si eligió sus roles.
    for entry in direct_members:
        if entry['user'] == request.user:
            continue
        _notify_project_event(
            recipient=entry['user'],
            actor=request.user,
            notification_type=Notification.Type.ADDED_TO_PROJECT,
            message=f'Te agregaron al proyecto "{project.name}".',
            project=project,
        )
    for invitation in invitations:
        _notify_project_event(
            recipient=invitation.user,
            actor=request.user,
            notification_type=Notification.Type.PROJECT_INVITATION,
            message=(
                f'{display_name(request.user)} te invitó al proyecto "{project.name}".'
            ),
            project=project,
            metadata={'invitation_id': invitation.id},
        )

    return JsonResponse(_project_payload(project), status=201)


@require_GET
@api_login_required
def get_project(request, project_id):
    """GET /projects/<id>/ — el detalle de un proyecto.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con el proyecto. 404 si no existe, 403 si quien pide no participa.
    """
    try:
        project = svc.get_project_with_members(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    if not ProjectMember.objects.filter(project=project, user=request.user).exists():
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    return JsonResponse(_project_payload(project))


@require_http_methods(['PATCH'])
@api_login_required
def update_project(request, project_id):
    """PATCH /projects/<id>/ — cambia nombre o descripción.

    Los cambios quedan en el historial con los valores anteriores y los nuevos,
    para poder ver después qué se modificó.

    Args:
        request: pedido con `name` y/o `description`.
        project_id: PK del proyecto.

    Returns:
        JSON con el proyecto actualizado. 404, 403 sin permiso, 400 si algún
        valor no es válido.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_permission(request, project, 'MANAGE_PROJECT')
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    allowed_fields = {'name', 'description'}
    fields = {k: v for k, v in body.items() if k in allowed_fields}

    # Captura los valores previos antes de aplicar los cambios
    previous_values = {field: getattr(project, field) for field in fields}

    try:
        project = svc.update_project(project_id, **fields)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    if fields:
        # Registra el evento en el historial del proyecto
        record_project_history(
            project,
            ProjectHistory.EventType.PROJECT_UPDATED,
            message=f'El usuario "{display_name(request.user)}" actualizó el proyecto "{project.name}".',
            user=request.user,
            metadata={
                'previous': previous_values,
                'new': fields,
            },
        )

    return JsonResponse(_project_payload(project))


@require_http_methods(['DELETE'])
@api_login_required
def delete_project(request, project_id):
    """DELETE /projects/<id>/ — borra un proyecto y sus ontologías.

    Solo lo puede borrar su dueño, y únicamente cuando no queden otros
    participantes: hay que vaciar el equipo antes, para que nadie pierda acceso
    de golpe sin haber sido quitado explícitamente.

    El rastro queda en el registro forense, que no tiene clave foránea al
    proyecto y por eso sobrevive a su borrado.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con `ok`. 404 si no existe, 403 si quien pide no es el dueño, 409
        si todavía quedan participantes.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    if project.owner_id != request.user.id:
        return JsonResponse({'error': 'Solo el dueño puede eliminar el proyecto'}, status=403)

    # El dueño siempre es miembro; cualquier otra membresía es un participante
    # que debe quitarse antes de poder eliminar el proyecto.
    if ProjectMember.objects.filter(project=project).exclude(user=project.owner).exists():
        return JsonResponse(
            {'error': 'No se puede eliminar un proyecto con participantes. '
                      'Quita a los demas integrantes antes de eliminarlo.'},
            status=400,
        )

    # A AuditLog y no a ProjectHistory: este último tiene CASCADE hacia Project,
    # así que la entrada del borrado se borraría junto con lo que documenta.
    log_delete(
        description=f'Se eliminó el proyecto "{project.name}".',
        user=request.user,
        metadata={'project_id': project.id, 'project_name': project.name},
    )
    svc.delete_project(project_id)

    return JsonResponse({'deleted': True})


# ProjectMember

@require_GET
@api_login_required
def list_members(request, project_id):
    """GET /projects/<id>/members/ — quiénes participan del proyecto.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con `members`. 404 si no existe, 403 si quien pide no participa.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    members = svc.list_members(project)
    return JsonResponse({'members': [_member_payload(m) for m in members]})


@require_POST
@api_login_required
def add_member(request, project_id):
    """POST /projects/<id>/members/ — suma a alguien al proyecto.

    Le avisa a la persona agregada, y deja el evento en el historial.

    Args:
        request: pedido con `user_id`, `role_codes` y `versions_approver`.
        project_id: PK del proyecto.

    Returns:
        JSON con la membresía creada. 403 sin permiso, 400 si el usuario no
        existe o ya participa.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_permission(request, project, 'MANAGE_PARTICIPANTS')
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    user_id = body.get('user_id')
    try:
        user = User.objects.get(pk=user_id)
    except (User.DoesNotExist, TypeError, ValueError):
        return JsonResponse({'error': 'Usuario no encontrado'}, status=404)

    try:
        member = svc.add_member(
            project,
            user,
            role_codes=body.get('role_codes'),
            versions_approver=body.get('versions_approver', False),
        )
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    # Registra el evento en el historial del proyecto
    record_project_history(
        project,
        ProjectHistory.EventType.MEMBER_ADDED,
        message=(
            f'El usuario "{display_name(request.user)}" agregó a "{display_name(user)}" '
            f'como miembro del proyecto "{project.name}".'
        ),
        user=request.user,
        target_type='ProjectMember',
        target_id=member.id,
        metadata={
            'member_user_id': user.id,
            'role_codes': list(member.roles.values_list('code', flat=True)),
            'versions_approver': member.versions_approver,
        },
    )
    _notify_project_event(
        recipient=user,
        actor=request.user,
        notification_type=Notification.Type.ADDED_TO_PROJECT,
        message=f'Te agregaron al proyecto "{project.name}".',
        project=project,
    )

    return JsonResponse(_member_payload(member), status=201)


@require_http_methods(['GET', 'POST'])
@api_login_required
def invite_member(request, project_id):
    """Lista las invitaciones pendientes o envía una nueva."""
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)
    permission_error = _require_project_permission(request, project, 'MANAGE_PARTICIPANTS')
    if permission_error is not None:
        return permission_error
    if request.method == 'GET':
        # Con las preferencias, de donde sale la foto: si no, una consulta más por
        # cada invitación.
        invitations = ProjectInvitation.objects.select_related(
            'project', 'user__interface_preferences',
        ).filter(
            project=project,
            status=ProjectInvitation.Status.PENDING,
        ).order_by('created_at', 'id')
        return JsonResponse({
            'invitations': [_invitation_payload(invitation) for invitation in invitations],
        })
    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)
    try:
        user = User.objects.get(pk=body.get('user_id'), is_active=True)
    except (User.DoesNotExist, TypeError, ValueError):
        return JsonResponse({'error': 'Usuario no encontrado'}, status=404)
    if ProjectMember.objects.filter(project=project, user=user).exists():
        return JsonResponse({'error': 'El usuario ya participa del proyecto'}, status=400)
    if ProjectInvitation.objects.filter(
        project=project, user=user, status=ProjectInvitation.Status.PENDING,
    ).exists():
        return JsonResponse({'error': 'El usuario ya tiene una invitacion pendiente'}, status=400)
    try:
        role_codes = _validated_invitation_roles(body.get('role_codes', []))
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages[0]}, status=400)

    invitation = ProjectInvitation.objects.create(
        project=project,
        user=user,
        invited_by=request.user,
        role_codes=role_codes,
        versions_approver=bool(body.get('versions_approver', False)),
    )
    _notify_project_event(
        recipient=user,
        actor=request.user,
        notification_type=Notification.Type.PROJECT_INVITATION,
        message=(
            f'{display_name(request.user)} te invitó al proyecto "{project.name}".'
        ),
        project=project,
        metadata={'invitation_id': invitation.id},
    )
    return JsonResponse(_invitation_payload(invitation), status=201)


@require_http_methods(['DELETE'])
@api_login_required
def cancel_invitation(request, invitation_id):
    """Cancela una invitación pendiente desde la gestión del proyecto."""
    with transaction.atomic():
        try:
            invitation = _locked_pending_invitation(invitation_id)
        except ProjectInvitation.DoesNotExist:
            return JsonResponse({'error': 'Invitacion no encontrada'}, status=404)
        permission_error = _require_project_permission(
            request, invitation.project, 'MANAGE_PARTICIPANTS',
        )
        if permission_error is not None:
            return permission_error

        Notification.objects.filter(
            recipient=invitation.user,
            notification_type=Notification.Type.PROJECT_INVITATION,
            metadata__invitation_id=invitation.id,
        ).delete()
        invitation.delete()
    return JsonResponse({'cancelled': True})


@require_POST
@api_login_required
def accept_invitation(request, invitation_id):
    """Acepta una invitación propia y recién entonces crea la membresía."""
    with transaction.atomic():
        try:
            invitation = _locked_pending_invitation(invitation_id, user=request.user)
        except ProjectInvitation.DoesNotExist:
            return JsonResponse({'error': 'Invitacion no encontrada'}, status=404)

        if ProjectMember.objects.filter(
            project=invitation.project, user=request.user,
        ).exists():
            return JsonResponse({'error': 'Ya participas del proyecto'}, status=400)
        try:
            member = svc.add_member(
                invitation.project,
                request.user,
                role_codes=invitation.role_codes,
                versions_approver=invitation.versions_approver,
            )
        except ValidationError as exc:
            return JsonResponse({'error': exc.messages}, status=400)
        invitation.status = ProjectInvitation.Status.ACCEPTED
        invitation.responded_at = timezone.now()
        invitation.save(update_fields=['status', 'responded_at'])
        record_project_history(
            invitation.project,
            ProjectHistory.EventType.MEMBER_ADDED,
            message=(
                f'El usuario "{display_name(request.user)}" aceptó la invitación '
                f'al proyecto "{invitation.project.name}".'
            ),
            user=request.user,
            target_type='ProjectMember',
            target_id=member.id,
            metadata={
                'member_user_id': request.user.id,
                'role_codes': invitation.role_codes,
                'versions_approver': invitation.versions_approver,
            },
        )
    _notify_project_event(
        recipient=invitation.invited_by,
        actor=request.user,
        notification_type=Notification.Type.SYSTEM,
        message=f'{display_name(request.user)} aceptó tu invitación a "{invitation.project.name}".',
        project=invitation.project,
    )
    Notification.objects.filter(
        recipient=request.user,
        notification_type=Notification.Type.PROJECT_INVITATION,
        metadata__invitation_id=invitation.id,
    ).delete()
    return JsonResponse({'accepted': True, 'member': _member_payload(member)})


@require_POST
@api_login_required
def decline_invitation(request, invitation_id):
    """Rechaza una invitación propia sin crear membresía."""
    with transaction.atomic():
        try:
            invitation = _locked_pending_invitation(invitation_id, user=request.user)
        except ProjectInvitation.DoesNotExist:
            return JsonResponse({'error': 'Invitacion no encontrada'}, status=404)
        invitation.status = ProjectInvitation.Status.DECLINED
        invitation.responded_at = timezone.now()
        invitation.save(update_fields=['status', 'responded_at'])
    _notify_project_event(
        recipient=invitation.invited_by,
        actor=request.user,
        notification_type=Notification.Type.SYSTEM,
        message=f'{display_name(request.user)} rechazó tu invitación a "{invitation.project.name}".',
        project=invitation.project,
    )
    Notification.objects.filter(
        recipient=request.user,
        notification_type=Notification.Type.PROJECT_INVITATION,
        metadata__invitation_id=invitation.id,
    ).delete()
    return JsonResponse({'declined': True})


@require_http_methods(['PATCH'])
@api_login_required
def set_member_roles(request, member_id):
    """PATCH /members/<id>/roles/ — cambia los roles de un participante.

    Reemplaza los que tenía. Al dueño no se le puede sacar el de administrador.

    Args:
        request: pedido con `role_codes`.
        member_id: PK de la membresía.

    Returns:
        JSON con la membresía actualizada. 403 sin permiso, 400 al intentar
        dejar al dueño sin rol administrador.
    """
    try:
        member = svc.get_member(member_id)
    except ProjectMember.DoesNotExist:
        return JsonResponse({'error': 'Miembro no encontrado'}, status=404)

    permission_error = _require_project_permission(request, member.project, 'MANAGE_PARTICIPANTS')
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None or 'role_codes' not in body or not isinstance(body['role_codes'], list):
        return JsonResponse({'error': "Falta 'role_codes' en el body o no es una lista"}, status=400)

    for code in body['role_codes']:
        if code not in Role.objects.values_list('code', flat=True):
            return JsonResponse({'error': f"Rol inválido: {code}"}, status=400)

    # Captura los roles previos antes de reemplazarlos
    previous_roles = list(member.roles.values_list('code', flat=True))

    try:
        member = svc.set_member_roles(member_id, body['role_codes'])
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    # Registra el evento en el historial del proyecto
    record_project_history(
        member.project,
        ProjectHistory.EventType.ROLES_CHANGED,
        message=(
            f'El usuario "{display_name(request.user)}" actualizó los roles de '
            f'"{display_name(member.user)}" en el proyecto "{member.project.name}".'
        ),
        user=request.user,
        target_type='ProjectMember',
        target_id=member.id,
        metadata={
            'previous_roles': previous_roles,
            'new_roles': body['role_codes'],
        },
    )

    _notify_project_event(
        recipient=member.user,
        actor=request.user,
        notification_type=Notification.Type.ROLES_PROJECT_CHANGE,
        message=f'Cambiaron tus roles en el proyecto "{member.project.name}".',
        project=member.project,
        metadata={'roles': list(member.roles.values_list('code', flat=True))},
    )

    return JsonResponse(_member_payload(member))


@require_http_methods(['PATCH'])
@api_login_required
def set_member_versions_approver(request, member_id):
    """PATCH /members/<id>/versions-approver/ — quién puede cerrar versiones.

    Es un privilegio aparte de los roles: cerrar una versión congela el trabajo
    de todos, así que no va atado a poder editar.

    Args:
        request: pedido con `versions_approver`.
        member_id: PK de la membresía.

    Returns:
        JSON con la membresía actualizada. 403 sin permiso, 400 si el valor no
        es booleano.
    """
    try:
        member = svc.get_member(member_id)
    except ProjectMember.DoesNotExist:
        return JsonResponse({'error': 'Miembro no encontrado'}, status=404)

    permission_error = _require_project_permission(request, member.project, 'MANAGE_PARTICIPANTS')
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None or not isinstance(body.get('versions_approver'), bool):
        return JsonResponse(
            {'error': "Falta 'versions_approver' en el body o no es booleano"}, status=400,
        )

    previous = member.versions_approver
    member = svc.update_member(member_id, versions_approver=body['versions_approver'])

    # Solo se notifica cuando el valor cambia, para no generar ruido si se
    # reenvía el mismo estado.
    if member.versions_approver != previous:
        record_project_history(
            member.project,
            ProjectHistory.EventType.APPROVER_CHANGED,
            (
                f'El usuario "{display_name(request.user)}" '
                f'{"habilitó" if member.versions_approver else "quitó"} la aprobación de '
                f'versiones a "{display_name(member.user)}".'
            ),
            user=request.user,
            target_type='ProjectMember',
            target_id=member.id,
            metadata={'previous': previous, 'new': member.versions_approver},
        )

        message = (
            f'Ahora podés aprobar versiones en el proyecto "{member.project.name}".'
            if member.versions_approver
            else f'Ya no podés aprobar versiones en el proyecto "{member.project.name}".'
        )
        _notify_project_event(
            recipient=member.user,
            actor=request.user,
            notification_type=Notification.Type.VERSIONS_APPROVER_CHANGE,
            message=message,
            project=member.project,
            metadata={'versions_approver': member.versions_approver},
        )

    return JsonResponse(_member_payload(member))


@require_http_methods(['DELETE'])
@api_login_required
def remove_member(request, member_id):
    """DELETE /members/<id>/ — saca a alguien del proyecto.

    Al dueño no se lo puede sacar: el proyecto quedaría sin quien lo administre.

    Args:
        request: pedido HTTP.
        member_id: PK de la membresía.

    Returns:
        JSON con `ok`. 403 sin permiso, 400 al intentar sacar al dueño.
    """
    try:
        member = svc.get_member(member_id)
    except ProjectMember.DoesNotExist:
        return JsonResponse({'error': 'Miembro no encontrado'}, status=404)

    if member.user == member.project.owner:
        return JsonResponse({'error': 'El dueño no puede salir del proyecto'}, status=400)

    leaving = member.user == request.user
    if not leaving:
        permission_error = _require_project_permission(
            request, member.project, 'MANAGE_PARTICIPANTS')
        if permission_error is not None:
            return permission_error

    # Capturamos usuario y proyecto antes de borrar la membresía.
    removed_user = member.user
    project = member.project

    svc.remove_member(member_id)
    history_action = (
        'salió'
        if leaving
        else f'eliminó a "{display_name(removed_user)}"'
    )

    # Registra el evento en el historial del proyecto.
    record_project_history(
        project,
        ProjectHistory.EventType.MEMBER_REMOVED,
        message=(
            f'El usuario "{display_name(request.user)}" '
            f'{history_action} '
            f'del proyecto "{project.name}".'
        ),
        user=request.user,
        target_type='ProjectMember',
        metadata={
            # El id lo usa la eliminación de cuentas; el texto, la pantalla.
            'removed_user_id': removed_user.id,
            'removed_user': display_name_and_email(removed_user),
        },
    )
    if leaving:
        _notify_project_event(
            recipient=project.owner,
            actor=request.user,
            notification_type=Notification.Type.SYSTEM,
            message=f'{display_name(request.user)} salió del proyecto "{project.name}".',
            project=project,
        )
    else:
        _notify_project_event(
            recipient=removed_user,
            actor=request.user,
            notification_type=Notification.Type.DELETED_FROM_PROJECT,
            message=f'Te quitaron del proyecto "{project.name}".',
            project=project,
        )

    return JsonResponse({'deleted': True})


# Role
 
@require_GET
@api_login_required
def list_roles(request):
    """GET /projects/roles/ — los roles que existen, con sus permisos.

    Los consume la pantalla que asigna roles, para poder ofrecerlos sin
    tenerlos escritos en el frontend.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `roles`. 401 sin sesión.
    """
    roles = svc.list_roles()
    return JsonResponse({'roles': [_role_payload(r) for r in roles]})


# Los códigos de idioma son abiertos, así que en vez de una lista se comprueba
# la forma: letras, dígitos y guiones, que es lo que admite una etiqueta
# BCP-47. Vacío son los valores sin idioma. Sin esto el valor viaja hasta el
# gateway y de ahí a una consulta sobre la ontología.
_LANGUAGE_RE = re.compile(r'^[A-Za-z0-9-]{0,32}$')

# Una IRI absoluta sin espacios, como la escribe la OWL API.
_IRI_RE = re.compile(r'^[A-Za-z][A-Za-z0-9+.-]*:\S+$')

# Cuántas propiedades e idiomas se aceptan. Protégé no pone tope, pero acá cada
# pedido que nombra entidades recorre la lista: veinte sobran para cualquier
# uso razonable y acotan lo que un pedido armado a mano puede hacer.
_MAX_ANNOTATIONS = 20
_MAX_LANGUAGES = 20


def _clean_rendering(body):
    """La configuración de "Mostrar como" que llegó, validada y normalizada.

    Las propiedades repetidas se quedan con la primera, igual que los idiomas
    repetidos de una misma propiedad, sin mirar mayúsculas: `es-ES` y `es-es`
    son el mismo. Cada código se guarda como se escribió, como en Protégé. `!`,
    que es como Protégé escribe "sin idioma", se acepta y se guarda como la
    cadena vacía.

    Args:
        body: el cuerpo del pedido, ya leído.

    Returns:
        `(configuración, None)` si es válida, o `(None, mensaje)` si no.
    """
    modes = {code for code, _ in PreferenceProjectDisplay.MODES}
    mode = str(body.get('mode', '')).strip()
    if mode not in modes:
        return None, 'El modo tiene que ser uno de: ' + ', '.join(sorted(modes))

    rows = body.get('annotations')
    if rows is None:
        rows = []
    if not isinstance(rows, list) or len(rows) > _MAX_ANNOTATIONS:
        return None, f'"annotations" tiene que ser una lista de hasta {_MAX_ANNOTATIONS}'

    annotations = []
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            return None, 'Cada propiedad va como {"iri": ..., "languages": [...]}'
        iri = str(row.get('iri', '')).strip()
        if not _IRI_RE.match(iri) or len(iri) > 2048:
            return None, f'"{iri}" no es una IRI'
        raw_languages = row.get('languages') or []
        if not isinstance(raw_languages, list) or len(raw_languages) > _MAX_LANGUAGES:
            return None, f'Los idiomas van en una lista de hasta {_MAX_LANGUAGES}'
        languages = []
        for language in raw_languages:
            language_code = str(language).strip()
            if language_code == '!':
                language_code = ''
            if not _LANGUAGE_RE.match(language_code):
                return None, f'"{language}" no es un código de idioma'
            if language_code.lower() not in (existing.lower() for existing in languages):
                languages.append(language_code)
        if iri in seen:
            continue
        seen.add(iri)
        annotations.append({'iri': iri, 'languages': languages})

    if not annotations:
        annotations = PreferenceProjectDisplay.default_rendering()['annotations']
    return {'mode': mode, 'annotations': annotations}, None


@require_http_methods(['GET', 'PUT'])
@api_login_required
def display_preference(request, project_id):
    """GET/PUT /projects/<id>/display-preference/ — cómo nombrar las entidades.

    Es la preferencia de quien pide, no del proyecto: alcanza con participar,
    no hace falta permiso de edición. Nadie puede leer ni escribir la de otro,
    porque el usuario sale de la sesión y no del cuerpo del pedido.

    Args:
        request: en PUT, cuerpo con `mode` (`short`, `prefixed`, `annotation`
            o `prefixed_annotation`) y `annotations`, la lista ordenada de
            `{iri, languages}` por la que se nombra en los dos últimos.
        project_id: PK del proyecto.

    Returns:
        JSON con `mode` y `annotations`. 404 si el proyecto no existe, 403 si
        quien pide no participa, 400 si la configuración no es válida.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    if not ProjectMember.objects.filter(project=project, user=request.user).exists():
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)

    if request.method == 'GET':
        return JsonResponse(PreferenceProjectDisplay.rendering_for(request.user, project.id))

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'error': 'El cuerpo no es JSON valido'}, status=400)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'El cuerpo tiene que ser un objeto JSON'}, status=400)

    rendering, error = _clean_rendering(body)
    if error is not None:
        return JsonResponse({'error': error}, status=400)

    PreferenceProjectDisplay.objects.update_or_create(
        user=request.user,
        project=project,
        defaults={'render_mode': rendering['mode'], 'annotations': rendering['annotations']},
    )
    return JsonResponse(rendering)


# Vistas de grafo

def _require_project_membership(request, project):
    """Exige que quien pide participe del proyecto, sin pedir ningún permiso.

    Las vistas de grafo son una preferencia de pantalla compartida, no trabajo
    sobre la ontología: quien solo mira también las usa.

    Args:
        request: pedido con `user` autenticado.
        project: proyecto consultado.

    Returns:
        None si participa, o un JsonResponse 403 si no.
    """
    if not ProjectMember.objects.filter(project=project, user=request.user).exists():
        return JsonResponse({'error': 'No tenes permiso sobre este proyecto'}, status=403)
    return None


def _graph_view_payload(view, user, default_ids, manages):
    """Una vista de grafo con la forma que espera el cliente.

    Args:
        view: la vista a serializar.
        user: quien la pide, para poder decirle si es suya.
        manages: si `user` administra el proyecto. Viene ya resuelto y no se
            averigua por vista porque es lo mismo para todas, y el listado las
            arma de a muchas.
        default_ids: las vistas que `user` eligió abrir al entrar. La marca
            es de cada uno, así que `is_default` sale de acá y no de la vista:
            la misma vista viaja marcada para quien la eligió y sin marcar
            para el resto.

    Returns:
        Dict listo para JSON, con el nombre de quien la creó ya resuelto, con
        `is_mine` --de lo que depende poder cambiar con quién se comparte-- y
        con `can_delete`, para que la pantalla no ofrezca un botón que el
        backend va a rechazar.
    """
    return {
        'id': view.id,
        'name': view.name,
        'description': view.description,
        'ontology_file': view.ontology_file,
        'is_public': view.is_public,
        'is_default': view.id in default_ids,
        'owner_id': view.owner_id,
        'owner_display': display_name(view.owner) if view.owner_id else None,
        'is_mine': view.owner_id == user.pk,
        'can_delete': view.owner_id == user.pk or manages,
        'nodes': view.nodes,
        'hidden_node_kinds': view.hidden_node_kinds,
        'hidden_edge_kinds': view.hidden_edge_kinds,
        'show_edge_labels': view.show_edge_labels,
        'updated_at': view.updated_at.isoformat(),
    }


@require_GET
@api_login_required
def list_graph_views(request, project_id):
    """GET /projects/<id>/graph-views/ — las vistas de grafo que puede ver.

    Las públicas del proyecto más las privadas de quien pide. Con `?file=` se
    acotan a una ontología, que es lo que hace la pantalla: un recorte de
    pizza.owl no significa nada sobre go-basic.

    Args:
        request: pedido con `file` opcional en la query.
        project_id: PK del proyecto.

    Returns:
        JSON con `views`. 404 si el proyecto no existe, 403 si quien pide no
        participa.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    views = svc.visible_graph_views(project, request.user).select_related('owner', 'ontology')

    # Por la ontología que hoy se llama así: las vistas de una eliminada no se
    # ofrecen, ni a otra que después use su nombre.
    ontology_file = request.GET.get('file', '').strip()
    if ontology_file:
        views = views.filter(ontology=svc.ontology_named(project, ontology_file))

    default_ids = svc.default_view_ids(project, request.user)
    manages = svc.manages_graph_views(project, request.user)

    return JsonResponse({
        'views': [
            _graph_view_payload(v, request.user, default_ids, manages)
            for v in views
        ],
    })


@require_POST
@api_login_required
def save_graph_view(request, project_id):
    """POST /projects/<id>/graph-views/ — guarda una vista, nueva o pisando otra.

    Args:
        request: pedido con `name`, `ontology_file` y `nodes`, y opcionalmente
            `id` para pisar una existente, `description`, `is_public`,
            `is_default` —que es la que abre quien guarda, no el proyecto— y
            los filtros de la pantalla.
        project_id: PK del proyecto.

    Returns:
        JSON con la vista guardada. 404, 403 si quien pide no participa, 400 si
        falta algo o si otra vista de esa ontología ya usa ese nombre: las
        públicas entre ellas, y las privadas entre las de cada uno.
    """
    try:
        project = svc.get_project(project_id)
    except Project.DoesNotExist:
        return JsonResponse({'error': 'Proyecto no encontrado'}, status=404)

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    name = (body.get('name') or '').strip()
    ontology_file = (body.get('ontology_file') or '').strip()
    if not name or not ontology_file:
        return JsonResponse(
            {'error': 'Hacen falta un nombre y la ontología sobre la que se armó'},
            status=400,
        )

    try:
        view = svc.save_graph_view(
            project,
            request.user,
            name=name,
            ontology_file=ontology_file,
            nodes=body.get('nodes') or [],
            view_id=body.get('id'),
            description=(body.get('description') or '').strip(),
            is_public=bool(body.get('is_public', True)),
            is_default=bool(body.get('is_default', False)),
            hidden_node_kinds=body.get('hidden_node_kinds') or [],
            hidden_edge_kinds=body.get('hidden_edge_kinds') or [],
            show_edge_labels=bool(body.get('show_edge_labels', True)),
        )
    except ValidationError as exc:
        # Acá cae también el nombre repetido: `full_clean` valida los
        # constraints antes de llegar a la base, así que el choque nunca sube
        # como IntegrityError.
        return JsonResponse({'error': exc.messages}, status=400)

    return JsonResponse(_graph_view_payload(
        view, request.user, svc.default_view_ids(project, request.user),
        svc.manages_graph_views(project, request.user),
    ))


@require_GET
@api_login_required
def graph_view_content(request, view_id):
    """GET /projects/graph-views/<id>/content/ — la vista con su grafo armado.

    Devuelve la vista **y** el grafo en un solo pedido: la pantalla necesita las
    dos cosas para dibujar, y separarlas serían dos viajes para algo que siempre
    se pide junto.

    Las aristas se reconstruyen ahora, a partir de las IRIs guardadas. Las que
    la ontología ya no conoce se ignoran, así que una vista sobrevive a que
    alguien borre una clase; `missing` dice cuántas se perdieron, para poder
    avisarlo en vez de mostrar un lienzo más chico sin explicación.

    Args:
        request: pedido HTTP.
        view_id: PK de la vista.

    Returns:
        JSON con `view`, `graph` y `missing`. 404 si no existe o es privada de
        otra persona; 422 o 503 si el gateway no puede responder.
    """
    from editor import utils as owl_utils

    view = svc.get_graph_view(view_id, request.user)
    if view is None:
        return JsonResponse({'error': 'Vista no encontrada'}, status=404)

    membership_error = _require_project_membership(request, view.project)
    if membership_error is not None:
        return membership_error

    try:
        owl_utils.ensure_ontology_loaded(view.project_id)
        # Con los nombres de quien la abre, no de quien la guardó: la vista
        # guarda qué se mira, y cómo se lo nombra es de cada uno.
        graph = owl_utils.get_graph_for_nodes(
            view.project_id,
            view.nodes,
            PreferenceProjectDisplay.rendering_for(request.user, view.project_id),
        )
    except owl_utils.GatewayOperationError as exc:
        return JsonResponse({'error': exc.message}, status=422)
    except Exception as exc:
        return unavailable_response(exc)

    drawn = {node['id'] for node in graph.get('nodes') or []}

    return JsonResponse({
        'view': _graph_view_payload(
            view, request.user, svc.default_view_ids(view.project, request.user),
            svc.manages_graph_views(view.project, request.user),
        ),
        'graph': graph,
        'missing': [iri for iri in view.nodes if iri not in drawn],
    })


@require_http_methods(['PATCH'])
@api_login_required
def update_graph_view(request, view_id):
    """PATCH /projects/graph-views/<id>/update/ — con quién se comparte y si se abre sola.

    Cambiar de idea sobre con quién se comparte una vista no tiene por qué
    obligar a rearmarla, así que se manda solo lo que cambia.

    `nodes` está para un caso puntual: cuando se abre una vista y la ontología
    ya no tiene alguno de sus nodos, la pantalla ofrece dejarla al día con lo
    que quedó. Cambia el recorte sin tocar el nombre ni las marcas.

    Args:
        request: pedido con `is_public`, `is_default` y `nodes`, los tres
            opcionales. Lo que no venga queda como está, que es lo que un PATCH
            significa. `is_default` es la preferencia de quien pide, no del
            proyecto.
        view_id: PK de la vista.

    Returns:
        JSON con la vista guardada. 404 si no existe o es privada de otra
        persona, 403 si quien pide no participa del proyecto, 400 si el cambio
        no se puede hacer.
    """
    view = svc.get_graph_view(view_id, request.user)
    if view is None:
        return JsonResponse({'error': 'Vista no encontrada'}, status=404)

    membership_error = _require_project_membership(request, view.project)
    if membership_error is not None:
        return membership_error

    body = _json_body(request)
    if body is None:
        return JsonResponse({'error': 'Body debe ser JSON'}, status=400)

    def mark(name):
        """El valor pedido para una marca, o None si no vino en el cuerpo."""
        return None if body.get(name) is None else bool(body[name])

    try:
        view = svc.update_graph_view(
            view_id,
            request.user,
            is_public=mark('is_public'),
            is_default=mark('is_default'),
            nodes=body.get('nodes'),
        )
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=400)

    return JsonResponse(_graph_view_payload(
        view, request.user, svc.default_view_ids(view.project, request.user),
        svc.manages_graph_views(view.project, request.user),
    ))


@require_http_methods(['DELETE'])
@api_login_required
def delete_graph_view(request, view_id):
    """DELETE /projects/graph-views/<id>/ — borra una vista.

    Una compartida la borra quien la creó o quien administra el proyecto. Una
    privada, solo quien la creó, y a quien no es suya se le responde igual que
    si no existiera: confirmar que existe ya cuenta algo de ella.

    Args:
        request: pedido HTTP.
        view_id: PK de la vista.

    Returns:
        JSON con `deleted`. 404 si no existe o no es visible para quien pide, y
        403 si es una compartida ajena y quien pide no administra el proyecto.
    """
    try:
        deleted = svc.delete_graph_view(view_id, request.user)
    except ValidationError as exc:
        return JsonResponse({'error': exc.messages}, status=403)

    if not deleted:
        return JsonResponse({'error': 'Vista no encontrada'}, status=404)

    return JsonResponse({'deleted': True})


# Preguntas de competencia

def _competency_question_payload(question):
    """Una pregunta de competencia con la forma que espera el cliente.

    Args:
        question: la pregunta, con `created_by` y `updated_by` ya resueltos.

    Returns:
        El dict serializable.
    """
    return {
        'id': question.id,
        'text': question.text,
        'position': question.position,
        'created_by': display_name(question.created_by) if question.created_by else None,
        'created_at': question.created_at.isoformat(),
        'updated_by': display_name(question.updated_by) if question.updated_by else None,
        'updated_at': question.updated_at.isoformat(),
    }


def _project_or_404(project_id):
    """El proyecto, o la respuesta 404 para devolver.

    Args:
        project_id: PK del proyecto.

    Returns:
        `(project, None)`, o `(None, respuesta_404)`.
    """
    try:
        return svc.get_project(project_id), None
    except Project.DoesNotExist:
        return None, JsonResponse({'error': 'Proyecto no encontrado'}, status=404)


@require_GET
@api_login_required
def list_competency_questions(request, project_id):
    """GET /projects/<id>/competency-questions/ — las preguntas, en orden.

    Las ve cualquiera que participe: dicen qué tiene que poder responder la
    ontología, y eso le sirve a todo el equipo.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON con `questions`. 404 si el proyecto no existe, 403 si quien pide
        no participa.
    """
    project, error = _project_or_404(project_id)
    if error is not None:
        return error

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    return JsonResponse({
        'questions': [
            _competency_question_payload(question)
            for question in svc.list_competency_questions(project)
        ],
    })


@require_POST
@api_login_required
def create_competency_questions(request, project_id):
    """POST /projects/<id>/competency-questions/create/ — agrega una o varias.

    Args:
        request: pedido con `questions`, la lista de textos.
        project_id: PK del proyecto.

    Returns:
        JSON con `questions`, las creadas, y 201. 400 si alguna no sirve (y
        entonces no se agrega ninguna), 403 sin `MANAGE_COMPETENCY_QUESTIONS`.
    """
    project, error = _project_or_404(project_id)
    if error is not None:
        return error

    permission_error = _require_project_permission(
        request, project, 'MANAGE_COMPETENCY_QUESTIONS',
    )
    if permission_error is not None:
        return permission_error

    body = _json_body(request)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'Body debe ser un objeto JSON'}, status=400)

    try:
        created = svc.create_competency_questions(
            project, request.user, body.get('questions'),
        )
    except ValidationError as exc:
        return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

    return JsonResponse(
        {'questions': [_competency_question_payload(question) for question in created]},
        status=201,
    )


@require_http_methods(['PATCH', 'DELETE'])
@api_login_required
def competency_question_detail(request, project_id, question_id):
    """PATCH o DELETE /projects/<id>/competency-questions/<qid>/.

    PATCH cambia el texto (`text`); DELETE la borra. Las dos piden
    `MANAGE_COMPETENCY_QUESTIONS`. El PATCH puede traer `previous_text`, el
    texto que la persona veía al empezar a editar.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.
        question_id: PK de la pregunta.

    Returns:
        JSON con la pregunta modificada, o con `deleted`. 404 si el proyecto o
        la pregunta no existen (o es de otro proyecto), 403 sin el permiso, 400
        si el texto nuevo no sirve, 409 si `previous_text` ya no es el texto
        guardado.
    """
    project, error = _project_or_404(project_id)
    if error is not None:
        return error

    permission_error = _require_project_permission(
        request, project, 'MANAGE_COMPETENCY_QUESTIONS',
    )
    if permission_error is not None:
        return permission_error

    question = svc.get_competency_question(project, question_id)
    if question is None:
        return JsonResponse({'error': 'Pregunta no encontrada'}, status=404)

    if request.method == 'DELETE':
        question.delete()
        return JsonResponse({'deleted': True})

    body = _json_body(request)
    if not isinstance(body, dict):
        return JsonResponse({'error': 'Body debe ser un objeto JSON'}, status=400)

    # Si otra persona la cambió mientras esta la editaba, se avisa en vez de
    # pisar su versión sin que ninguna de las dos se entere.
    previous_text = body.get('previous_text')
    if previous_text is not None and previous_text != question.text:
        return JsonResponse(
            {
                'error': 'Otra persona cambió esta pregunta mientras la editabas.',
                'code': 'question_changed',
            },
            status=409,
        )

    try:
        question = svc.update_competency_question(question, request.user, body.get('text'))
    except ValidationError as exc:
        return JsonResponse({'error': ' '.join(exc.messages)}, status=400)

    return JsonResponse(_competency_question_payload(question))


# Pulso del proyecto

def _pulse_payload(project, user):
    """Lo que cambia mientras alguien mira un proyecto, en una sola foto.

    Cada parte es un número o un estado que la pantalla compara con el que tenía
    para saber si algo cambió; recién ahí pide lo que necesita, que es caro.
    Nada de esto toca un método del gateway que espere el candado del proyecto:
    un guardado o el razonador pueden tenerlo minutos, y el pulso no puede
    quedarse esperando con un worker tomado.

    Args:
        project: proyecto consultado.
        user: quien mira, para decirle si el modo edición es suyo.

    Returns:
        Dict con `ontology`, `lock`, `history`, `quality`, `questions`,
        `graph_views`, `invitations`, `ontologies` y `version`.
    """
    token = peek_revision(project.id)
    version = get_open_version(project)
    last_history_id = (
        ProjectHistory.objects.filter(project=project).aggregate(last=Max('id'))['last']
    )
    # Cada medición borra la anterior de su versión y crea una fila nueva, así
    # que el último id se mueve recién cuando la medición quedó guardada. El
    # historial no sirve para esto: la entrada del guardado se escribe antes de
    # medir, y medir una ontología grande lleva segundos.
    last_quality_id = (
        QualityEvaluation.objects.filter(project_version__project=project)
        .aggregate(last=Max('id'))['last']
    )
    current_file = owl_utils.get_current_ontology_filename(project.id)
    # Sin sincronizar con la carpeta: el pulso solo lee. Un archivo que entró
    # por fuera aparece cuando alguien pide la lista.
    current = ProjectOntologyFile.objects.named(project, current_file) if current_file else None

    return {
        'ontology': {
            'file': current_file,
            # La ontología en uso, más allá de su nombre: si cambia el id es
            # otra ontología, y si cambia solo el nombre, se renombró.
            'id': current.id if current is not None else None,
            # '' si el gateway no tiene nada cargado; None si no responde.
            'token': token,
            # Se mueve cuando alguien recalcula un razonador compartido, aunque
            # la ontología no cambie.
            'reasoner': peek_reasoner_stamp(project.id) if token is not None else None,
            'gateway_down': token is None,
        },
        'lock': editing.describe(project, user),
        # Todo lo que pasa en el proyecto deja una entrada: guardados,
        # restauraciones, cambio de ontología, miembros, roles y versiones.
        'history': {'last_id': last_history_id},
        'quality': {'last_id': last_quality_id},
        # Ni las preguntas, ni las vistas de grafo, ni las invitaciones dejan
        # entrada en el historial: se mira cada fila, y son pocas por proyecto.
        'questions': {
            'token': _rows_token(
                CompetencyQuestion.objects.filter(project=project)
                .order_by('id')
                .values_list('id', 'position', 'updated_at')
            ),
        },
        'graph_views': {
            'token': _rows_token(
                GraphView.objects.filter(project=project)
                .order_by('id')
                .values_list('id', 'name', 'is_public', 'owner_id', 'ontology_id', 'updated_at')
            ),
        },
        # Las que esperan respuesta: cambia al invitar, y cuando alguien acepta,
        # rechaza o cancela. Alcanza con el id, porque una invitación no se edita.
        'invitations': {
            'token': _rows_token(
                ProjectInvitation.objects.filter(
                    project=project, status=ProjectInvitation.Status.PENDING,
                )
                .order_by('id')
                .values_list('id')
            ),
        },
        # Las ontologías del proyecto: cambia al crear, importar, renombrar,
        # eliminar o recuperar cualquiera, y no solo la que está en uso.
        'ontologies': {
            'token': _rows_token(
                ProjectOntologyFile.objects.active().filter(project=project)
                .order_by('id')
                .values_list('id', 'filename')
            ),
        },
        'version': (
            {
                'id': version.id,
                'label': version.label,
                'finish_pending': version.is_pending_approval,
            }
            if version is not None
            else None
        ),
    }


def _rows_token(rows):
    """Una huella de unas filas: cambia si alguna se crea, se borra o cambia.

    Args:
        rows: consulta con `values_list`, ordenada, de lo que hay que vigilar.

    Returns:
        El hash, en hexadecimal.
    """
    return hashlib.sha1(repr(list(rows)).encode('utf-8')).hexdigest()


def _etag_matches(request, etag):
    """Si el cliente ya tiene esta misma respuesta.

    `GZipMiddleware` vuelve débil el ETag que comprime (`W/"..."`), así que se
    compara sin esa marca.

    Args:
        request: pedido HTTP.
        etag: el ETag de la respuesta que se va a dar, entre comillas.

    Returns:
        True si alguno de los de `If-None-Match` es ese.
    """
    received = request.headers.get('If-None-Match', '')
    return any(
        candidate.strip().removeprefix('W/') == etag
        for candidate in received.split(',')
    )


@require_GET
@api_login_required
def project_pulse(request, project_id):
    """GET /projects/<id>/pulse/ — qué cambió en el proyecto, barato.

    Lo consulta cada pocos segundos la pantalla abierta, para enterarse de lo
    que hacen los demás: que la ontología cambió en memoria o de archivo, quién
    tiene el modo edición, que hay entradas nuevas en el historial. Cada
    pantalla mira la parte que le importa y vuelve a pedir lo suyo solo cuando
    esa parte cambió.

    Va con ETag y `no-cache`: el navegador guarda la respuesta y pregunta
    siempre, y si nada cambió el servidor contesta 304 sin cuerpo.

    Args:
        request: pedido HTTP.
        project_id: PK del proyecto.

    Returns:
        JSON del pulso (ver `_pulse_payload`), o 304 si es el que el cliente ya
        tiene. 404 si el proyecto no existe, 403 si quien pide no participa.
    """
    project, error = _project_or_404(project_id)
    if error is not None:
        return error

    permission_error = _require_project_membership(request, project)
    if permission_error is not None:
        return permission_error

    return _pulse_response(request, _pulse_payload(project, request.user))


def _pulse_response(request, payload):
    """La respuesta de un pulso, con ETag y `no-cache`.

    El navegador guarda la respuesta y pregunta siempre; si nada cambió, el
    servidor contesta 304 sin cuerpo.

    Args:
        request: pedido HTTP, por el `If-None-Match`.
        payload: la foto.

    Returns:
        JsonResponse, o 304 si es la que el cliente ya tiene.
    """
    body = json.dumps(payload, sort_keys=True, separators=(',', ':'))
    etag = '"' + hashlib.sha1(body.encode('utf-8')).hexdigest() + '"'

    if _etag_matches(request, etag):
        response = HttpResponseNotModified()
    else:
        response = JsonResponse(payload)
    response['ETag'] = etag
    # `private`: es de quien pregunta.
    response['Cache-Control'] = 'private, no-cache'
    return response


def _projects_fingerprint(user):
    """Una huella de todo lo que muestra la lista de proyectos del usuario.

    Cambia cuando lo suman a un proyecto o lo sacan, cuando se borra uno, y
    cuando en alguno de los suyos cambia el nombre, la descripción, quién
    participa, los roles de alguien o quién aprueba versiones. Son los mismos
    datos que `list_projects_member`, en tres consultas chicas y sin armar la
    lista.

    Args:
        user: quien mira.

    Returns:
        El hash, en hexadecimal.
    """
    mine = ProjectMember.objects.filter(user=user).values('project_id')
    projects = (
        Project.objects.filter(id__in=mine)
        .order_by('id')
        .values_list('id', 'name', 'description', 'owner_id')
    )
    members = (
        ProjectMember.objects.filter(project_id__in=mine)
        .order_by('id')
        .values_list(
            'id', 'project_id', 'user_id', 'user__username',
            'user__first_name', 'user__last_name', 'versions_approver',
        )
    )
    roles = (
        ProjectMember.roles.through.objects.filter(projectmember__project_id__in=mine)
        .order_by('projectmember_id', 'role_id')
        .values_list('projectmember_id', 'role_id')
    )
    seen = repr((list(projects), list(members), list(roles)))
    return hashlib.sha1(seen.encode('utf-8')).hexdigest()


@require_GET
@api_login_required
def account_pulse(request):
    """GET /projects/pulse/ — qué cambió para quien mira, fuera de un proyecto.

    El par del pulso de un proyecto, para lo que no es de ninguno: la lista de
    proyectos y la campana de avisos. Lo consulta la aplicación entera cada
    pocos segundos, mientras haya sesión.

    Args:
        request: pedido HTTP.

    Returns:
        JSON con `projects.token` (ver `_projects_fingerprint`) y
        `notifications` (el id del aviso más nuevo y cuántos hay sin leer), o
        304 si es el que el cliente ya tiene. 401 sin sesión.
    """
    latest = (
        Notification.objects.filter(recipient=request.user).aggregate(latest=Max('id'))['latest']
    )
    return _pulse_response(request, {
        'projects': {'token': _projects_fingerprint(request.user)},
        'notifications': {'latest_id': latest, 'unread': unread_count(request.user)},
    })
