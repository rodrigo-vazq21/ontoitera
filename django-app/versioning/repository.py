"""Repositorio git por proyecto.

Cada proyecto tiene su propio repositorio en `ONTOLOGY_REPOS_ROOT/<project_id>/`.
Ahí viven los .owl importados al proyecto, y cada import o guardado genera un
commit real de git. La base de datos guarda los metadatos que git no conoce
(qué versión, qué usuario de la aplicación, qué etiqueta v0.x), enlazados por
el hash del commit.

Todo se hace a través de `repo.git.*` en vez de la API de alto nivel de
GitPython: el índice cacheado de `repo.index` se desincroniza cuando se mezclan
las dos formas, y acá interesa que cada llamada sea exactamente el comando git
equivalente.

Este módulo no toma locks ni abre transacciones. Quien lo use es responsable de
serializar los accesos al mismo repositorio (ver `projects.utils.project_lock`).
"""

import os
from contextlib import contextmanager

from django.conf import settings
from django.utils import timezone

from git import Repo
from git.exc import GitCommandError

from core.fsutils import STAGED_UPLOAD_NAME, remove_tree


DEFAULT_BRANCH = "main"

# Identidad que queda como *committer* de todo lo que genera la aplicación. El
# autor de cada commit sí es el usuario real (ver `_author`), que es lo que
# aparece en `git log` y lo que interesa para la trazabilidad.
APP_COMMITTER_NAME = "OntoItera"
APP_COMMITTER_EMAIL = "ontoitera@localhost"

# Prefijo de los trailers que la aplicación escribe en cada mensaje de commit.
# Sirven para reconstruir la relación commit <-> versión sin la base de datos,
# que es lo que permite reparar un commit que quedó huérfano si falló el INSERT.
TRAILER_PREFIX = "Ontoitera-"

GITIGNORE = f"""\
# Estado local del editor: cuál de las ontologías del proyecto está
# seleccionada. Es preferencia de la sesión, no contenido versionable.
.ontology_state.json

# Archivo donde aterriza una subida mientras el gateway decide si puede
# cargarla. Se borra siempre al terminar el import; se ignora para que uno que
# sobreviva a una caída del proceso no trabe el cierre de la versión.
{STAGED_UPLOAD_NAME}

# Donde el gateway escribe un guardado antes de ponerlo en el lugar del archivo
# (`SAVING_SUFFIX` en ProjectOntology.java). Lo mismo: uno que sobreviva a una
# caída no es un cambio.
*.saving
"""


class RepositoryError(Exception):
    """El repositorio del proyecto no existe o no se pudo operar sobre él."""


# Ubicación y ciclo de vida


def repo_path(project):
    """Dónde vive el repositorio git de las ontologías de un proyecto.

    Se ubica por el id y no por el nombre: el nombre se puede cambiar, y el
    directorio quedaría huérfano.

    Args:
        project: proyecto consultado.

    Returns:
        La ruta, exista o no el directorio.
    """
    return settings.ONTOLOGY_REPOS_ROOT / str(project.pk)


def exists(project):
    """Si el proyecto ya tiene su repositorio inicializado.

    Args:
        project: proyecto consultado.

    Returns:
        True si hay un `.git` en su carpeta.
    """
    return (repo_path(project) / ".git").is_dir()


def ensure_repo(project):
    """Deja creado el repositorio del proyecto.

    Es idempetente: sobre uno que ya existe no hace nada, así que se puede
    llamar sin averiguar antes.

    Args:
        project: proyecto a preparar.


    Es idempotente a propósito: se la puede llamar desde cualquier punto de
    entrada sin averiguar antes si el repositorio ya estaba.
    """
    if exists(project):
        return

    path = repo_path(project)
    path.mkdir(parents=True, exist_ok=True)

    with _closing(Repo.init(path, initial_branch=DEFAULT_BRANCH)) as repo:
        _configure(repo)
        # Un commit inicial deja HEAD apuntando a algo desde el minuto cero,
        # así ningún otro punto del código tiene que contemplar el caso "rama
        # sin commits", que en git se comporta distinto a todo lo demás.
        (path / ".gitignore").write_text(GITIGNORE, encoding="utf-8")
        repo.git.add("--", ".gitignore")
        repo.git.commit(
            "-m",
            "Inicializar repositorio del proyecto",
            "--author",
            _author(project.owner),
        )


