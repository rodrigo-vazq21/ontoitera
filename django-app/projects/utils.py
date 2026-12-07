from contextlib import contextmanager

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import IntegrityError, models, transaction

from accounts.models import PreferenceGraphView
from core.fsutils import remove_tree

from .models import (
    CompetencyQuestion,
    GraphView,
    Project,
    ProjectMember,
    ProjectOntologyFile,
    Role,
    ProjectPermission,
)


# Ontologías del proyecto

def sync_ontology_files(project):
    """Da de alta las ontologías que están en la carpeta del proyecto y no en la base.

    Toda ontología que entra por la aplicación —importada, creada, recuperada—
    nace con su fila. Esto cubre las que no: un `.owl` que alguien dejó en el
    repositorio por fuera. Sin fila no tendría a qué colgar sus guardados ni sus
    vistas.

    Dos pedidos pueden querer darla de alta a la vez; el índice único de los
    nombres activos deja pasar uno, y el otro se entera y sigue.

    Args:
        project: proyecto a revisar.
    """
    folder = settings.ONTOLOGY_REPOS_ROOT / str(project.pk)
    if not folder.is_dir():
        return
    on_disk = sorted(
        path.name for path in folder.iterdir()
        if path.is_file() and path.name.endswith(".owl")
    )
    known = {
        name.casefold()
        for name in ProjectOntologyFile.objects.active()
        .filter(project=project).values_list("filename", flat=True)
    }
    for name in on_disk:
        if name.casefold() in known:
            continue
        try:
            with transaction.atomic():
                ProjectOntologyFile.objects.create(project=project, filename=name)
        except IntegrityError:
            # Otro pedido la dio de alta mientras tanto.
            pass
        known.add(name.casefold())


def ontology_named(project, filename):
    """La ontología activa del proyecto que se llama así.

    Es por donde se pasa de lo que dice la pantalla —un nombre de archivo— a
    la ontología. Si el archivo está en la carpeta y nunca se dio de alta, lo da
    de alta.

    Args:
        project: proyecto consultado.
        filename: nombre del `.owl`.

    Returns:
        La ontología, o None si no hay ninguna activa con ese nombre.
    """
    if not filename:
        return None
    found = ProjectOntologyFile.objects.named(project, filename)
    if found is None:
        sync_ontology_files(project)
        found = ProjectOntologyFile.objects.named(project, filename)
    return found

# Concurrencia

@contextmanager
def project_lock(project_id, *, nowait=False):
    """Serializa las operaciones que combinan git con la base de datos.

    Guardar una ontología, solicitar el cierre de una versión, aprobarlo y
    tomar el lock de edición son todas secuencias leer-decidir-escribir que
    tocan el repositorio y la base. Sin serializarlas, dos pedidos concurrentes
    pueden leer el mismo estado y escribir encima: dos commits reclamando la
    etiqueta v0.3, o un commit aterrizando en una versión que se congeló entre
    la verificación y la escritura.

    Se bloquea la fila del proyecto, no una tabla ni un lock global: dos
    proyectos distintos nunca se estorban.

    `nowait=True` falla en el acto en lugar de esperar. Es lo que corresponde al
    tomar el lock de edición, donde la respuesta útil es "hay otro usuario
    editando" y no dejar la petición colgada.

    El bloque `atomic` va adentro del lock a propósito: así el COMMIT ocurre
    antes de soltarlo. Al revés, otro pedido podría entrar y leer datos viejos.

    LIMITACION CONOCIDA: en SQLite `select_for_update` se ignora en silencio
    (no lanza error, no emite FOR UPDATE), así que este lock no protege nada.
    Las reglas se siguen cumpliendo por los constraints, pero fallan con
    IntegrityError en vez de esperar. Los tests de concurrencia solo tienen
    sentido contra PostgreSQL.

    Args:
        project_id: PK del proyecto a bloquear.
        nowait: falla en el acto si otro lo tiene tomado, en vez de esperar.

    Yields:
        El proyecto, ya bloqueado y dentro de una transacción.
    """
    with transaction.atomic():
        yield Project.objects.select_for_update(nowait=nowait).get(pk=project_id)


