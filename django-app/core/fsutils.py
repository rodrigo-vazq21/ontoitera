import os
import shutil
import stat


# Nombre del archivo donde aterriza una subida de ontología hasta que el gateway
# confirma que se puede cargar (ver `editor.views.upload_ontology`). Uno fijo por
# proyecto alcanza porque el modo edición garantiza un solo editor a la vez.
# Es ignorado en el .gitignore de cada repositorio, para que no quede en el árbol de
# trabajo si el proceso se cae a mitad de camino.
STAGED_UPLOAD_NAME = '.upload.tmp'


def remove_tree(path):
    """Borra un árbol de directorios entero, exista o no.

    `shutil.rmtree` a secas no alcanza para los repositorios git: git deja los
    objetos de `.git/` en solo lectura, y en Windows eso corta el borrado a la
    mitad y deja el árbol en un estado intermedio.

    Args:
        path: raíz a borrar.

    Returns:
        True si había algo que borrar, False si la ruta no existía.
    """
    if not os.path.exists(path):
        return False
    shutil.rmtree(path, onexc=_make_writable_and_retry)
    return True


def _make_writable_and_retry(func, path, _exc):
    """Le saca el solo-lectura a un archivo y reintenta borrarlo.

    Es el manejador que `rmtree` invoca cuando una operación falla, y el único
    caso que se espera acá es el permiso de los objetos de git en Windows.

    Args:
        func: la operación que falló (`os.unlink`, `os.rmdir`...).
        path: la ruta sobre la que falló.
        _exc: la excepción original, que no se usa.
    """
    os.chmod(path, stat.S_IWRITE)
    func(path)
