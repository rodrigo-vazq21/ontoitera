import logging
import os

from django.core.exceptions import ValidationError
from django.db import models, transaction
from django.utils import timezone

from audit.serializers import display_name
from ontoitera.owl_gateway import forget_project
from projects.models import Project, ProjectOntologyFile

from . import repository
from .models import (
    ProjectCommit,
    ProjectEditingLock,
    ProjectVersion,
)


logger = logging.getLogger(__name__)


class FinishRequestConflict(ValidationError):
    """Otro usuario ya resolvió la solicitud de cierre.

    Hereda de ValidationError para que quien no distinga siga funcionando, pero
    existe aparte porque no es un dato mal formado: es un conflicto de
    concurrencia, y la capa HTTP lo traduce a 409 en vez de 400.
    """


# Helpers

def _ensure_version_is_editable(version):
    """Lanza ValidationError si `version` no se puede modificar.
    Una versión deja de ser editable cuando tiene una solicitud de
    finalización o esta finalizada.
    
    Args:
        version: la version a revisar.

    Raises:
        ValidationError: si esta cerrada o tiene un cierre pendiente.
    """
    if not version.is_editable:
        if version.is_finished:
            raise ValidationError(
                "No se puede modificar una versión que ya fue finalizada."
            )
        raise ValidationError(
            "No se puede modificar una versión con una solicitud de "
            "finalización pendiente. Hay que aprobarla o rechazarla primero."
        )


def _clear_editing_for_finish(project, requested_by):
    """Deja el proyecto libre para cerrar la versión, o lanza ValidationError.

    Un lock vivo de otra persona bloquea el cierre: hay alguien trabajando. Uno
    vencido no bloquea, pero tampoco alcanza con ignorarlo — hay que soltarlo, y
    con él descartar los cambios que esa sesión abandonada dejó sin guardar. Si
    no, el árbol sucio haría fallar el chequeo siguiente y el cierre quedaría
    trabado indefinidamente por alguien que ya no está.

    Si el lock vivo es de quien pide el cierre, no lo bloquea: se le suelta,
    siempre que no tenga cambios sin guardar. Con el cierre pendiente igual no
    podría seguir editando. Los cambios se miran antes de soltar, y en las dos
    fuentes: el gateway (lo editado y no guardado vive en memoria, que
    `_ensure_worktree_is_clean` no ve) y el árbol de trabajo. Si los hay, se
    corta sin tocarle el lock.

    Es la mitad de la exclusión mutua entre editar y cerrar una versión. La
    otra mitad (no dejar editar mientras hay un cierre pendiente) vive en
    `versioning.editing`. Juntas garantizan que las escrituras a git de un
    guardado nunca se intercalen con las del cierre de una versión.

    La lógica de descarte se repite acá en vez de reusar `editing.release`
    porque `versioning.editing` importa este módulo: llamarlo cerraría el ciclo.
    
    Args:
        project: proyecto cuya version se quiere cerrar.
        requested_by: quien pide el cierre.

    Returns:
        True si había un lock y se soltó, False si no había ninguno.

    Raises:
        ValidationError: si otra persona está editando en este momento, si
            quien pide tiene el modo edición con cambios sin guardar, o si no
            se pudo preguntarle al gateway si los tiene.
    """
    # Import local: editor depende de versioning, no al revés.
    from editor.utils import ask_unsaved_changes

    lock = ProjectEditingLock.objects.filter(project=project).first()
    if lock is None:
        return False

    if not lock.is_stale:
        if lock.user_id != requested_by.pk:
            raise ValidationError(
                f"{display_name(lock.user)} está editando la ontología. "
                "No se puede cerrar la versión hasta que termine."
            )
        try:
            unsaved = ask_unsaved_changes(project.pk)
        except Exception:
            # Lo que sigue descarta lo que haya en memoria: sin respuesta del
            # gateway no se puede dar por hecho que no hay nada.
            raise ValidationError(
                "No se pudo verificar si existen cambios sin guardar. Vuelva a "
                "intentar.",
                code="unsaved_changes_unknown",
            )
        if unsaved or (repository.exists(project) and repository.is_dirty(project)):
            # Con código: el frontend lo traduce, porque este texto está solo
            # en español y la interfaz puede estar en inglés.
            raise ValidationError(
                "Tenés cambios sin guardar. Guardalos o descartalos antes de "
                "solicitar el cierre de la versión.",
                code="unsaved_changes",
            )

    # El trabajo sin guardar vive en el gateway, no en el árbol: soltarlo es
    # parte de descartarlo.
    forget_project(project.pk)
    if repository.exists(project):
        repository.discard_worktree(project)
    lock.delete()
    return True


def _ensure_worktree_is_clean(project):
    """Lanza ValidationError si quedan cambios sin commitear.

    Cerrar con el árbol sucio etiquetaría un estado que no incluye esos
    cambios, y el próximo guardado los metería dentro de la versión siguiente:
    trabajo hecho durante v0 terminando en v1.1.
    
    Args:
        project: proyecto a revisar.

    Raises:
        ValidationError: si el arbol de trabajo tiene cambios sin guardar.
    """
    if repository.exists(project) and repository.is_dirty(project):
        raise ValidationError(
            "Hay cambios sin guardar en la ontología. Hay que guardarlos o "
            "descartarlos antes de cerrar la versión."
        )


# ProjectVersion

def get_open_version(project):
    """La version abierta del proyecto.

    Args:
        project: proyecto consultado.

    Returns:
        La version sin finalizar, o None si no hay ninguna. Un proyecto tiene a
        lo sumo una a la vez.
    """
    return ProjectVersion.objects.filter(
        project=project, finish_date__isnull=True
    ).first()