# Project

@transaction.atomic
def create_project(name, owner, description="", members=None):
    """Crea un proyecto y asigna al dueño como miembro con rol de administrador.

    `members` permite sumar participantes en el mismo acto, como hace la
    pantalla de creación: es una lista de dicts con `user`, `role_codes` y
    `versions_approver`. Todo ocurre dentro de una transacción, así que un
    participante inválido aborta la creación entera en vez de dejar un
    proyecto a medio armar.

    Todo proyecto creado por la aplicación comienza con una versión abierta
    inicial, que abre `ensure_project_workspace`.

    Args:
        name: nombre del proyecto.
        owner: usuario dueño, que queda como miembro administrador.
        description: descripción opcional.
        members: participantes a sumar en el mismo acto. Cada uno es un dict
            con `user`, `role_codes` y `versions_approver`. Si aparece el
            dueño, es para elegir sus propios roles: se le suman al de
            administrador, que conserva igual.

    Returns:
        El proyecto creado, con su versión inicial y su repositorio en camino.

    Raises:
        ValidationError: si el proyecto o alguno de los participantes no pasa
            las validaciones. Nada queda a medio crear.
    """
    project = Project(name=name, owner=owner, description=description)
    project.full_clean()
    project.save()
    owner_member = ensure_owner_is_admin_member(project)
    ensure_project_workspace(project)

    for entry in members or []:
        user = entry["user"]
        # El dueño ya quedó como miembro administrador: volver a agregarlo
        # chocaría contra unique_together(project, user). Lo que eligió se
        # aplica a esa membresía, sin sacarle el rol de administrador.
        if user == owner:
            set_member_roles(
                owner_member.id,
                ["administrator", *(entry.get("role_codes") or [])],
            )
            update_member(
                owner_member.id,
                versions_approver=entry.get("versions_approver", False),
            )
            continue

        add_member(
            project,
            user,
            role_codes=entry.get("role_codes"),
            versions_approver=entry.get("versions_approver", False),
        )

    return project


@transaction.atomic
def ensure_project_workspace(project):
    """Deja el proyecto en condiciones de trabajar: versión v0 y repositorio.

    Es el punto único de los dos caminos por los que nace un proyecto:
    `create_project` y el alta desde el admin de Django.

    Es idempotente, así que se puede llamar sobre un proyecto que ya esté
    armado.

    Args:
        project: proyecto a preparar.
    """
    # Import local para no cerrar el ciclo projects.utils <-> versioning.utils.
    from versioning import repository
    from versioning.utils import create_version

    # Todo proyecto arranca en v0, así el primer guardado ya tiene una versión
    # donde colgar su commit.
    if not project.versions.exists():
        create_version(project, version_description="Versión inicial")

    # El repositorio se crea recién cuando la transacción confirmó: si algo
    # falla más adelante no queda un árbol en disco de un proyecto inexistente.
    # `ensure_repo` es idempotente, así que un fallo acá se corrige solo en el
    # primer import de ontología. Por eso `robust`: el fallo se loguea en vez de
    # convertir en un 500 el alta de un proyecto que ya quedó creado.
    transaction.on_commit(lambda: repository.ensure_repo(project), robust=True)


@transaction.atomic
def ensure_owner_is_admin_member(project):
    """Deja al dueño del proyecto como miembro con rol administrador.

    Es idempotente: si la membresía ya existe, solo se asegura el rol. Sin esto
    el dueño podría quedar sin poder entrar a su propio proyecto.

    Args:
        project: proyecto a revisar.

    Returns:
        La membresía del dueño, creada o existente.
    """
    admin_role = Role.objects.get(code="administrator")
    member, _ = ProjectMember.objects.get_or_create(project=project, user=project.owner)
    member.roles.add(admin_role)
    return member


def get_project(project_id):
    """El proyecto con ese id.

    Args:
        project_id: PK del proyecto.

    Returns:
        El proyecto.

    Raises:
        Project.DoesNotExist: si no existe.
    """
    return Project.objects.get(pk=project_id)


