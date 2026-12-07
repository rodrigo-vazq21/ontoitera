import time

from django.core.management.base import BaseCommand

from enrichment import services
from projects.models import Project


# Cuánto tiene que tener un temporal para darlo por abandonado. Uno más nuevo
# puede ser de una subida o una descarga que está pasando ahora.
STALE_TEMPORARY_S = 24 * 60 * 60

# Los temporales que dejan la biblioteca (`.subiendo-*.part`), la copia de la
# ontología antes de crear la corrida (`.base-*.owl`) y una descarga cortada
# (`result.trig.part`). Se borran solos al terminar; quedan si el proceso murió.
TEMPORARY_PATTERNS = ('.subiendo-*.part', '.base-*.owl', '*.part')


class Command(BaseCommand):
    """Borra lo que el enriquecimiento ya no va a usar.

    Aplica a todas las corridas la misma regla que se aplica sola al guardar,
    descartar o commitear (ver "Qué se conserva de cada corrida" en
    `enrichment.services`), y borra los temporales abandonados. Sirve para lo
    que quedó de antes de esa regla y para lo que deja un proceso que murió.

    No toca la biblioteca de documentos de los proyectos.
    """

    help = (
        "Borra los archivos de las corridas de enriquecimiento que ya no se van "
        "a usar y los temporales abandonados."
    )

    def handle(self, *args, **options):
        root = services.storage_root()
        if not root.is_dir():
            self.stdout.write("No hay carpeta de enriquecimiento: nada que limpiar.")
            return

        freed = 0
        for project in Project.objects.filter(pk__in=self._project_ids(root)):
            project_freed = services.prune_project_files(project)
            if project_freed:
                self.stdout.write(f"  {project.name}: {self._size(project_freed)}")
            freed += project_freed

        freed += self._remove_stale_temporaries(root)
        self.stdout.write(self.style.SUCCESS(f"Liberado: {self._size(freed)}"))

    @staticmethod
    def _project_ids(root):
        return [int(entry.name) for entry in root.iterdir() if entry.is_dir() and entry.name.isdigit()]

    def _remove_stale_temporaries(self, root):
        """Los temporales de más de un día, en cualquier carpeta del enriquecimiento.

        Returns:
            Cuántos bytes se liberaron.
        """
        cutoff = time.time() - STALE_TEMPORARY_S
        freed = 0
        seen = set()
        for pattern in TEMPORARY_PATTERNS:
            for path in root.rglob(pattern):
                if path in seen or not path.is_file():
                    continue
                seen.add(path)
                stat = path.stat()
                if stat.st_mtime > cutoff:
                    continue
                path.unlink(missing_ok=True)
                freed += stat.st_size
                self.stdout.write(f"  temporal abandonado: {path.relative_to(root)}")
        return freed

    @staticmethod
    def _size(count):
        return f"{count / (1024 * 1024):.1f} MB"