def require_open_version(project):
    """La version abierta del proyecto, exigiendo que exista.

    Args:
        project: proyecto consultado.

    Returns:
        La version sin finalizar.

    Raises:
        ValidationError: si no hay ninguna, que pasa mientras un cierre espera
            aprobacion.
    """
    version = get_open_version(project)
    if version is None:
        raise ValidationError(
            "El proyecto no tiene una versión abierta. Hay que resolver el "
            "cierre pendiente antes de seguir trabajando."
        )
    return version


def ensure_can_commit(project):
    """Lanza ValidationError si el proyecto no puede recibir un commit ahora.

    Sirve para preguntar *antes* de tocar el disco. `record_ontology_commit`
    valida lo mismo, pero recién cuando ya hay un archivo escrito: si ahí
    fallara, el archivo quedaría sin commitear ensuciando el árbol de trabajo y
    trabando el cierre de versiones.
    
    Args:
        project: proyecto a revisar.

    Returns:
        La version abierta, que es donde va a colgar el commit.

    Raises:
        ValidationError: si no hay version abierta o si no admite commits.
    """
    version = require_open_version(project)
    _ensure_version_is_editable(version)
    return version


def _next_version_number(project):
    """Que numero le toca a la proxima version del proyecto.

    Args:
        project: proyecto consultado.

    Returns:
        0 para el primero, o el ultimo mas uno.
    """
    last = ProjectVersion.objects.filter(project=project).order_by("-number").first()
    return 0 if last is None else last.number + 1


@transaction.atomic
def create_version(project, version_description=""):
    """Crea una nueva versión de `project`, numerada a continuación de la última.

    Un proyecto no puede tener más de una versión sin finalizar. La última debe
    estar finalizada antes de poder crear una nueva.

    No suele llamarse a mano: el proyecto arranca en v0 al crearse y pasa a la
    siguiente sola cuando se aprueba el cierre de la actual.
    
    Args:
        project: proyecto al que pertenece.
        version_description: texto opcional que describe la iteracion.

    Returns:
        La version creada, abierta y lista para recibir commits.

    Raises:
        ValidationError: si el proyecto ya tiene una version sin finalizar.
    """
    locked_project = Project.objects.select_for_update().get(pk=project.pk)

    if get_open_version(locked_project) is not None:
        raise ValidationError(
            "Ya existe una versión sin finalizar para este proyecto. "
            "Debe finalizarse (o rechazarse su solicitud de finalización) "
            "antes de poder crear una nueva."
        )

    version = ProjectVersion(
        project=locked_project,
        number=_next_version_number(locked_project),
        version_description=version_description,
    )
    version.full_clean()
    version.save()
    return version


def get_version(version_id):
    """La version con ese id.

    Args:
        version_id: PK de la version.

    Returns:
        La ProjectVersion.

    Raises:
        ProjectVersion.DoesNotExist: si no existe.
    """
    return ProjectVersion.objects.get(pk=version_id)


def get_last_version(project):
    """La version mas reciente del proyecto, este abierta o cerrada.

    Args:
        project: proyecto consultado.

    Returns:
        La ultima por fecha de inicio, o None si el proyecto no tiene ninguna.
    """
    return ProjectVersion.objects.filter(project=project).order_by("-start_date").first()


def list_versions(project):
    """Las versiones de un proyecto.

    Args:
        project: proyecto consultado.

    Returns:
        QuerySet de ProjectVersion.
    """
    return ProjectVersion.objects.filter(project=project)


def update_version(version_id, **fields):
    """Cambia campos de una version que todavia admita cambios.

    Args:
        version_id: PK de la version.
        **fields: campos a modificar, por nombre.

    Returns:
        La version ya guardada.

    Raises:
        ValidationError: si la version esta cerrada, tiene un cierre pendiente,
            o algun valor no pasa las validaciones del modelo.
    """
    version = get_version(version_id)
    _ensure_version_is_editable(version)
    for field, value in fields.items():
        setattr(version, field, value)
    version.full_clean()
    version.save()
    return version


@transaction.atomic
def request_finish_version(version_id, requested_by):
    """Solicita finalizar una versión.

    Cualquier miembro del proyecto puede pedirlo, siempre que nadie esté
    editando y no queden cambios sin guardar. La versión queda en
    `is_pending_approval`: cerrarla es una segunda acción explícita, incluso
    para quien puede aprobar. Así el cierre nunca ocurre de un solo click.
    
    Args:
        version_id: PK de la version a cerrar.
        requested_by: quien lo pide.

    Returns:
        La tupla `(version, cerrada)`, donde `cerrada` dice si el cierre se
        resolvio en el acto por ser quien pide tambien aprobador.

    Raises:
        ValidationError: si la version ya esta cerrada o ya tiene una solicitud
            pendiente.
    """
    version = get_version(version_id)
    _ensure_version_is_editable(version)
    # Antes que el chequeo del árbol: soltar un lock vencido descarta lo que esa
    # sesión dejó sin guardar, y es lo que permite que el árbol quede limpio.
    _clear_editing_for_finish(version.project, requested_by)
    _ensure_worktree_is_clean(version.project)

    version.finish_request_user = requested_by
    version.full_clean()
    version.save()

    return version


def _finish_request_conflict(version):
    """Explica por qué la solicitud de cierre ya no está pendiente.

    Aprobar y rechazar compiten por la misma solicitud: el segundo en llegar se
    encuentra con que otro ya decidió. Vale la pena decirle cuál de las dos cosas
    pasó, que es lo que le permite entender la pantalla que tiene delante.

    Una versión rechazada y una que nunca tuvo solicitud quedan idénticas en la
    base (sin `finish_date` y sin `finish_request_user`), así que ese caso se
    responde sin afirmar de más.
    
    Args:
        version: la version sobre la que se intento resolver.

    Returns:
        El texto del conflicto, para devolverselo a quien llego tarde.
    """
    if version.is_finished:
        return FinishRequestConflict(
            f"La versión {version.label} ya fue cerrada "
            f"({version.finish_date:%d/%m/%Y %H:%M})."
        )
    return FinishRequestConflict(
        f"La versión {version.label} no tiene una solicitud de cierre pendiente. "
        "Puede que otro usuario la haya rechazado."
    )