def get_project_with_members(project_id):
    """El proyecto con ese id, con sus miembros y roles ya cargados.

    Para serializarlo entero (`_project_payload`) sin una consulta por miembro.

    Args:
        project_id: PK del proyecto.

    Returns:
        El proyecto.

    Raises:
        Project.DoesNotExist: si no existe.
    """
    return _projects_with_members().get(pk=project_id)


def _projects_with_members():
    """La consulta base de proyectos, con miembros y roles ya cargados.

    Serializar un proyecto recorre sus miembros, y de cada uno el usuario y sus
    roles. Sin traerlo todo junto, listar veinte proyectos dispara cientos de
    consultas.

    Returns:
        Un QuerySet de Project sin filtrar, listo para acotar.
    """
    return Project.objects.select_related("owner").prefetch_related(
        "members__user", "members__user__interface_preferences", "members__roles"
    )


def list_projects(owner=None):
    """Los proyectos, opcionalmente solo los de un dueño.

    Args:
        owner: usuario dueño. None trae todos.

    Returns:
        QuerySet de Project con miembros y roles ya cargados.
    """
    qs = _projects_with_members()
    if owner is not None:
        qs = qs.filter(owner=owner)
    return qs

def list_member_projects(user):
    """Los proyectos en los que participa un usuario.

    Args:
        user: el participante.

    Returns:
        QuerySet de Project, sin repetidos: alguien con varios roles en el
        mismo proyecto aparecería una vez por rol.
    """
    return _projects_with_members().filter(members__user=user).distinct()


def update_project(project_id, **fields):
    """Cambia campos de un proyecto y lo valida antes de guardar.

    Args:
        project_id: PK del proyecto.
        **fields: campos a modificar, por nombre.

    Returns:
        El proyecto ya guardado.

    Raises:
        ValidationError: si algún valor no pasa las validaciones del modelo.
    """
    project = get_project(project_id)
    for field, value in fields.items():
        setattr(project, field, value)
    project.full_clean()
    project.save()
    return project


@transaction.atomic
def delete_project(project_id):
    """Borra un proyecto y el repositorio git de sus ontologías.

    El repositorio se borra **después** de que la transacción confirme: si algo
    la revierte, el proyecto sigue existiendo y sus archivos también. Lo mismo
    la ontología que el gateway tenga en memoria, con lo que alguien estuviera
    editando sin guardar: sin soltarla, la seguiría sirviendo.

    Args:
        project_id: PK del proyecto.
    """
    from ontoitera.owl_gateway import forget_project
    from versioning import repository

    project = get_project(project_id)
    # Hay que quedarse con la ruta antes de borrar: Django deja la instancia
    # sin pk después del delete.
    path = repository.repo_path(project)
    project.delete()
    # Después del commit: si la transacción se revierte, el repositorio sigue.
    # `robust`: si la carpeta no se puede borrar, queda en el registro y sigue
    # lo demás. Ya está confirmado, así que una excepción acá le haría creer a
    # quien llama que no se borró nada, y cortaría los pasos que vienen después.
    transaction.on_commit(lambda: forget_project(project_id))
    transaction.on_commit(lambda: remove_tree(path), robust=True)


# ProjectMember

@transaction.atomic
def add_member(project, user, role_codes=None, versions_approver=False):
    """Suma a alguien a un proyecto.

    Es el paso común del alta desde la pantalla de creación y desde la gestión
    de participantes, así que la regla de los superusuarios vale para los dos.

    Args:
        project: proyecto al que se lo agrega.
        user: quien entra.
        role_codes: códigos de rol a asignarle. Sin roles, entra sin permisos.
        versions_approver: si puede aprobar cierres de versión, que es un
            privilegio aparte de los roles.

    Returns:
        La membresía creada.

    Raises:
        ValidationError: si `user` es superusuario, que administra el sistema
            y no participa de proyectos, o si la membresía no es válida.
    """
    if user.is_superuser:
        raise ValidationError(
            "Un superusuario administra el sistema y no participa de proyectos."
        )

    member = ProjectMember(
        project=project, user=user, versions_approver=versions_approver
    )
    member.full_clean(exclude=["roles"])
    member.save()
    if role_codes:
        set_member_roles(member.id, role_codes)
    return member


