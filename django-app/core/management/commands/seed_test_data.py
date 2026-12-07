from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError


# Comandos de siembra, en orden de ejecución.
#
# Este es el único lugar donde se listan: `seed-test-data.bat` y el
# `--with-test-data` de `reset_db` los toman de acá, así que agregar uno nuevo
# es una línea y nada más que eso.
#
# Todos tienen que ser idempotentes: se corren sobre bases recién creadas y
# sobre bases con datos, y en ninguno de los dos casos deberían romper.
SEED_COMMANDS = [
    "create_test_users",
]


class Command(BaseCommand):
    """Corre todas las siembras de datos de prueba, en orden.

    Es el unico punto que hay que llamar: agregar una siembra nueva se resuelve
    aca y no en cada script que quiera datos.
    """

    help = "Carga los datos de prueba, corriendo los comandos de siembra en orden."

    def add_arguments(self, parser):
        """Declara las opciones de linea de comandos.

        Args:
            parser: el parser que arma Django.
        """
        parser.add_argument(
            "--only",
            metavar="COMANDO",
            help="Corre un solo comando de siembra en lugar de todos.",
        )

    def handle(self, *args, **options):
        """Corre los comandos de siembra en orden.

        El orden importa: los proyectos necesitan usuarios, y las ontologias
        necesitan proyectos.

        Args:
            *args: sin uso.
            **options: las opciones declaradas en `add_arguments`.
        """
        selected = options["only"]
        if selected and selected not in SEED_COMMANDS:
            raise CommandError(
                f'"{selected}" no es un comando de siembra. '
                f"Disponibles: {', '.join(SEED_COMMANDS)}"
            )

        commands = [selected] if selected else SEED_COMMANDS

        for name in commands:
            self.stdout.write(self.style.MIGRATE_HEADING(f"-> {name}"))
            # Con la salida propagada, quien llama decide adonde va todo (los
            # tests la capturan; en consola sigue yendo a la terminal).
            call_command(name, stdout=self.stdout, stderr=self.stderr)

        self.stdout.write(self.style.SUCCESS("\nDatos de prueba cargados."))