@transaction.atomic
def approve_version_finish(version_id, approved_by):
    """Aprueba un cierre pendiente: congela la version y abre la siguiente.

    Args:
        version_id: PK de la version.
        approved_by: quien aprueba.

    Returns:
        La version ya cerrada.

    Raises:
        ValidationError: si no habia una solicitud pendiente, porque otro la
            resolvio primero.
    """
    version = get_version(version_id)
    if not version.is_pending_approval:
        raise _finish_request_conflict(version)

    _finish_version(version, approved_by)
    return version


@transaction.atomic
def reject_version_finish(version_id):
    """Rechaza una solicitud de finalización pendiente.

    No borra la versión, la versión vuelve a quedar editable.
    
    Args:
        version_id: PK de la version.
        rejected_by: quien rechaza.

    Returns:
        La version, que vuelve a quedar editable.

    Raises:
        ValidationError: si no habia una solicitud pendiente.
    """
    version = get_version(version_id)
    if not version.is_pending_approval:
        raise _finish_request_conflict(version)

    version.finish_request_user = None
    version.full_clean()
    version.save()
    return version


def _finish_version(version, approved_by):
    """Cierra la versión y abre la siguiente.

    El tag se crea antes que el UPDATE porque marca el estado de HEAD en este
    momento. Si después falla la base se borra, para no dejar un tag de cierre
    de una versión que quedó abierta.
    
    Args:
        version: la version a cerrar.
        approved_by: quien aprobo el cierre.

    Returns:
        La version cerrada, con su etiqueta anotada en git.
    """
    tagged = False
    if repository.exists(version.project):
        repository.create_annotated_tag(
            version.project,
            version.label,
            version.version_description or f"Cierre de la versión {version.label}",
            approved_by,
        )
        tagged = True

    try:
        version.finish_date = timezone.now()
        version.finish_approver = approved_by
        version.full_clean()
        version.save()

        # El proyecto nunca queda sin versión abierta: al cerrar una, la
        # siguiente arranca en el acto. Si no, el próximo guardado no tendría
        # dónde colgarse.
        create_version(version.project)
    except Exception:
        if tagged:
            repository.delete_tag(version.project, version.label)
        raise

    return version


def delete_version(version_id):
    """Borra una version y sus commits.

    Args:
        version_id: PK de la version.
    """
    get_version(version_id).delete()


# ProjectCommit

def _next_commit_sequence(project_version):
    """Que numero de orden le toca al proximo commit de la version.

    Args:
        project_version: version a la que se le va a colgar el commit.

    Returns:
        1 para el primero, o el mayor existente mas uno.
    """
    highest = ProjectCommit.objects.filter(project_version=project_version).aggregate(
        models.Max("sequence")
    )["sequence__max"]
    return (highest or 0) + 1


def next_commit_label(project_version):
    """(sequence, label) que le tocarían al próximo commit de esta versión.

    Hace falta saberlo *antes* de commitear, porque la etiqueta también se
    escribe como tag de git y en los trailers del mensaje.

    Solo es estable si quien llama tiene tomado el lock del proyecto.
    
    Args:
        project_version: version a la que se le va a colgar el commit.

    Returns:
        La tupla `(sequence, label)`, con la etiqueta ya armada (`v0.3`).
    """
    sequence = _next_commit_sequence(project_version)
    return sequence, f"{project_version.label}.{sequence}"


def create_commit(
    project_version,
    commit_user,
    commit_hash,
    commit_description=None,
    ontology_file="",
    sequence=None,
    label=None,
    ontology=None,
):
    """Registra en la base un commit que ya existe en git.

    `sequence` y `label` se calculan solos si no se pasan. `record_ontology_commit`
    sí los pasa, porque necesita la etiqueta antes de crear el commit para
    poder usarla como tag.

    Args:
        project_version: version a la que pertenece.
        commit_user: quien lo hizo.
        commit_hash: el hash que devolvio git.
        commit_description: texto opcional que escribio la persona.
        ontology_file: que archivo se guardo.
        sequence: numero de orden. Se calcula si no viene.
        label: etiqueta. Se calcula si no viene.
        ontology: la ontología del proyecto que se guardó. Si no viene, la
            activa que hoy se llama `ontology_file`.

    Returns:
        El ProjectCommit creado.
    """
    _ensure_version_is_editable(project_version)

    if sequence is None:
        sequence = _next_commit_sequence(project_version)
    if label is None:
        label = f"{project_version.label}.{sequence}"
    if ontology is None and ontology_file:
        ontology = ProjectOntologyFile.objects.named(project_version.project_id, ontology_file)

    commit = ProjectCommit(
        project_version=project_version,
        commit_user=commit_user,
        commit_hash=commit_hash,
        commit_description=commit_description,
        ontology_file=ontology_file,
        ontology=ontology,
        sequence=sequence,
        label=label,
    )
    commit.full_clean()
    commit.save()
    return commit