def get_member(member_id):
    """La membresía con ese id.

    Args:
        member_id: PK de la membresía.

    Returns:
        El ProjectMember.

    Raises:
        ProjectMember.DoesNotExist: si no existe.
    """
    return ProjectMember.objects.get(pk=member_id)


def get_project_member(project, user):
    """La membresía de un usuario en un proyecto.

    Args:
        project: proyecto consultado.
        user: usuario consultado.

    Returns:
        El ProjectMember, o None si esa persona no participa del proyecto.
    """
    return ProjectMember.objects.filter(project=project, user=user).first()


def user_has_project_permission(user, project, permission_code):
    """Si alguien puede hacer algo en un proyecto.

    Los permisos no son del usuario sino de sus roles dentro de ese proyecto:
    la misma persona puede editar en uno y solo mirar en otro.

    Args:
        user: quien intenta.
        project: dónde intenta.
        permission_code: el permiso buscado, por ejemplo `MANAGE_ONTOLOGY`.

    Returns:
        True si participa del proyecto y alguno de sus roles lo incluye.
    """
    return ProjectMember.objects.filter(
        project=project,
        user=user,
        roles__permissions__code=permission_code,
    ).exists()


def list_members(project):
    """Quiénes participan de un proyecto.

    Args:
        project: proyecto consultado.

    Returns:
        QuerySet de ProjectMember.
    """
    return ProjectMember.objects.filter(project=project)


def set_member_roles(member_id, role_codes):
    """Deja al miembro exactamente con esos roles, sacándole los demás.

    Al dueño no se le puede quitar el rol de administrador: quedaría sin poder
    administrar su propio proyecto y sin nadie que pueda devolvérselo.

    Si con los roles nuevos ya no puede editar la ontología y tenía el modo
    edición tomado, se le quita cuando confirma el cambio de roles (ver
    `versioning.editing.revoke`). Va bajo el lock del proyecto: que una cosa
    ocurra sin la otra es justamente dejar un lock huérfano.

    Args:
        member_id: PK de la membresía.
        role_codes: los códigos de rol que le quedan.

    Returns:
        La membresía actualizada.

    Raises:
        ValidationError: al intentar dejar al dueño sin rol administrador.
    """
    # Import local: versioning depende de projects, no al revés.
    from versioning import editing

    member = get_member(member_id)
    if member.user_id == member.project.owner_id and "administrator" not in role_codes:
        raise ValidationError(
            "No se puede quitar el rol administrador al dueño del proyecto"
        )
    roles = Role.objects.filter(code__in=role_codes)
    with project_lock(member.project_id):
        member.roles.set(roles)
        # Se mira el permiso y no el código del rol: puede venirle de otro.
        if not member.has_permission("MANAGE_ONTOLOGY"):
            editing.revoke(member.project, member.user)
    return member


def update_member(member_id, **fields):
    """Cambia campos de una membresía que no sean los roles.

    Los roles van por `set_member_roles`, que tiene su propia validación.

    Args:
        member_id: PK de la membresía.
        **fields: campos a modificar, por nombre.

    Returns:
        La membresía ya guardada.

    Raises:
        ValidationError: si algún valor no pasa las validaciones del modelo.
    """
    member = get_member(member_id)
    for field, value in fields.items():
        setattr(member, field, value)
    member.full_clean(exclude=["roles"])
    member.save()
    return member


def remove_member(member_id):
    """Saca a alguien de un proyecto.

    Si tenía el modo edición tomado, se le quita cuando confirma la
    transacción (ver `versioning.editing.revoke`): el lock apunta al usuario y
    no a la membresía, así que borrar la membresía no lo arrastra.

    Args:
        member_id: PK de la membresía.
    """
    # Import local: versioning depende de projects, no al revés.
    from versioning import editing

    member = get_member(member_id)
    with project_lock(member.project_id):
        editing.revoke(member.project, member.user)
        member.delete()

# Roles y permisos

def list_roles():
    """Los roles que existen, con sus permisos.

    Returns:
        QuerySet de Role con los permisos ya cargados, para poder mostrarlos
        sin una consulta por rol.
    """
    return Role.objects.all().prefetch_related("permissions")


