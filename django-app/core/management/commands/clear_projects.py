from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from audit.models import AuditLog
from core.fsutils import remove_tree
from notifications.models import Notification
from ontoitera.owl_gateway import forget_project
from projects.models import Project


class Command(BaseCommand):
    """Deja el servidor sin proyectos, conservando las cuentas de usuario.

    Se diferencia de `reset_db` en que no toca la base: no la borra ni la vuelve
    a crear, así que los usuarios registrados, sus contraseñas y el catálogo de
    roles siguen en pie. Es lo que hace falta en un entorno desplegado, donde
    volver a crear la base obligaría a que todos se registren de nuevo.

    Por eso tampoco exige DEBUG, a diferencia de `reset_db`: está pensado
    justamente para el servidor. La protección es la confirmación escrita.
    """

    help = (
        "Borra todos los proyectos, sus ontologías y todo lo que cuelga de "
        "ellos, conservando los usuarios y el catálogo de roles."
    )

    CONFIRMATION = "LIMPIAR"

    def add_arguments(self, parser):
        parser.add_argument(
            "--yes",
            action="store_true",
            help="No pedir confirmación (para usar desde un script).",
        )
        parser.add_argument(
            "--keep-notifications",
            action="store_true",
            help=(
                "Conservar las notificaciones. Por defecto se borran: apuntan a "
                "proyectos por id y quedarían señalando a la nada."
            ),
        )

    def handle(self, *args, **options):
        """Borra los proyectos y su rastro, y devuelve la cuenta de lo borrado.

        Args:
            options: opciones de línea de comandos (`yes`, `keep_notifications`).
        """
        db = settings.DATABASES["default"]
        projects = list(Project.objects.values_list("id", "name"))

        if not projects:
            self.stdout.write("No hay proyectos. Nada que borrar.")
            return

        self._confirm(db, projects, options["yes"])

        # Antes de tocar la base: el trabajo sin guardar vive en la JVM, no en
        # el archivo, y el gateway decide qué tiene cargado comparando rutas.
        # Si no se le avisa, sigue sirviendo la ontología de un proyecto cuyo
        # repositorio acabamos de borrar.
        self._forget_in_gateway(projects)

        with transaction.atomic():
            # Un solo delete alcanza para casi todo: los FK a Project son
            # CASCADE, así que se van con él los miembros, el lock de edición,
            # las versiones, sus commits, las evaluaciones de calidad y el
            # historial de auditoría del proyecto. Apoyarse en la cascada y no
            # en una lista de tablas evita que esto quede desactualizado cuando
            # se agregue un modelo nuevo colgado del proyecto.
            _, per_model = Project.objects.all().delete()

            # Notification y AuditLog no tienen FK a Project —la notificación
            # referencia entidades por `entity_type` e `entity_id`—, así que la
            # cascada no las alcanza y hay que borrarlas a mano.
            if not options["keep_notifications"]:
                notifications, _ = Notification.objects.all().delete()
                per_model["notifications.Notification"] = notifications

            logs, _ = AuditLog.objects.all().delete()
            per_model["audit.AuditLog"] = logs

        self._report(per_model)
        self._wipe_repos()

        self.stdout.write(
            self.style.SUCCESS(
                f"\n{len(projects)} proyecto(s) borrados. "
                f"Los usuarios y el catálogo de roles quedaron intactos."
            )
        )

    def _confirm(self, db, projects, skip):
        """Pide confirmación escrita, mostrando qué base y qué se va a borrar.

        Args:
            db: configuración de la base, para nombrarla en el aviso.
            projects: pares (id, nombre) de lo que se va a borrar.
            skip: si es True no pregunta nada.
        """
        if skip:
            return

        self.stdout.write(
            self.style.WARNING(
                f'Se van a BORRAR {len(projects)} proyecto(s) de la base '
                f'"{db["NAME"]}" en {db["HOST"]}, con sus ontologías, versiones, '
                f"historial y métricas. Esto no se puede deshacer."
            )
        )
        for project_id, name in projects:
            self.stdout.write(f"  [{project_id}] {name}")

        answer = input(f'Escribí "{self.CONFIRMATION}" para continuar: ').strip()
        if answer != self.CONFIRMATION:
            raise CommandError("Cancelado.")

    def _forget_in_gateway(self, projects):
        """Suelta en el gateway las ontologías de los proyectos que se van.

        No falla si el gateway está caído: en ese caso no hay nada cargado que
        soltar, así que el borrado puede seguir igual.

        Args:
            projects: pares (id, nombre) de los proyectos a soltar.
        """
        released = sum(1 for project_id, _ in projects if forget_project(project_id))
        self.stdout.write(f"Gateway: {released} ontología(s) liberadas de memoria.")

    def _report(self, per_model):
        """Escribe cuántas filas se borraron de cada modelo.

        Args:
            per_model: mapa de "app.Modelo" a cantidad, como lo devuelve delete().
        """
        self.stdout.write("Filas borradas:")
        for label, count in sorted(per_model.items()):
            if count:
                self.stdout.write(f"  {count:>6}  {label}")

    def _wipe_repos(self):
        """Borra el árbol de repositorios git de ontologías.

        Se borra la raíz entera y no carpeta por carpeta: la aplicación la vuelve
        a crear sola con el primer proyecto nuevo.
        """
        root = settings.ONTOLOGY_REPOS_ROOT
        self.stdout.write(f"Borrando repositorios en {root}...")
        if remove_tree(root):
            self.stdout.write(self.style.SUCCESS("  ok"))
        else:
            self.stdout.write("  no existía, nada que borrar")

        # Lo que devolvió la API de enriquecimiento se identifica igual, por
        # id de proyecto y de corrida: tras reiniciar los ids quedaría ajeno.
        from enrichment.services import storage_root
        remove_tree(storage_root())