def record_ontology_commit(
    project, user, subject, paths, ontology_file="", commit_description=None,
    event_type=None, changes=(), history_metadata=None, ontology=None,
):
    """Commitea los archivos en git y registra el ProjectCommit correspondiente.

    Es el único camino por el que la aplicación crea commits. Devuelve el
    ProjectCommit, o None si no había nada que commitear (guardar sin haber
    editado no debe generar un commit vacío ni consumir un número de versión).

    Quien llama tiene que tener tomado `projects.utils.project_lock`: entre
    calcular la etiqueta y escribir la fila hay una ventana en la que otro
    pedido podría reclamar el mismo número.

    `changes` son los axiomas que cambiaron, ya descritos. Los trae quien llama
    y no se leen acá porque el momento de leerlos es antes de escribir el
    archivo: guardar deja el diario del gateway en cero. Una restauración, que
    no pasa por el diario, los deduce comparando los dos estados.
    
    Args:
        project: proyecto sobre el que se commitea.
        user: quien guarda.
        subject: primera linea del mensaje del commit.
        paths: archivos a incluir, relativos a la raiz del repositorio.
        ontology_file: cual de ellos es la ontologia del commit.
        commit_description: texto opcional que escribio la persona.
        event_type: como se clasifica en el historial. Por defecto un guardado;
            una restauracion usa `ONTOLOGY_REVERTED`.
        changes: los axiomas que cambiaron, ya descritos.
        history_metadata: datos extra para la entrada de historial del commit
            (p. ej. el enriquecimiento del que salieron los cambios).
        ontology: la ontología del proyecto del commit. Sin ella se busca la
            activa que se llama `ontology_file`; hace falta pasarla cuando no
            hay una, como al eliminar o recuperar.

    Returns:
        El ProjectCommit creado, o None si git no encontro nada que commitear.

    Raises:
        ValidationError: si el proyecto no puede recibir un commit ahora.
    """
    version = ensure_can_commit(project)

    sequence, label = next_commit_label(version)

    # git primero, base después: para escribir la fila hace falta el hash, y el
    # hash no existe hasta que el commit está hecho. Si después falla el INSERT
    # se deshace el commit, así el repositorio y la base nunca cuentan
    # historias distintas.
    commit_hash = repository.commit_paths(
        project,
        user,
        subject,
        paths,
        trailers={
            "Version": version.label,
            "Label": label,
            "User-Id": user.pk,
        },
        tag=label,
    )
    if commit_hash is None:
        # Lo editado no tuvo efecto sobre el archivo. No hay nada que descartar:
        # `changes` vive en este pedido y se va con él.
        return None

    # La fila del commit y su auditoría van juntas, y cualquiera de las dos que
    # falle deshace el commit de git. Un commit sin auditoría no es un commit a
    # medias: es un punto de la historia del que no se sabe qué cambió, y de eso
    # depende poder reconstruir a qué estado volver.
    try:
        commit = create_commit(
            version,
            commit_user=user,
            commit_hash=commit_hash,
            commit_description=commit_description,
            ontology_file=ontology_file,
            ontology=ontology,
            sequence=sequence,
            label=label,
        )
        _record_commit_audit(
            project, user, commit, subject, commit_description, event_type, changes,
            history_metadata)
    except Exception:
        # git no participa de la transacción de la base: si esto no se deshace a
        # mano, el árbol queda con un commit que ninguna fila menciona.
        repository.undo_last_commit(project, tag=label)
        raise

    return commit


def _record_commit_audit(project, user, commit, subject, description,
                         event_type=None, changes=(), metadata=None):
    """Cuelga del commit recién creado los axiomas que cambiaron.

    **No se traga los errores.** Antes sí: se registraba en el log y el guardado
    seguía, con el argumento de que auditar no puede romper una edición. Eso deja
    la puerta abierta a un commit sin filas, y un commit sin filas es un punto
    del que no se sabe qué cambió: la auditoría deja de ser un testigo confiable
    del estado, y reconstruir desde ella pasa a dar un resultado incorrecto en
    silencio en vez de fallar.

    Tampoco lleva ya el `atomic` anidado. Ese savepoint existía justamente para
    poder tragarse un error de base sin envenenar la transacción que abrió
    `project_lock`; ahora el error sube y esa transacción se deshace entera, que
    es lo que corresponde.

    Args:
        project: proyecto del commit.
        user: autor del commit.
        commit: ProjectCommit ya persistido.
        subject: asunto del commit, que se usa como mensaje del historial.
        description: descripción opcional del usuario, como justificación.
        changes: axiomas que cambiaron, ya descritos por `changes_from_diff`.

    Returns:
        None.
    """
    from audit import utils as audit_utils
    from audit.models import ProjectHistory

    audit_utils.record_full_commit(
        commit,
        project,
        subject,
        list(changes),
        user=user,
        committed_at=commit.creation_date,
        justification=description or "",
        event_type=event_type or ProjectHistory.EventType.COMMIT,
        metadata=metadata,
    )


class RevertRefused(ValidationError):
    """La restauración no se puede hacer en el estado actual del proyecto."""


def is_deletion(commit):
    """Si ese guardado es el que eliminó su ontología.

    Args:
        commit: ProjectCommit.

    Returns:
        True si su entrada del historial es una eliminación.
    """
    from audit.models import ProjectHistory

    return ProjectHistory.objects.filter(
        project_commit=commit, event_type=ProjectHistory.EventType.ONTOLOGY_DELETED,
    ).exists()


def _restore_source(commit):
    """De dónde sale el contenido que se restaura: qué commit y con qué nombre.

    El nombre es el que tenía el archivo en ese commit, que es con el que git lo
    encuentra ahí, aunque hoy se llame de otra forma.

    La eliminación de una ontología no tiene archivo: lo que se quiere al
    restaurarla es lo que se eliminó, así que el contenido sale del commit
    anterior.

    Args:
        commit: el punto al que se quiere volver.

    Returns:
        `(referencia, ruta)` para `repository.read_file_at`.
    """
    if is_deletion(commit):
        return f'{commit.commit_hash}^', commit.ontology_file
    return commit.commit_hash, commit.ontology_file


def recovery_of(project, commit):
    """Qué pasaría con la ontología de ese guardado si ya no está en el proyecto.

    Restaurar un guardado de una ontología eliminada la recupera: vuelve con el
    nombre que tenía, salvo que hoy lo use otra.

    Args:
        project: proyecto del guardado.
        commit: el punto al que se quiere volver.

    Returns:
        None si su ontología sigue en el proyecto. Si no, `{"filename",
        "name_taken"}`: el nombre con el que volvería y si está ocupado.
    """
    ontology = commit.ontology
    if ontology is None or not ontology.is_deleted:
        return None
    taken = ProjectOntologyFile.objects.named(project, ontology.filename)
    return {'filename': ontology.filename, 'name_taken': taken is not None}