def open_repo(project):
    """Repositorio abierto del proyecto.

    Devuelve un Repo vivo, así que **hay que cerrarlo**: en Windows los handles
    que deja abiertos GitPython impiden borrar el directorio. Se puede usar
    como context manager (`with open_repo(p) as repo:`), que es lo que hace
    todo este módulo internamente.

    Args:
        project: proyecto cuyo repositorio se abre.

    Returns:
        Un `Repo` abierto, con la identidad de la aplicación ya configurada.

    Raises:
        RepositoryError: si el proyecto todavía no tiene repositorio.
    """
    if not exists(project):
        raise RepositoryError(
            f"El proyecto {project.pk} no tiene repositorio git inicializado."
        )
    repo = Repo(repo_path(project))
    _configure(repo)
    return repo


def delete_repo(project):
    """Borra el repositorio de un proyecto, con toda su historia.

    Va junto con borrar el proyecto: sin esto quedaría un árbol en disco que
    ninguna fila menciona.

    Args:
        project: proyecto cuyo repositorio se borra.

    Returns:
        True si había algo que borrar.
    """
    return remove_tree(repo_path(project))


@contextmanager
def _closing(repo):
    """Cierra el repositorio al salir del bloque, salga como salga.

    En Windows los handles que deja abiertos GitPython impiden borrar el
    directorio después, así que cerrar no es opcional.

    Args:
        repo: repositorio ya abierto.

    Yields:
        El mismo repositorio.
    """
    try:
        yield repo
    finally:
        repo.close()


@contextmanager
def _repo(project):
    """Abre el repositorio del proyecto y garantiza que se cierre al terminar.

    Es la forma en que todo este módulo accede a git.

    Args:
        project: proyecto cuyo repositorio se abre.

    Yields:
        El `Repo` abierto.
    """
    with _closing(open_repo(project)) as repo:
        yield repo


# Lectura del estado


def is_dirty(project):
    """True si hay cambios sin commitear (incluidos archivos nuevos).

    Un .owl recién escrito por el editor y todavía sin guardar cuenta como
    cambio pendiente. Los archivos ignorados no.

    Un solo `git status` y no `repo.is_dirty()`: ese lanza varios subprocesos de
    git, y sobre un repositorio con una ontología de cientos de MB cada uno
    cuesta. Medido sobre un .owl de 23 MB: 350 ms contra 96 ms.

    `--porcelain` ya incluye los archivos sin seguimiento y excluye los
    ignorados, que es exactamente lo que pedía `untracked_files=True`.

    La respuesta se memoriza mientras la huella del repositorio no cambie: el
    editor consulta esto en cada refresco de revisión, cada pocos segundos.
    
    Args:
        project: proyecto consultado.

    Returns:
        True si hay algo sin commitear. False tambien cuando el proyecto no
        tiene repositorio: sin arbol no hay nada pendiente.
    """
    path = repo_path(project)
    fingerprint = _dirty_fingerprint(path)

    if fingerprint is not None:
        remembered = _dirty_state.get(path)
        if remembered is not None and remembered[0] == fingerprint:
            return remembered[1]

    with _repo(project) as repo:
        result = bool(repo.git.status("--porcelain").strip())

    if fingerprint is not None:
        _dirty_state[path] = (fingerprint, result)
    return result


# Última respuesta de `is_dirty`, con la huella con la que se calculó:
# {ruta_del_repo: (huella, resultado)}.
#
# Es una caché por proceso. Con varios workers cada uno arma la suya, lo cual no
# afecta la correctitud: la huella cambia ante cualquier cosa que pueda alterar
# la respuesta.
_dirty_state = {}