def sync_roles_and_permissions():
    """Siembra los roles y permisos por defecto.

    Los roles de ROLES se **crean o actualizan** (nombre, descripción y permisos
    quedan siempre en sincronía con el código): son los roles "de fábrica". En
    cambio, **no se borra ningún rol**, así que cualquier rol que cree un
    administrador desde fuera de ROLES se conserva intacto.

    El catálogo de permisos sí es fijo (se chequea en el backend): se mantiene
    sincronizado y se podan los que ya no figuran.
    """
    from .roles_and_permissions import PERMISSIONS, ROLES, ROLE_PERMISSIONS

    permission_codes = [code for code, _ in PERMISSIONS]

    permission_map = {}
    for code, name in PERMISSIONS:
        permission, _ = ProjectPermission.objects.get_or_create(
            code=code, defaults={"name": name}
        )
        permission_map[code] = permission

    role_map = {}
    for code, name, description in ROLES:
        role, _created = Role.objects.update_or_create(
            code=code, defaults={"name": name, "description": description}
        )
        role_map[code] = role

    for role_code, permission_codes_for_role in ROLE_PERMISSIONS.items():
        role_map[role_code].permissions.set(
            permission_map[perm_code] for perm_code in permission_codes_for_role
        )

    # Solo se limpia el catálogo fijo de permisos; los roles nunca se borran.
    ProjectPermission.objects.exclude(code__in=permission_codes).delete()


# Vistas de grafo

def visible_graph_views(project, user):
    """Las vistas de grafo que esa persona puede ver en ese proyecto.

    La regla de visibilidad vive acá y en ningún otro lado: las publicas las ve
    todo el proyecto, y las privadas solo quien las creo. Repetirla en cada
    endpoint es como se filtra una privada por accidente.

    Args:
        project: proyecto consultado.
        user: quien mira.

    Returns:
        QuerySet de GraphView.
    """
    return GraphView.objects.filter(project=project).filter(
        models.Q(is_public=True) | models.Q(owner=user)
    )


def get_graph_view(view_id, user):
    """Una vista de grafo, si esa persona puede verla.

    Args:
        view_id: PK de la vista.
        user: quien la pide.

    Returns:
        La vista, o None si no existe o es privada de otra persona. Los dos
        casos devuelven lo mismo a proposito: confirmar que existe una vista
        ajena ya es contar algo de ella.
    """
    view = GraphView.objects.filter(pk=view_id).first()
    if view is None:
        return None
    if view.is_public or view.owner_id == user.pk:
        return view
    return None


@transaction.atomic
def save_graph_view(project, user, *, name, ontology_file, nodes, view_id=None,
                    is_default=None, **fields):
    """Crea una vista de grafo o pisa una existente.

    Args:
        project: proyecto al que pertenece.
        user: quien la guarda. Queda como duenio si es nueva.
        name: como se llama.
        ontology_file: sobre que .owl se armo.
        nodes: las IRIs que estaban en el lienzo.
        view_id: PK de la vista a pisar. None crea una nueva.
        is_default: si es la que abre `user` al entrar a esa ontologia. Es
            preferencia de cada uno, asi que no va en la vista: se anota
            aparte (ver `set_graph_view_default`). None la deja como esta.
        **fields: description, is_public, hidden_node_kinds,
            hidden_edge_kinds y show_edge_labels.

    Returns:
        La vista guardada.

    Raises:
        ValidationError: si no queda ningun nodo, o si otra vista de la
            misma ontologia ya usa ese nombre (ver
            `_ensure_graph_view_name_is_free`).
    """
    if not nodes:
        raise ValidationError("Una vista sin nodos no describe nada.")

    ontology = ontology_named(project, ontology_file)
    if ontology is None:
        raise ValidationError("Esa ontología no está en el proyecto.")

    view = GraphView(project=project, owner=user) if view_id is None else get_graph_view(view_id, user)
    if view is None:
        raise ValidationError("Esa vista no existe.")

    view.name = name.strip()
    view.ontology = ontology
    view.nodes = list(nodes)
    for field, value in fields.items():
        setattr(view, field, value)

    _ensure_graph_view_name_is_free(view)

    view.full_clean()
    view.save()

    if is_default is not None:
        set_graph_view_default(view, user, is_default)

    return view