def _paths_to_restore(project, commit, scope):
    """Qué archivos entran en la restauración, según el alcance elegido.

    `file` es el .owl de la ontología de ese commit, con el nombre que tiene
    hoy, que es lo que casi siempre se quiere. `all` son todos los archivos
    del commit, para cuando el cambio se repartió entre varios.

    Args:
        project: proyecto sobre el que se restaura.
        commit: el punto al que se quiere volver.
        scope: `file` para el .owl de ese commit, `all` para todos los que
            toco.

    Returns:
        Lista de rutas relativas a la raiz del repositorio.

    Raises:
        RevertRefused: si el commit no registra a que archivo corresponde, o si
            se pide `all` sobre uno cuyo archivo cambió de nombre o se eliminó.
    """
    if scope == 'all':
        ontology = commit.ontology
        if ontology is not None and (
            ontology.is_deleted or ontology.filename != commit.ontology_file
            or is_deletion(commit)
        ):
            # Restaurar todo el commit lo escribiría con el nombre de entonces,
            # al lado del de ahora.
            raise RevertRefused(
                'El archivo de ese guardado cambió de nombre o se eliminó después. '
                'Restaurá solo su ontología.'
            )
        paths = repository.files_in_commit(project, commit.commit_hash)
        if not paths:
            raise RevertRefused('Ese punto no registra ningún archivo.')
        return paths

    if not commit.ontology_file:
        raise RevertRefused(
            'Ese punto no dice a qué archivo corresponde, así que no se puede '
            'restaurar solo uno. Probá restaurando todo el commit.'
        )
    if commit.ontology is not None:
        return [commit.ontology.filename]
    return [commit.ontology_file]


def _ensure_revert_is_possible(project, user):
    """Las condiciones sin las cuales restaurar destruye trabajo ajeno.

    Restaurar pisa el archivo para todos, así que hace falta tener el modo
    edición: sin eso se le borra el trabajo en memoria a quien esté editando, y
    ni se entera. Y con cambios sin guardar la operación es ambigua —¿se
    conservan, se pierden?—, así que se pide resolverlos antes.
    
    Args:
        project: proyecto sobre el que se restaura.
        user: quien lo pide.

    Returns:
        El lock de edicion, ya verificado.

    Raises:
        RevertRefused: si no hay modo edicion, si lo tiene otra persona, si
            hay cambios sin guardar, o si no se pudo preguntarle al gateway si
            los hay.
    """
    from editor import utils as owl_utils

    lock = ProjectEditingLock.objects.filter(project=project).first()
    if lock is None or lock.is_stale:
        raise RevertRefused('Hay que tomar el modo edición para restaurar.')
    if lock.user_id != user.pk:
        raise RevertRefused(
            f'{display_name(lock.user)} tiene el modo edición. No se puede '
            'restaurar por encima de su trabajo.'
        )

    try:
        unsaved = owl_utils.ask_unsaved_changes(project.id)
    except Exception:
        # Restaurar descarta lo que haya en memoria: sin respuesta del gateway
        # no se puede dar por hecho que no hay nada.
        raise RevertRefused(
            'No se pudo verificar si existen cambios sin guardar. Vuelva a '
            'intentar.',
            code='unsaved_changes_unknown',
        )
    if unsaved or (repository.exists(project) and repository.is_dirty(project)):
        raise RevertRefused(
            'Hay cambios sin guardar. Guardalos o salí del modo edición antes '
            'de restaurar.'
        )

    return lock


def preview_revert(project, commit, scope='file', *, with_diff=True):
    """Qué cambiaría al restaurar ese punto, sin tocar nada.

    Se calcula con 'git show', que no escribe en el árbol de trabajo: si algo
    falla acá, el proyecto queda exactamente como estaba.

    'with_diff=False' resuelve solo qué archivos entran, que es barato.

    El diff sale de la auditoría cuando ésta cubre todos los commits del rango,
    que es leer la base. Cuando no —historia sin registrar, o un commit hecho en
    el repositorio por fuera de la aplicación— se calcula abriendo las dos
    ontologías, que sobre go-basic son casi diez segundos. Por eso la pantalla lo
    pide aparte: el caso lento sigue existiendo.

    El diff viene **entero**, sin recortar. Quien lo muestra lo pagina con
    `paginate_diff`: nadie puede aprobar una restauración de la que solo ve una
    parte, así que el detalle tiene que estar disponible completo aunque en
    pantalla se vea de a tramos.

    Args:
        project: proyecto sobre el que se restauraría.
        commit: el punto al que se quiere volver.
        scope: `file` para el .owl de ese commit, `all` para todos los que tocó.
        with_diff: en False resuelve solo qué archivos entran, que es inmediato.

    Returns:
        La tupla `(paths, diff)`. El diff es None cuando se pidió
        `with_diff=False`.

    Raises:
        RevertRefused: si el archivo no existia en ese punto, o si ya no esta
            en el proyecto y no hay con que comparar.
    """
    import tempfile

    from editor import utils as owl_utils

    paths = _paths_to_restore(project, commit, scope)
    # El contenido sale del nombre que tenía el archivo en ese punto, y se
    # compara con el archivo de hoy, que puede llamarse distinto.
    source_ref, source = _restore_source(commit)
    source = source or paths[0]
    target = paths[0]

    content = repository.read_file_at(project, source_ref, source)
    if content is None:
        raise RevertRefused(
            f'El archivo {source} no existía en ese punto.'
        )

    if not with_diff:
        return paths, None

    # Una ontología eliminada vuelve entera: no hay un estado de hoy con el que
    # compararla, y listar cada axioma como "se agrega" no dice más que el
    # nombre del archivo. La pantalla lo explica con `recovery_of`.
    if recovery_of(project, commit) is not None:
        return paths, {'added': [], 'removed': [], 'renames': [], 'header': [], 'source': 'recovery'}

    # Primero la auditoría, que responde leyendo la base. Devuelve None cuando
    # no cubre el rango, y ahí se cae al camino de siempre: abrir las dos
    # ontologías y compararlas, que cuesta segundos pero vale siempre.
    #
    # El estado anterior a una eliminación no es el de ese commit sino el del
    # anterior, que la composición no cubre: va siempre por el camino lento.
    from . import audit_diff

    composed = (
        audit_diff.diff_from_audit(project, commit, target)
        if source_ref == commit.commit_hash else None
    )
    if composed is not None:
        return paths, composed

    # Se compara el archivo consigo mismo en los dos momentos, y no contra lo
    # que el gateway tenga cargado: un proyecto puede tener varias ontologías y
    # la que se restaura no tiene por qué ser la que está abierta. Comparando
    # contra la cargada, restaurar go-basic estando en pizza reportaba que
    # entraban 537.674 axiomas y salían 939.
    current_path = repository.repo_path(project) / target
    if not current_path.exists():
        raise RevertRefused(
            f'El archivo {target} no está en el proyecto, así que no hay con qué '
            'comparar.'
        )

    temporal = tempfile.NamedTemporaryFile(
        mode='w', suffix='.owl', delete=False, encoding='utf-8')
    try:
        temporal.write(content)
        temporal.close()
        diff = owl_utils.diff_files(
            project.id, str(current_path), temporal.name,
            owl_utils.NO_AXIOM_LIMIT)
    finally:
        os.unlink(temporal.name)

    return paths, diff