def _dirty_fingerprint(path):
    """Huella barata de lo que puede cambiar el estado del árbol de trabajo.

    Tamaño y fecha de cada archivo del proyecto —que se mueven al editar,
    importar o borrar— más los de `.git/index` y `.git/HEAD`, que se mueven al
    guardar. Con eso también se nota un commit hecho por fuera de la aplicación.

    Son `stat` y nada más. Deliberadamente no se lee el hash de HEAD con
    GitPython: construir el objeto Repo cuesta más de 100 ms sobre un
    repositorio con una ontología grande, que es justo lo que se quiere evitar.

    Args:
        path: ruta del repositorio del proyecto.

    Returns:
        Una tupla comparable, o None si no se pudo construir (y entonces no
        conviene memorizar nada).
    """
    try:
        entries = []
        for entry in os.scandir(path):
            if entry.name == ".git" or not entry.is_file():
                continue
            info = entry.stat()
            entries.append((entry.name, info.st_size, info.st_mtime_ns))

        git_dir = path / ".git"
        for name in ("index", "HEAD"):
            try:
                info = (git_dir / name).stat()
                entries.append((name, info.st_size, info.st_mtime_ns))
            except OSError:
                # Que falte es en sí un estado: se registra como tal para que
                # aparecer o desaparecer cuente como cambio.
                entries.append((name, -1, -1))

        return tuple(sorted(entries))
    except OSError:
        return None


def pending_paths(project):
    """Qué archivos tienen cambios sin commitear.

    Args:
        project: proyecto consultado.

    Returns:
        Lista ordenada de rutas relativas a la raíz del repositorio, incluidos
        los archivos que git todavía no sigue.
    """
    with _repo(project) as repo:
        changed = repo.git.diff("--name-only").splitlines()
        return sorted(set(changed) | set(repo.untracked_files))


def last_commit_touching(project, path):
    """El hash del último commit que cambió ese archivo, o '' si ninguno.

    Args:
        project: proyecto consultado.
        path: ruta relativa a la raíz del repositorio.
    """
    if not exists(project):
        return ''
    with _repo(project) as repo:
        try:
            return repo.git.log("-1", "--format=%H", "--", path).strip()
        except GitCommandError:
            # Un repositorio sin commits todavía.
            return ''


def files_in_commit(project, sha):
    """Los archivos que tocó ese commit, relativos a la raíz del repositorio.

    Es lo que resuelve el alcance cuando se restaura "todo lo del commit" en vez
    de un solo archivo.
    
    Args:
        project: proyecto consultado.
        sha: hash del commit.

    Returns:
        Lista ordenada de rutas relativas a la raiz del repositorio.
    """
    with _repo(project) as repo:
        output = repo.git.show("--pretty=", "--name-only", sha)
        return sorted(file_path for file_path in output.splitlines() if file_path.strip())


def head_sha(project):
    """El hash del commit en HEAD.

    Args:
        project: proyecto consultado.

    Returns:
        El hash, o la cadena vacía si el repositorio todavía no tiene commits.
    """
    with _repo(project) as repo:
        try:
            return repo.head.commit.hexsha
        except ValueError:
            return ''


def commits_since(project, sha):
    """Los commits entre ese punto y HEAD, del mas viejo al mas nuevo.

    Es lo que permite verificar que la auditoria cubre un rango antes de
    confiar en ella para reconstruir un estado. Si algun commit de esta lista
    no tiene filas de auditoria —alguien commiteo en el repositorio por fuera
    de la aplicacion, o es historia anterior a que se registraran los axiomas—,
    componer daria un resultado incompleto sin fallar.

    El orden importa: cancelar un axioma que entro y despues salio no da lo
    mismo que al reves.

    Args:
        project: proyecto consultado.
        sha: hash del commit desde el que se mira, sin incluirlo.

    Returns:
        Lista de hashes, del mas viejo al mas nuevo. Vacia si `sha` ya es HEAD
        o si el rango no se puede resolver. Son hashes y no commits porque lo
        unico que hace falta es cruzarlos contra la auditoria.
    """
    with _repo(project) as repo:
        try:
            output = repo.git.rev_list("--reverse", f"{sha}..HEAD")
        except GitCommandError:
            return []
    return [line.strip() for line in output.splitlines() if line.strip()]