def _ensure_graph_view_name_is_free(view):
    """Corta si ya hay otra vista con ese nombre al alcance de quien la guarda.

    El constraint de la base tambien lo impide, pero su mensaje es
    "Constraint ... is violated", que no le dice nada a nadie. Aca se
    comprueba antes para poder explicar cual es el problema; el constraint
    queda como red por si dos pedidos llegan a la vez.

    El nombre es unico dentro de una lista, y las listas son tres:

    - las publicas de esa ontologia, que son las mismas para todo el proyecto;
    - las privadas de esa ontologia de cada uno, que no se cuentan contra las
      de los demas: bloquear a alguien por una vista que no puede ver seria
      dejarlo sin motivo visible, y de paso contarle que existe;
    - y no se cruzan entre si, asi que una publica y una privada pueden
      llamarse igual. El selector las muestra bajo PUBLICAS y PRIVADAS, que ya
      las distingue.

    Y es por ontologia y no por proyecto porque el selector lista las del .owl
    abierto: un recorte de pizza.owl y otro de go-basic.owl nunca se ven
    juntos.

    Args:
        view: la vista que se esta por guardar, ya con sus campos puestos.

    Raises:
        ValidationError: si el nombre esta ocupado.
    """
    siblings = GraphView.objects.filter(
        ontology=view.ontology,
        name=view.name,
    )
    if view.pk is not None:
        siblings = siblings.exclude(pk=view.pk)

    siblings = siblings.filter(is_public=view.is_public)
    if not view.is_public:
        siblings = siblings.filter(owner=view.owner)

    if siblings.exists():
        raise ValidationError("Ya existe una vista con ese nombre.")


def set_graph_view_default(view, user, is_default):
    """Marca o desmarca la vista que esa persona abre al entrar a esa ontologia.

    Es de cada uno: que yo abra esta no cambia por donde entra el resto, y por
    eso una privada tambien puede ser la propia. Se guarda aparte de la vista,
    en `PreferenceGraphView`.

    Args:
        view: la vista elegida.
        user: de quien es la preferencia.
        is_default: True para que sea la suya, False para no abrir ninguna.

    Returns:
        Nada.
    """
    if is_default:
        # Una sola por ontologia: elegir esta reemplaza la anterior, que es lo
        # que la persona quiso decir al marcarla.
        PreferenceGraphView.objects.update_or_create(
            user=user,
            ontology_id=view.ontology_id,
            defaults={"view": view, "project_id": view.project_id},
        )
    else:
        # Solo se borra si la elegida es esta: destildar una que no es la suya
        # no tiene por que dejarla sin ninguna.
        PreferenceGraphView.objects.filter(user=user, view=view).delete()


def default_view_ids(project, user):
    """Las vistas que esa persona eligio abrir al entrar, en ese proyecto.

    Vienen todas juntas porque la lista trae varias y preguntarlo vista por
    vista serian tantas consultas como vistas.

    Args:
        project: proyecto consultado.
        user: de quien son las preferencias.

    Returns:
        Set con los PK de las vistas marcadas.
    """
    return set(
        PreferenceGraphView.objects
        .filter(user=user, project=project)
        .values_list("view_id", flat=True)
    )


