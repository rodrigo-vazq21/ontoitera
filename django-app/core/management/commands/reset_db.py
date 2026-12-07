import psycopg
from psycopg import sql

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError
from django.db import connections

from core.fsutils import remove_tree


class Command(BaseCommand):
    """Deja la base y los repositorios como recien instalados.

    Borra y recrea la base, y con ella el arbol de repositorios git: los
    repositorios se ubican por el id del proyecto, y al reiniciarse los ids un
    proyecto nuevo adoptaria el repositorio de uno viejo.
    """

    help = (
        "Borra la base de datos y la vuelve a crear vacía, junto con los "
        "repositorios git de ontologías. Después corre las migraciones."
    )

    def add_arguments(self, parser):
        """Declara las opciones de linea de comandos.

        Args:
            parser: el parser que arma Django.
        """
        parser.add_argument(
            "--yes",
            action="store_true",
            help="No pedir confirmación (para usar desde reset-db.bat).",
        )
        parser.add_argument(
            "--with-test-data",
            action="store_true",
            help="Cargar los datos de prueba al terminar (ver el comando seed_test_data).",
        )
        parser.add_argument(
            "--keep-repos",
            action="store_true",
            help=(
                "No borrar los repositorios de ontologías. Peligroso: los ids "
                "de proyecto vuelven a empezar en 1 y un proyecto nuevo "
                "adoptaría el repositorio de uno viejo."
            ),
        )

    def handle(self, *args, **options):
        """Recrea la base desde cero y, si se pide, la vuelve a sembrar.

        Args:
            *args: sin uso.
            **options: `keep_repos` conserva el arbol de ontologias;
                `with_test_data` corre la siembra al terminar.
        """
        db = settings.DATABASES["default"]
        name = db["NAME"]

        # Guarda contra el peor accidente posible. Esta herramienta es de
        # desarrollo; en un entorno con DEBUG=False no tiene nada que hacer.
        if not settings.DEBUG:
            raise CommandError("reset_db solo puede correr con DEBUG=True.")

        if not options["yes"]:
            self.stdout.write(
                self.style.WARNING(
                    f'Se va a BORRAR la base "{name}" y todos los '
                    f"repositorios de ontologías. Esto no se puede deshacer."
                )
            )
            if input('Escribí "RESET" para continuar: ').strip() != "RESET":
                raise CommandError("Cancelado.")

        self._recreate_database(db, name)

        if options["keep_repos"]:
            self.stdout.write(
                self.style.WARNING("  ! repositorios conservados (--keep-repos)")
            )
        else:
            self._wipe_repos()

        self.stdout.write("Corriendo migraciones...")
        call_command("migrate", verbosity=0)
        self.stdout.write(self.style.SUCCESS("  ok (roles y permisos sembrados)"))

        if options["with_test_data"]:
            # Se delega en seed_test_data en vez de llamar a los comandos de
            # siembra uno por uno: así agregar una siembra nueva no obliga a
            # tocar también este archivo.
            call_command("seed_test_data")

        self.stdout.write(self.style.SUCCESS(f'\nBase "{name}" lista.'))

    def _recreate_database(self, db, name):
        """Borra y vuelve a crear la base, desde la conexion de mantenimiento.

        Una base no se puede soltar desde una conexion abierta contra ella
        misma, asi que esto se hace conectado a `postgres`.

        Args:
            db: la configuracion de la base, de `settings.DATABASES`.
            name: nombre de la base a recrear.
        """
        # Django mantiene su propia conexión abierta contra la base que estamos
        # por borrar; hay que cerrarla antes o el DROP se queda esperándola.
        connections.close_all()

        self.stdout.write(f'Recreando la base "{name}"...')
        with psycopg.connect(
            dbname="postgres",
            user=db["USER"],
            password=db["PASSWORD"],
            host=db["HOST"],
            port=db["PORT"],
            autocommit=True,
        ) as conn:
            # WITH (FORCE) termina las conexiones que queden vivas (típicamente
            # un runserver corriendo en otra ventana). Necesita PostgreSQL 13+.
            conn.execute(
                sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
                    sql.Identifier(name)
                )
            )
            conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        self.stdout.write(self.style.SUCCESS("  ok"))

    def _wipe_repos(self):
        """Borra el arbol de repositorios git de las ontologias.

        Va junto con recrear la base: los repositorios se referencian por el id
        del proyecto, y al reiniciarse los ids un proyecto nuevo adoptaria el
        repositorio de uno viejo.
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