# Cuánto vive en la caché el diff de una vista previa. Alcanza para recorrerlo
# y buscar en él; pasado eso se vuelve a calcular.
REVERT_DIFF_TTL = 600


def cached_revert_diff(project, commit, scope='file'):
    """El diff de restaurar ese punto, calculado una vez para todas las páginas.

    La vista previa pide una página por vez, y cada página y cada búsqueda
    volvían a calcular el diff entero: sobre una ontología grande son segundos,
    y desde la auditoría, con un cambio de espacio de nombres en el medio,
    también.

    La clave lleva el HEAD del repositorio: con un guardado nuevo el diff es
    otro y se calcula de nuevo. Con el árbol sucio no se guarda nada, porque el
    archivo del disco ya no es el de HEAD.

    Restaurar no pasa por acá: calcula el suyo, que es el que queda en la
    auditoría.

    Args:
        project: proyecto sobre el que se restauraría.
        commit: el punto al que se quiere volver.
        scope: `file` o `all`, como en `preview_revert`.

    Returns:
        La tupla `(paths, diff)` de `preview_revert`.

    Raises:
        RevertRefused: lo mismo que `preview_revert`.
    """
    from django.core.cache import caches

    head = repository.head_sha(project) if repository.exists(project) else ''
    if not head or repository.is_dirty(project):
        return preview_revert(project, commit, scope)

    # La caché es un atajo: si no se puede leer o escribir —disco lleno, una
    # carpeta sin permisos—, la vista previa se calcula igual.
    cache = caches['diffs']
    key = f'revert-diff:{project.pk}:{commit.pk}:{scope}:{head}'
    try:
        cached = cache.get(key)
    except Exception:
        logger.warning('No se pudo leer la caché de diffs', exc_info=True)
        cached = None
    if cached is not None:
        return cached

    result = preview_revert(project, commit, scope)
    try:
        cache.set(key, result, REVERT_DIFF_TTL)
    except Exception:
        logger.warning('No se pudo guardar el diff en la caché', exc_info=True)
    return result


# Cuántas filas viajan por página. No es un recorte de la información: los
# totales van completos y cualquier fila se alcanza paginando o buscando.
DIFF_PAGE_SIZE = 50


def paginate_diff(diff, *, query='', offset=0, limit=DIFF_PAGE_SIZE):
    """Un tramo del diff, filtrado, para mostrarlo sin mandarlo entero.

    El diff de una restauración lejana puede tener decenas de miles de axiomas.
    Mandarlos todos de una no sirve —ni la red ni la persona los procesan— pero
    recortarlos sí es un problema distinto: quien aprueba estaría aprobando algo
    que no puede inspeccionar. Así que están todos, y se llega a cualquiera
    paginando o buscando.

    La búsqueda mira el texto que se muestra y la IRI del sujeto, sin distinguir
    mayúsculas: alcanza para encontrar "esa clase que me preocupa" sin tener que
    escribir la IRI entera.

    Args:
        diff: el diff completo, tal como sale de `preview_revert`.
        query: texto a buscar. Vacío no filtra nada.
        offset: cuántas filas saltear de cada lado.
        limit: cuántas devolver de cada lado.

    Returns:
        Un dict con la página de cada lado, los totales reales, y cuántas pasan
        el filtro. None si `diff` era None.
    """
    from editor.change_descriptors import inferred_namespace_groups

    if diff is None:
        return None

    added = _matching(diff.get('added') or [], query)
    removed = _matching(diff.get('removed') or [], query)

    # Los renombres que son, juntos, un cambio de espacio de nombres se resumen
    # en una línea por mudanza, calculada sobre todos. Los demás van sueltos, y
    # se filtran y paginan como las altas y las bajas: deshacer un cambio de
    # espacio de nombres son miles, y viajaban enteros en cada página.
    renames = diff.get('renames') or []
    groups = inferred_namespace_groups(renames)
    grouped = {old_iri for group in groups for old_iri in group['renames']}
    loose = _matching_renames(
        [rename for rename in renames if rename.get('old_iri') not in grouped], query)

    start = max(offset, 0)
    end = start + max(limit, 1)

    return {
        # Los totales son los del diff, no los del filtro: es lo que de verdad
        # va a pasar si se restaura, y no cambia porque alguien busque algo.
        'added_total': diff.get('added_total', len(diff.get('added') or [])),
        'removed_total': diff.get('removed_total', len(diff.get('removed') or [])),
        'renames_total': len(renames),
        # Cuántas encontró la búsqueda, para poder decir "12 de 3.400".
        'added_matched': len(added),
        'removed_matched': len(removed),
        'renames_matched': len(loose),
        'added': added[start:end],
        'removed': removed[start:end],
        # Los sueltos de esta página. Se aplican después de las altas y las
        # bajas, y cambian cómo se leen.
        'renames': loose[start:end],
        'rename_groups': [
            {'old_namespace': group['old_namespace'],
             'new_namespace': group['new_namespace'],
             'count': len(group['renames'])}
            for group in groups
        ],
        # La cabecera —IRI, prefijos, imports, anotaciones de la ontología—
        # tampoco: son unas pocas filas. Sin ella, un estado que solo difería en
        # un prefijo se mostraba como "ya está en ese estado" y no se podía
        # restaurar, aunque restaurar sí cambiaba el archivo.
        'header': diff.get('header') or [],
        'offset': start,
        'limit': max(limit, 1),
        'query': query,
        'source': diff.get('source', 'gateway'),
    }