@transaction.atomic
def update_graph_view(view_id, user, *, is_public=None, is_default=None, nodes=None):
    """Cambia con quien se comparte una vista y si se abre sola, sin tocar el recorte.

    Son las marcas que ya acepta `save_graph_view`, pero sin obligar a mandar
    todo: cambiar de idea sobre con quien se comparte una vista no tendria por
    que obligar a rearmarla y guardarla de nuevo.

    `nodes` es la excepcion, y esta para un caso puntual: cuando se abre una
    vista y la ontologia ya no tiene alguno de sus nodos, se ofrece dejarla al
    dia con lo que quedo. Cambia el recorte sin tocar el nombre ni las marcas.

    Quien puede que cosa:

    - la predeterminada la mueve cada uno para si mismo, porque es su
      preferencia: elegir por donde entro yo no cambia por donde entra el resto;
    - la visibilidad la cambia solo quien la creo. Hacerla privada es
      quedarsela, y ademas una publica sin duenio --la cuenta se borro-- no
      puede volverse privada de nadie: quedaria sin quien la vea ni la borre.

    Args:
        view_id: PK de la vista.
        user: quien la cambia.
        is_public: el nuevo valor, o None para dejarlo como esta.
        is_default: si es la que abre `user` al entrar. None la deja como esta.
        nodes: el recorte nuevo, o None para dejar el que tiene.

    Returns:
        La vista guardada, o None si no existe o es privada de otra persona.

    Raises:
        ValidationError: si quien pide no es duenio y quiere cambiar la
            visibilidad, si al hacerse publica su nombre ya esta ocupado, o si
            se intenta dejarla sin ningun nodo.
    """
    view = get_graph_view(view_id, user)
    if view is None:
        return None

    if is_public is not None and is_public != view.is_public:
        if view.owner_id != user.pk:
            raise ValidationError(
                "Solo quien creo una vista puede cambiar con quien se comparte."
            )
        view.is_public = is_public

    if nodes is not None:
        if not nodes:
            raise ValidationError("Una vista sin nodos no describe nada.")
        view.nodes = list(nodes)

    # Al hacerse publica entra a competir por el nombre con las demas. Misma
    # comprobacion que al guardar, para que el mensaje sea el mismo.
    _ensure_graph_view_name_is_free(view)

    view.full_clean()
    view.save()

    if is_default is not None:
        set_graph_view_default(view, user, is_default)

    return view


def manages_graph_views(project, user):
    """Si `user` puede borrar vistas compartidas que no armo el.

    Se apoya en MANAGE_PROJECT y no en un permiso propio: quien administra el
    proyecto es justamente quien ordena lo que es de todos, y un permiso nuevo
    para una sola accion le agregaria una linea a la pantalla de roles sin
    darle a nadie nada que no pudiera hacer ya.

    Args:
        project: el proyecto de la vista.
        user: quien quiere borrarla.

    Returns:
        True si administra el proyecto.
    """
    member = get_project_member(project, user)
    return member is not None and member.has_permission("MANAGE_PROJECT")


def delete_graph_view(view_id, user):
    """Borra una vista.

    Una compartida la borra quien la armo o quien administra el proyecto. El
    resto no: es de todos para usarla, no para deshacerla, y el trabajo de
    llegar a un recorte util no puede evaporarse porque alguien se confundio de
    boton. Una privada, solo su duenio, y a quien no es suya se le responde
    igual que si no existiera.

    Args:
        view_id: PK de la vista.
        user: quien la borra.

    Returns:
        True si se borro. False si no existe o es privada de otra persona.

    Raises:
        ValidationError: si es una compartida ajena y quien pide no administra
            el proyecto.
    """
    view = get_graph_view(view_id, user)
    if view is None:
        return False

    if view.owner_id != user.pk and not manages_graph_views(view.project, user):
        raise ValidationError(
            "Una vista compartida solo la borra quien la creo o quien administra "
            "el proyecto."
        )

    view.delete()
    return True


# Preguntas de competencia

# Lo más largo que puede ser una pregunta. Una pregunta de competencia es una
# oración: algo mucho más largo es un texto pegado por error.
COMPETENCY_QUESTION_MAX_LENGTH = 1000

# Cuántas se pueden agregar en un pedido. La pantalla deja sumar las que se
# quieran; esto solo ataja un pedido armado a mano con miles.
COMPETENCY_QUESTIONS_PER_REQUEST = 200


def _question_key(text):
    """Cómo se comparan dos preguntas para decir que son la misma.

    Sin distinguir mayúsculas ni espacios de más: "¿Qué pizzas  hay?" y "¿qué
    pizzas hay?" son la misma pregunta escrita dos veces.

    Args:
        text: la pregunta.

    Returns:
        La clave de comparación.
    """
    return " ".join(text.split()).casefold()