def read_file_at(project, sha, path):
    """El contenido de un archivo tal como estaba en ese commit.

    Con 'git show', es lo que permite calcular el diff y decidir si 
    la restauración vale la pena antes de mover un solo byte. Devuelve 
    None si el archivo no existía en ese punto.
    
    Args:
        project: proyecto consultado.
        sha: hash del commit.
        path: ruta del archivo, relativa a la raiz del repositorio.

    Returns:
        El contenido como texto, o None si el archivo no existia en ese punto.
    """
    with _repo(project) as repo:
        try:
            return repo.git.show(f"{sha}:{path}")
        except GitCommandError:
            return None


def write_file_at(project, sha, path, target):
    """Vuelca un archivo tal como estaba en ese commit a otro lugar del disco.

    Hermana de `read_file_at`, para archivos grandes. Aquella devuelve el
    contenido como texto, y sobre go-basic son cien megas decodificados en un
    string de Python, con el último salto de línea recortado. Esta pasa los
    bytes de `git show` directo al archivo, sin decodificar y sin pasar por
    memoria.

    Args:
        project: proyecto consultado.
        sha: hash del commit, o una referencia como "HEAD".
        path: ruta del archivo, relativa a la raíz del repositorio.
        target: dónde escribirlo.

    Se escribe al lado y recién al terminar toma el lugar de `target`: si el
    archivo no existía en ese punto, `target` queda como estaba y no vacío.

    Returns:
        True si lo escribió, False si el archivo no existía en ese punto.
    """
    partial = f"{target}.partial"
    with _repo(project) as repo:
        try:
            with open(partial, 'wb') as output:
                repo.git.show(f"{sha}:{path}", output_stream=output)
        except GitCommandError:
            if os.path.exists(partial):
                os.remove(partial)
            return False
    os.replace(partial, target)
    return True


# Escritura


def restore_paths(project, sha, paths):
    """Deja esos archivos como estaban en ese commit, sin commitear.

    `checkout` y no `revert`: el .owl es un XML grande de una sola pieza, y
    revertir un commit del medio hace una fusión a tres bandas que puede dejar
    marcadores de conflicto adentro del archivo, o sea algo que ni siquiera
    parsea. Restaurar el contenido nunca conflictúa, y es además lo que la gente
    quiere decir con "volver a la versión 0.3".

    La historia no se toca: lo que queda en el árbol se commitea después como un
    commit más.
    
    Args:
        project: proyecto sobre el que se restaura.
        sha: hash del commit del que sale el contenido.
        paths: rutas a restaurar, relativas a la raiz del repositorio.
    """
    with _repo(project) as repo:
        repo.git.checkout(sha, "--", *paths)


def commit_paths(project, user, subject, paths, trailers=None, tag=None):
    """Commitea `paths` y devuelve el hash, o None si no había nada que commitear.

    Devolver None en vez de crear un commit vacío es deliberado: guardar sin
    haber editado nada no debe generar un commit ni consumir un número de
    versión.
    
    Args:
        project: proyecto sobre el que se commitea.
        user: quien firma el commit como autor.
        subject: primera linea del mensaje.
        paths: rutas a incluir, relativas a la raiz del repositorio.
        trailers: pares clave-valor que se agregan al final del mensaje.
        tag: etiqueta liviana a dejar sobre el commit nuevo.

    Returns:
        El hash del commit, o None si no habia nada que commitear.
    """
    ensure_repo(project)
    with _repo(project) as repo:
        repo.git.add("--", *paths)

        if not repo.git.diff("--cached", "--name-only"):
            return None

        repo.git.commit(
            "-m", _build_message(subject, trailers), "--author", _author(user)
        )
        sha = repo.head.commit.hexsha

        if tag:
            repo.git.tag(tag, sha)
        return sha