def _matching(rows, query):
    """Las filas que contienen ese texto, en lo que se muestra o en la IRI.

    Args:
        rows: filas de un lado del diff.
        query: texto a buscar. Vacío devuelve todas.

    Returns:
        La lista filtrada, en el mismo orden.
    """
    needle = (query or '').strip().casefold()
    if not needle:
        return rows

    return [
        row for row in rows
        if needle in (row.get('manchester') or '').casefold()
        or needle in (row.get('subject') or '').casefold()
    ]


def _matching_renames(renames, query):
    """Los renombres que contienen ese texto en alguna de sus dos IRIs.

    Args:
        renames: renombres del diff, con `old_iri` y `new_iri`.
        query: texto a buscar. Vacío devuelve todos.

    Returns:
        La lista filtrada, en el mismo orden.
    """
    needle = (query or '').strip().casefold()
    if not needle:
        return renames

    return [
        rename for rename in renames
        if needle in (rename.get('old_iri') or '').casefold()
        or needle in (rename.get('new_iri') or '').casefold()
    ]


def revert_to_commit(project, user, commit, *, scope='file', description='', filename=None):
    """Deja la ontología como estaba en ese punto, con un commit nuevo.

    No borra historia: restaurar la v0.3 no te devuelve a la v0.3, crea la v0.8
    con el contenido de la v0.3. Es lo único defendible acá, porque cada commit
    tiene colgados un tag, una fila y entradas de auditoría: moverle el suelo a
    la rama los dejaría a todos mintiendo.

    El orden importa: el diff se calcula **antes** de tocar el árbol, porque
    después de restaurar ya no hay con qué comparar. Esa misma lista es la que
    se le muestra al usuario y la que queda en la auditoría, así que lo que
    aprobó y lo que se registró son literalmente lo mismo.
    
    Args:
        project: proyecto sobre el que se restaura.
        user: quien lo pide.
        commit: el punto al que se vuelve.
        scope: `file` o `all`, como en `_paths_to_restore`.
        description: texto opcional que escribio la persona.
        filename: si la ontología de ese guardado se eliminó, con qué nombre
            vuelve; sin él, el que tenía (ver `_recover_ontology`).

    Returns:
        La tupla `(commit_nuevo, diff)`. El commit es None si el proyecto ya
        estaba en ese estado; el diff viene recortado para mostrar.

    Raises:
        RevertRefused: si no se dan las condiciones para restaurar.
    """
    from audit.models import ProjectHistory
    from editor.change_descriptors import changes_from_diff
    from ontoitera.owl_gateway import forget_project as release_from_gateway
    from projects.utils import project_lock

    # El diff carga la otra ontologia entera y sobre una grande son segundos:
    # se calcula antes de tomar el lock del proyecto, para no tener a los demas
    # esperando mientras se decide algo que todavia puede cancelarse.
    _ensure_revert_is_possible(project, user)

    if recovery_of(project, commit) is not None:
        return _recover_ontology(project, user, commit, description, filename)

    # Entero: esta misma lista es la que queda en la auditoría del commit que se
    # va a crear, y ahí no puede faltar ningún axioma.
    paths, diff = preview_revert(project, commit, scope)
    source_ref, source = _restore_source(commit)

    # El contenido restaurado es el de ese guardado, y sus prefijos también:
    # están en su entrada del historial, así que no hay que leer el archivo.
    document = _document_of_state(commit)

    # De aca en adelante se escribe. `record_ontology_commit` exige este lock:
    # entre calcular la etiqueta y escribir la fila hay una ventana donde otro
    # pedido podria reclamar el mismo numero de version.
    with project_lock(project.pk):
        ensure_can_commit(project)

        if scope == 'all' or (source == paths[0] and source_ref == commit.commit_hash):
            repository.restore_paths(project, commit.commit_hash, paths)
        # El archivo se llamaba distinto en ese punto, o el contenido es el de
        # antes de una eliminación: se escribe en el archivo de hoy.
        elif not repository.write_file_at(
                project, source_ref, source, repository.repo_path(project) / paths[0]):
            raise RevertRefused(f'El archivo {source} no existía en ese punto.')
        # El gateway sigue sirviendo la version vieja si no se lo suelta: solo
        # compara rutas, y la ruta es la misma.
        release_from_gateway(project.pk)

        new_commit = record_ontology_commit(
            project,
            user,
            (
                f'Restaura el estado anterior a {commit.label}'
                if source_ref != commit.commit_hash
                else f'Restaura el estado de {commit.label}'
            ),
            paths,
            ontology_file=paths[0] if scope != 'all' else commit.ontology_file,
            ontology=commit.ontology,
            commit_description=description or f'Restauración de {commit.label}',
            # Se distingue de un guardado normal: en el historial hay que poder
            # ver de un vistazo que ese punto no es trabajo nuevo sino una
            # vuelta atras.
            event_type=ProjectHistory.EventType.ONTOLOGY_REVERTED,
            # Una restauracion no pasa por el diario del gateway: los axiomas
            # que se mueven salen de comparar los dos estados, que es justo lo
            # que ya se calculo para mostrarle al usuario que iba a cambiar.
            changes=changes_from_diff(diff),
            history_metadata={'document': document} if document else None,
        )

    # La respuesta lleva la primera página; quien quiera ver el resto lo pagina
    # como en la vista previa.
    return new_commit, paginate_diff(diff)


