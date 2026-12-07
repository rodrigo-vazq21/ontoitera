from django.db import models


class EntityNamingPolicy(models.Model):
    """Cómo se arma la IRI de las entidades nuevas de un proyecto.

    Sigue los pasos de la pestaña "New entities" de Protégé: la IRI es
    inicio + separador + final.

    - El inicio es la IRI de la ontología o una escrita a mano.
    - El separador es `#`, `/` o `:`.
    - El final es el nombre que se escribe al crear —`…pizza.owl#Margherita`,
      como en pizza— o un identificador generado —`…/obo/GO_0099999`, como en
      OBO—. Con identificador, lo que se escribe va a la etiqueta, donde se
      puede corregir sin tocar la identidad.

    El identificador es numérico —prefijo, número con ceros a la izquierda y
    sufijo, dentro de un rango opcional— o un UUID. En OBO cada editor tiene
    un rango asignado —el archivo `*-idranges.owl`— para que dos personas no
    generen el mismo número por separado.

    Es del proyecto y no del usuario, a diferencia de Protégé: es una
    propiedad de la ontología, y dos personas del mismo equipo creando con
    políticas distintas la dejarían mezclada. Sin fila, el proyecto nombra por
    nombre en el espacio de la ontología, que es como funcionaba.
    """

    class Mode(models.TextChoices):
        NAME = 'name', 'El nombre que se escribe'
        ID = 'id', 'Un identificador generado'

    class Start(models.TextChoices):
        ONTOLOGY = 'ontology', 'La IRI de la ontología'
        SPECIFIED = 'specified', 'Una IRI especificada'

    class Separator(models.TextChoices):
        HASH = '#', '#'
        SLASH = '/', '/'
        COLON = ':', ':'

    class IdKind(models.TextChoices):
        NUMERIC = 'numeric', 'Numérico correlativo'
        UUID = 'uuid', 'Único global (UUID)'

    project = models.OneToOneField(
        'projects.Project',
        on_delete=models.CASCADE,
        related_name='entity_naming',
    )
    # Con qué termina la IRI.
    mode = models.CharField(max_length=10, choices=Mode.choices, default=Mode.NAME)
    # Con qué empieza.
    iri_start = models.CharField(max_length=10, choices=Start.choices, default=Start.ONTOLOGY)
    # La IRI escrita a mano, sin el separador.
    iri_base = models.CharField(max_length=500, blank=True, default='')
    separator = models.CharField(max_length=1, choices=Separator.choices, default=Separator.HASH)
    id_kind = models.CharField(max_length=10, choices=IdKind.choices, default=IdKind.NUMERIC)
    # Lo que va antes del número: `GO_`.
    id_prefix = models.CharField(max_length=50, blank=True, default='')
    # Lo que va después.
    id_suffix = models.CharField(max_length=50, blank=True, default='')
    # Cuántas cifras lleva el número, completando con ceros a la izquierda.
    id_digits = models.PositiveSmallIntegerField(default=7)
    range_start = models.PositiveBigIntegerField(null=True, blank=True)
    range_end = models.PositiveBigIntegerField(null=True, blank=True)
    # En qué propiedad va lo que se escribe; vacío es `rdfs:label`.
    label_property = models.CharField(max_length=500, blank=True, default='')
    # El idioma de la etiqueta. Vacío es sin idioma, como las etiquetas de GO.
    label_lang = models.CharField(max_length=20, blank=True, default='')
    # Los números ya entregados, para que no vuelvan aunque se borre la
    # entidad: `{clave de la serie: [primero, último]}`. La clave la arma el
    # gateway con el inicio, el prefijo, el sufijo y el rango; dentro de una
    # serie cada número es mayor que el anterior, así que el par alcanza.
    issued_ids = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'política de nombres de entidades'
        verbose_name_plural = 'políticas de nombres de entidades'

    def __str__(self):
        return f'{self.project}: {self.get_mode_display()}'