def create_annotated_tag(project, name, message, user):
    """Etiqueta anotada sobre HEAD, para el cierre de una versión.

    Anotada y no liviana porque el freeze de una versión merece registrar quién
    y cuándo; las etiquetas v0.x de cada commit sí son livianas.
    
    Args:
        project: proyecto sobre el que se etiqueta.
        name: nombre de la etiqueta.
        message: mensaje que queda dentro de la etiqueta.
        user: quien la crea, que queda como committer.
    """
    with _repo(project) as repo:
        with repo.git.custom_environment(
            GIT_COMMITTER_NAME=_display_name(user),
            GIT_COMMITTER_EMAIL=_email(user),
        ):
            repo.git.tag("-a", name, "-m", message)


def delete_tag(project, name):
    """Borra una etiqueta.

    No falla si no esta, asi que sirve para limpiar sin averiguar antes.

    Args:
        project: proyecto consultado.
        name: nombre de la etiqueta.
    """
    with _repo(project) as repo:
        if name in (tag.name for tag in repo.tags):
            repo.git.tag("-d", name)


def move_path(project, old, new):
    """Renombra un archivo del repositorio y deja el cambio en el índice, sin commitear.

    Si solo cambian mayúsculas da dos pasos, por un nombre intermedio: en
    Windows `pizza.owl` y `Pizza.owl` son el mismo archivo, y un `git mv`
    directo entre ellos no siempre se entera.

    Args:
        project: proyecto del repositorio.
        old: nombre actual, relativo a la raíz.
        new: nombre nuevo, relativo a la raíz.
    """
    with _repo(project) as repo:
        if old.casefold() == new.casefold():
            intermediate = f"{new}.renaming"
            repo.git.mv("--", old, intermediate)
            repo.git.mv("--", intermediate, new)
        else:
            repo.git.mv("--", old, new)


def reset_paths_to_head(project, paths):
    """Deja esos archivos como en HEAD, en el índice y en el disco.

    Es la vuelta atrás de una operación que movió o borró archivos y no llegó a
    commitearse. Lo que no está en HEAD se borra del disco; lo que está se
    vuelve a escribir. Se borra primero: en Windows el nombre nuevo de un
    renombre que solo cambia mayúsculas es el mismo archivo que el viejo.

    Args:
        project: proyecto del repositorio.
        paths: rutas relativas a la raíz.
    """
    root = repo_path(project)
    with _repo(project) as repo:
        for path in paths:
            try:
                repo.git.reset("-q", "HEAD", "--", path)
            except GitCommandError:
                # Ni en HEAD ni en el índice: no hay nada que sacar de ahí.
                pass

        in_head = {
            path for path in paths
            if repo.git.ls_tree("--name-only", "HEAD", "--", path).strip()
        }
        for path in paths:
            if path not in in_head:
                (root / path).unlink(missing_ok=True)
        for path in sorted(in_head):
            repo.git.checkout("HEAD", "--", path)


def undo_last_commit(project, tag=None):
    """Deshace el último commit, y su etiqueta si se pasa.

    Se usa cuando el commit de git ya entró pero falló la escritura en la base:
    sin esto quedaría un commit que ninguna fila respalda, y el repositorio y la
    base contarían historias distintas.

    `reset --soft` y no `--hard`: se mueve HEAD hacia atrás pero el árbol de
    trabajo y el índice quedan como estaban antes de commitear, así no se pierde
    nada que el commit no hubiera incluido.

    HEAD~1 siempre existe porque `ensure_repo` deja un commit inicial: por eso
    ningún commit de la aplicación puede ser el primero del repositorio.
    
    Args:
        project: proyecto sobre el que se deshace.
        tag: etiqueta a borrar junto con el commit, si la tenia.
    """
    if tag:
        delete_tag(project, tag)
    with _repo(project) as repo:
        repo.git.reset("--soft", "HEAD~1")