def _clean_question(text):
    """La pregunta lista para guardar, o un error que se puede mostrar.

    Args:
        text: lo que llegó del cliente.

    Returns:
        El texto en un solo renglón, sin espacios de más: una pregunta es una
        oración, y así se lista y se exporta igual que se escribió.

    Raises:
        ValidationError: si está vacía, no es texto o es demasiado larga.
    """
    if not isinstance(text, str) or not text.strip():
        raise ValidationError("Una pregunta no puede estar vacía.")
    cleaned = " ".join(text.split())
    if len(cleaned) > COMPETENCY_QUESTION_MAX_LENGTH:
        raise ValidationError(
            f"Una pregunta puede tener hasta {COMPETENCY_QUESTION_MAX_LENGTH} caracteres."
        )
    return cleaned


def list_competency_questions(project):
    """Las preguntas de competencia del proyecto, en orden.

    Args:
        project: el proyecto.

    Returns:
        El queryset, con quien creó y quien modificó cada una ya resueltos.
    """
    return CompetencyQuestion.objects.filter(project=project).select_related(
        "created_by", "updated_by",
    )


@transaction.atomic
def create_competency_questions(project, user, texts):
    """Agrega una o varias preguntas al final de la lista.

    Es todo o nada: si una no sirve, no se agrega ninguna, y el error dice
    cuál. Agregar la mitad dejaría a quien las cargó adivinando cuáles
    entraron.

    Args:
        project: el proyecto.
        user: quien las agrega.
        texts: las preguntas, en el orden en que se escribieron.

    Returns:
        Las preguntas creadas.

    Raises:
        ValidationError: si no vino ninguna, vinieron demasiadas, alguna está
            vacía o es demasiado larga, o repite una que ya está (o a otra del
            mismo pedido).
    """
    if not isinstance(texts, list) or not texts:
        raise ValidationError("Escribí al menos una pregunta.")
    if len(texts) > COMPETENCY_QUESTIONS_PER_REQUEST:
        raise ValidationError(
            f"Se pueden agregar hasta {COMPETENCY_QUESTIONS_PER_REQUEST} preguntas a la vez."
        )

    # La fila del proyecto se bloquea para que dos altas a la vez no tomen la
    # misma posición ni dejen pasar la misma pregunta dos veces.
    Project.objects.select_for_update().filter(pk=project.pk).exists()
    existing = CompetencyQuestion.objects.filter(project=project)
    seen = {_question_key(text) for text in existing.values_list("text", flat=True)}
    last = existing.aggregate(last=models.Max("position"))["last"]
    position = 0 if last is None else last + 1

    created = []
    for text in texts:
        cleaned = _clean_question(text)
        key = _question_key(cleaned)
        if key in seen:
            raise ValidationError(f"La pregunta ya está en la lista: «{cleaned}».")
        seen.add(key)
        created.append(CompetencyQuestion.objects.create(
            project=project,
            text=cleaned,
            position=position,
            created_by=user,
            updated_by=user,
        ))
        position += 1
    return created


def get_competency_question(project, question_id):
    """Una pregunta del proyecto, o None si no existe o es de otro proyecto.

    Args:
        project: el proyecto por el que se pregunta.
        question_id: PK de la pregunta.

    Returns:
        La pregunta, o None.
    """
    return CompetencyQuestion.objects.filter(project=project, pk=question_id).first()


@transaction.atomic
def update_competency_question(question, user, text):
    """Cambia el texto de una pregunta.

    Args:
        question: la pregunta.
        user: quien la cambia.
        text: el texto nuevo.

    Returns:
        La pregunta guardada.

    Raises:
        ValidationError: si el texto no sirve o repite otra pregunta del
            proyecto.
    """
    cleaned = _clean_question(text)
    key = _question_key(cleaned)
    others = CompetencyQuestion.objects.filter(project=question.project).exclude(pk=question.pk)
    if any(_question_key(other) == key for other in others.values_list("text", flat=True)):
        raise ValidationError(f"La pregunta ya está en la lista: «{cleaned}».")

    question.text = cleaned
    question.updated_by = user
    question.save(update_fields=["text", "updated_by", "updated_at"])
    return question