def _document_of_state(commit):
    """Los prefijos del documento que se restaura, de su entrada del historial.

    La eliminación de una ontología no tiene documento: lo que se restaura es el
    estado anterior, y sus prefijos son los del guardado anterior de esa misma
    ontología.

    Args:
        commit: el punto al que se vuelve.

    Returns:
        El `metadata["document"]` de esa entrada, o None si no lo tiene.
    """
    from audit.models import ProjectHistory

    source = commit
    if is_deletion(commit) and commit.ontology_id is not None:
        source = (
            ProjectCommit.objects
            .filter(ontology_id=commit.ontology_id, creation_date__lt=commit.creation_date)
            .order_by('-creation_date', '-id')
            .first()
        )
    if source is None:
        return None
    metadata = (
        ProjectHistory.objects.filter(project_commit=source)
        .values_list('metadata', flat=True)
        .first()
    )
    return (metadata or {}).get('document')


def _recover_ontology(project, user, commit, description, filename=None):
    """Vuelve a poner en el proyecto una ontología eliminada, como estaba en ese punto.

    Es una restauración más: un guardado nuevo con el contenido de entonces,
    auditado como restauración. Lo que cambia es que no hay un archivo de hoy
    con el que comparar, así que el guardado se registra como la vuelta del
    archivo entero, igual que una importación, y no axioma por axioma.

    Vuelve la misma ontología, con su identidad: sus guardados anteriores, sus
    vistas de grafo y las preferencias de quien la abría siguen siendo suyos.

    Args:
        project: proyecto al que vuelve.
        user: quien la recupera.
        commit: el guardado cuyo contenido se recupera. Si es la eliminación,
            el contenido es el de justo antes.
        description: texto opcional que escribió la persona.
        filename: con qué nombre vuelve. Sin él, el que tenía.

    Returns:
        `(commit_nuevo, diff)`, con el diff vacío: no hay con qué comparar.

    Raises:
        RevertRefused: si el nombre está ocupado o no es válido, o si el
            archivo no existía en ese punto.
    """
    from audit.models import ProjectCommitChange, ProjectHistory
    from core.ontology_entities import OntologyEntityType
    from editor import ontology_files
    from editor import utils as owl_utils
    from projects.utils import project_lock

    ontology = commit.ontology
    try:
        name = ontology_files.normalize_filename(filename) if filename else ontology.filename
    except ValidationError as exc:
        raise RevertRefused(' '.join(exc.messages), code='invalid_name')
    source_ref, source = _restore_source(commit)
    document = _document_of_state(commit)
    target = repository.repo_path(project) / name

    with project_lock(project.pk):
        ensure_can_commit(project)

        if ProjectOntologyFile.objects.named(project, name) is not None or target.exists():
            raise RevertRefused(
                f'El proyecto ya tiene una ontología llamada {name}. Elegí otro '
                'nombre para recuperarla.',
                code='name_taken',
            )

        # La fila antes que el archivo: si otro pedido lo encuentra en la
        # carpeta y lo quiere dar de alta, el índice único lo frena hasta que
        # esto termine.
        ontology.filename = name
        ontology.deleted_at = None
        ontology.deleted_by = None
        ontology.save(update_fields=['filename', 'deleted_at', 'deleted_by'])

        if not repository.write_file_at(project, source_ref, source, target):
            raise RevertRefused(f'El archivo {source} no existía en ese punto.')

        try:
            new_commit = record_ontology_commit(
                project,
                user,
                f'Recupera {name} desde {commit.label}',
                [name],
                ontology_file=name,
                ontology=ontology,
                commit_description=description or f'Recuperación de {name} desde {commit.label}',
                event_type=ProjectHistory.EventType.ONTOLOGY_REVERTED,
                changes=[{
                    'change_type': ProjectCommitChange.ChangeType.ADDED,
                    'entity_type': OntologyEntityType.ONTOLOGY_FILE,
                    'entity_name': name,
                    'value': {'recovered': True, 'from': commit.label},
                }],
                history_metadata={'document': document} if document else None,
            )
        except Exception:
            # La fila vuelve a quedar eliminada con la transacción del candado;
            # el archivo hay que sacarlo a mano.
            repository.reset_paths_to_head(project, [name])
            raise

    # Un proyecto que se quedó sin ontología abierta sigue con la que volvió.
    if not owl_utils.get_current_ontology_filename(project.id):
        owl_utils.set_current_ontology_filename(project.id, name)

    return new_commit, paginate_diff(
        {'added': [], 'removed': [], 'renames': [], 'header': [], 'source': 'recovery'})


def get_commit(commit_id):
    """El commit con ese id.

    Args:
        commit_id: PK del commit.

    Returns:
        El ProjectCommit.

    Raises:
        ProjectCommit.DoesNotExist: si no existe.
    """
    return ProjectCommit.objects.get(pk=commit_id)


def list_commits(project_version):
    """Los commits de una version.

    Args:
        project_version: version consultada.

    Returns:
        QuerySet de ProjectCommit.
    """
    return ProjectCommit.objects.filter(project_version=project_version)