def discard_worktree(project):
    """Descarta los cambios sin commitear y devuelve el hash de rescate.

    Antes de descartar se arma un commit de stash suelto (`git stash create`,
    que no toca el árbol de trabajo) y se lo cuelga de `refs/ontoitera/discarded/`.
    Para la aplicación los cambios están perdidos; para un `git fsck` siguen
    ahí, que es la diferencia entre un incidente y una pérdida definitiva.

    Los archivos que nunca llegaron al índice no entran en el rescate: `git
    stash create` no incluye untracked.
    
    Args:
        project: proyecto cuyo arbol se descarta.

    Returns:
        El hash del commit de rescate, o None si no habia nada que descartar.
    """
    with _repo(project) as repo:
        if not repo.is_dirty(untracked_files=True):
            return None

        rescue_sha = repo.git.stash("create") or None
        if rescue_sha:
            stamp = timezone.now().strftime("%Y%m%dT%H%M%S")
            repo.git.update_ref(f"refs/ontoitera/discarded/{stamp}", rescue_sha)

        repo.git.reset("--hard", "HEAD")
        # -fd sin -x: se van los archivos nuevos pero sobrevive lo ignorado, que
        # es donde el editor guarda qué ontología tenía seleccionada.
        repo.git.clean("-fd")
        return rescue_sha


# Internos


def _configure(repo):
    """Fija la identidad con la que la aplicación commitea.

    Sin esto git toma la del sistema, o falla si no hay ninguna, y el resultado
    pasaría a depender de cómo esté configurada la máquina.

    Args:
        repo: repositorio recién abierto.

    Returns:
        El mismo repositorio, ya configurado.
    """
    with repo.config_writer() as config:
        config.set_value("user", "name", APP_COMMITTER_NAME)
        config.set_value("user", "email", APP_COMMITTER_EMAIL)
    return repo


def _display_name(user):
    """El nombre con el que una persona aparece como autora de un commit.

    Args:
        user: autor del commit.

    Returns:
        Su nombre completo, o el de usuario si no tiene. Nunca vacío.
    """
    name = (user.get_full_name() or user.get_username()).strip()
    # Los ángulos delimitan el mail en la identidad de git; si aparecen en el
    # nombre, git parsea cualquier cosa.
    return name.replace("<", "").replace(">", "") or user.get_username()


def _email(user):
    """El correo con el que una persona firma un commit.

    Git exige uno, así que quien no lo tenga cargado recibe uno interno: sin
    eso el commit no se puede crear.

    Args:
        user: autor del commit.

    Returns:
        Su correo, o uno derivado de su nombre de usuario.
    """
    return (user.email or "").strip() or f"{user.get_username()}@ontoitera.local"


def _author(user):
    """La identidad de autor en el formato que espera git.

    Args:
        user: autor del commit.

    Returns:
        La cadena `Nombre <correo>`.
    """
    return f"{_display_name(user)} <{_email(user)}>"


def _build_message(subject, trailers=None):
    """Arma el mensaje del commit, con sus trailers si los hay.

    Los trailers guardan en el propio commit datos que la base también tiene
    —versión, etiqueta, id de usuario—, así que el repositorio sigue contando
    la historia completa aunque se lo mire sin la aplicación.

    Args:
        subject: la primera línea, que es lo que se ve en el historial.
        trailers: pares clave-valor a agregar al final.

    Returns:
        El mensaje completo.
    """
    if not trailers:
        return subject
    lines = [f"{TRAILER_PREFIX}{key}: {value}" for key, value in trailers.items()]
    return f"{subject}\n\n" + "\n".join(lines)
