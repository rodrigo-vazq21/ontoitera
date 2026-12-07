from django.conf import settings
from django.db import models
from django.db.models.functions import Lower

class Project(models.Model):
    """Representa un proyecto en el sistema"""
    name = models.CharField(max_length=255)
    description = models.TextField(blank=True)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="owned_projects"
    )
    creation_date = models.DateTimeField(auto_now_add=True)
 
    class Meta:
        db_table = "projects"
        ordering = ["-creation_date"]
 
    def __str__(self):
        return str(self.name)
 

class ProjectPermission(models.Model):
    """Representa un permiso que puede ser asignado a roles de proyecto"""
    code = models.CharField(max_length=50, unique=True)
    name = models.CharField(max_length=100)

    class Meta:
        db_table = "project_permissions"
        verbose_name = "Permiso de proyecto"
        verbose_name_plural = "Permisos de proyecto"

    def __str__(self):
        return str(self.name)


class Role(models.Model):
    """Representa un rol que puede ser asignado a miembros de proyecto"""
    code = models.CharField(max_length=30, unique=True)
    name = models.CharField(max_length=100)
    # Descripción para el usuario final (qué hace ese rol en el proyecto). Es
    # dato editable desde el admin, no se cablea en el frontend.
    description = models.TextField(blank=True, default="")
    permissions = models.ManyToManyField(
        ProjectPermission,
        related_name="roles",
        blank=True,
    )

    class Meta:
        db_table = "roles"

    def __str__(self):
        return str(self.name)

 
class ProjectMember(models.Model):
    """Representa la relación entre un usuario y un proyecto"""
    project = models.ForeignKey(
        Project, on_delete=models.CASCADE, related_name="members"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="project_memberships"
    )
    roles = models.ManyToManyField(
        Role,
        related_name="members",
        blank=True
    )

    join_date = models.DateTimeField(auto_now_add=True)
    versions_approver = models.BooleanField(
        default=False
    )
 
    class Meta:
        db_table = "project_members"
        unique_together = ("project", "user")
    
    def __str__(self):
        role_names = ", ".join(self.roles.values_list("name", flat=True))
        return f"{self.user} @ {self.project} ({role_names})"

    def has_permission(self, code):
        """Si esta membresía habilita a hacer algo.

        Los permisos no son de la persona sino de los roles que tiene en este
        proyecto, así que la misma persona puede editar en uno y solo mirar en
        otro.

        Args:
            code: el permiso buscado, por ejemplo `MANAGE_ONTOLOGY`.

        Returns:
            True si alguno de sus roles lo incluye.
        """
        return self.roles.filter(permissions__code=code).exists()


class ProjectInvitation(models.Model):
    """Invitación pendiente antes de crear una membresía de proyecto."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pendiente"
        ACCEPTED = "accepted", "Aceptada"
        DECLINED = "declined", "Rechazada"

    project = models.ForeignKey(
        Project, on_delete=models.CASCADE, related_name="invitations"
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="project_invitations",
    )
    invited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="sent_project_invitations",
    )
    role_codes = models.JSONField(default=list)
    versions_approver = models.BooleanField(default=False)
    status = models.CharField(
        max_length=10, choices=Status.choices, default=Status.PENDING
    )
    created_at = models.DateTimeField(auto_now_add=True)
    responded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "project_invitations"
        constraints = [
            models.UniqueConstraint(
                fields=("project", "user"),
                condition=models.Q(status="pending"),
                name="unique_pending_project_invitation",
            ),
        ]

    def __str__(self):
        return f"{self.user} -> {self.project} ({self.status})"


class ProjectOntologyFileQuerySet(models.QuerySet):
    """Consultas sobre las ontologías de un proyecto."""

    def active(self):
        """Las que siguen en el proyecto.

        Returns:
            QuerySet sin las eliminadas.
        """
        return self.filter(deleted_at__isnull=True)

    def named(self, project, filename):
        """La ontología activa que hoy se llama así, si hay una.

        Sin distinguir mayúsculas, como el import: en Windows `Pizza.owl` y
        `pizza.owl` son el mismo archivo.

        Args:
            project: proyecto, o su PK.
            filename: nombre del `.owl`.

        Returns:
            La ontología, o None.
        """
        project_id = getattr(project, "pk", project)
        return (
            self.active()
            .filter(project_id=project_id, filename__iexact=filename or "")
            .order_by("id")
            .first()
        )


class ProjectOntologyFile(models.Model):
    """Una ontología del proyecto, con una identidad que no es su nombre de archivo.

    El nombre del `.owl` se puede cambiar, y una ontología eliminada deja libre
    el suyo para otra. Lo que tiene que seguir apuntando a la misma ontología a
    través de esos cambios —sus guardados, sus vistas de grafo, las
    preferencias de quien la abre— apunta a esta fila y no al nombre.

    El nombre de cada guardado sigue en `ProjectCommit.ontology_file`, y es el
    que tenía el archivo en ese commit: es la ruta con la que git lo encuentra.

    Eliminar no borra la fila: la marca. Su historia sigue en git y en la
    auditoría, y restaurar cualquiera de sus guardados la recupera, con la
    misma identidad.
    """

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="ontology_files",
        verbose_name="proyecto",
    )
    # El nombre de hoy, o el último que tuvo si se eliminó.
    filename = models.CharField(max_length=255, verbose_name="archivo")
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="fecha de creación")
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="creada por",
    )
    deleted_at = models.DateTimeField(null=True, blank=True, verbose_name="fecha de eliminación")
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="eliminada por",
    )

    objects = ProjectOntologyFileQuerySet.as_manager()

    class Meta:
        db_table = "project_ontology_files"
        ordering = ["filename", "id"]
        verbose_name = "Ontología del proyecto"
        verbose_name_plural = "Ontologías del proyecto"
        constraints = [
            # Dos ontologías activas no pueden compartir archivo. Las eliminadas
            # no cuentan: su nombre queda libre para otra.
            models.UniqueConstraint(
                "project",
                Lower("filename"),
                condition=models.Q(deleted_at__isnull=True),
                name="unique_active_ontology_filename",
            ),
        ]

    def __str__(self):
        suffix = " (eliminada)" if self.is_deleted else ""
        return f"{self.filename}{suffix} — {self.project}"

    @property
    def is_deleted(self):
        """Si se eliminó del proyecto.

        Returns:
            True si tiene fecha de eliminación.
        """
        return self.deleted_at is not None


class GraphView(models.Model):
    """Un recorte guardado de la vista de grafo de una ontología.

    El grafo se abre acotado y crece a pedido, así que llegar al recorte útil
    —esta clase, sus vecinas, sin las relaciones de disjunción— es trabajo. Esto
    lo guarda para volver a él, y para que lo use el resto del equipo.

    Se guardan **los nodos del lienzo** y no las expansiones que se hicieron
    para llegar a ellos. Las aristas se reconstruyen pidiéndole al gateway el
    cierre entre esos nodos, así que la vista no depende de por qué camino se
    armó. Una lista de expansiones, en cambio, se rompe en cuanto alguien
    reorganiza la jerarquía.

    Las IRIs que ya no existen se ignoran al abrirla. Fallar dejaría inservible
    cualquier vista guardada apenas alguien borra una clase, que es justo lo que
    el equipo hace todo el tiempo.
    """

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="graph_views",
        verbose_name="proyecto",
    )
    name = models.CharField(max_length=120, verbose_name="nombre")
    description = models.TextField(blank=True, verbose_name="descripción")

    # A qué ontología pertenece. Un proyecto puede tener varias, y un recorte de
    # pizza.owl no significa nada sobre go-basic. Por la ontología y no por el
    # nombre del archivo: renombrarla no la deja sin sus vistas, y otra que
    # después use el nombre de una eliminada no hereda las de aquella.
    ontology = models.ForeignKey(
        ProjectOntologyFile,
        on_delete=models.CASCADE,
        related_name="graph_views",
        verbose_name="ontología",
    )

    # Pública la ve y la usa todo el proyecto; privada, solo quien la creó.
    is_public = models.BooleanField(default=True, verbose_name="pública")

    # SET_NULL y no CASCADE: si se borra la cuenta de quien la creó, una vista
    # pública es trabajo del equipo y tiene que sobrevivir. Una privada sin
    # dueño deja de verla nadie, que es lo correcto: era suya.
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="graph_views",
        verbose_name="creada por",
    )

    # Las IRIs que estaban en el lienzo.
    nodes = models.JSONField(default=list, blank=True, verbose_name="nodos")

    # Los filtros de la pantalla, para que la vista se abra como se guardó.
    hidden_node_kinds = models.JSONField(
        default=list, blank=True, verbose_name="tipos de nodo ocultos")
    hidden_edge_kinds = models.JSONField(
        default=list, blank=True, verbose_name="tipos de arista ocultos")
    show_edge_labels = models.BooleanField(default=True, verbose_name="muestra etiquetas")

    created_at = models.DateTimeField(auto_now_add=True, verbose_name="fecha de creación")
    updated_at = models.DateTimeField(auto_now=True, verbose_name="última modificación")

    class Meta:
        db_table = "project_graph_views"
        ordering = ["name"]
        verbose_name = "Vista de grafo"
        verbose_name_plural = "Vistas de grafo"
        constraints = [
            # Los nombres no se repiten dentro de una misma ontología del
            # proyecto. El selector lista las del .owl abierto, así que ahí es
            # donde dos "Vista principal" no se distinguirían; un recorte de
            # pizza.owl y otro de go-basic.owl nunca se ven juntos.
            models.UniqueConstraint(
                fields=["ontology", "name"],
                condition=models.Q(is_public=True),
                name="unique_public_graph_view_name",
            ),
            # Las privadas se cuentan por dueño y no contra las de los demás.
            # Al revés, alguien recibiría "ya existe una vista con ese nombre"
            # por una que no puede ver, que además de bloquearlo sin motivo
            # visible le estaría contando que existe.
            models.UniqueConstraint(
                fields=["ontology", "owner", "name"],
                condition=models.Q(is_public=False),
                name="unique_private_graph_view_name",
            ),
        ]

    def __str__(self):
        scope = "pública" if self.is_public else f"privada de {self.owner}"
        return f"{self.name} — {self.project} ({scope})"

    @property
    def ontology_file(self):
        """El nombre de hoy del `.owl` al que pertenece.

        Returns:
            El nombre del archivo.
        """
        return self.ontology.filename


class CompetencyQuestion(models.Model):
    """Una pregunta que la ontología del proyecto tiene que poder responder.

    Es como se fija el alcance de una ontología al diseñarla,
    después sirve para comprobar si el modelo cubre lo que se pidió.

    Son del proyecto y no de una ontología: describen qué se quiere modelar,
    aunque el trabajo se reparta en varios .owl.
    """

    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="competency_questions",
        verbose_name="proyecto",
    )
    text = models.TextField(verbose_name="pregunta")
    # El orden en que se listan y se exportan: el de alta.
    position = models.PositiveIntegerField(default=0, verbose_name="posición")

    # SET_NULL y no CASCADE, como en las vistas de grafo: la pregunta es
    # trabajo del equipo y sobrevive a que se borre la cuenta de quien la
    # escribió.
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="competency_questions",
        verbose_name="creada por",
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        verbose_name="modificada por",
    )
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="fecha de creación")
    updated_at = models.DateTimeField(auto_now=True, verbose_name="última modificación")

    class Meta:
        db_table = "project_competency_questions"
        ordering = ["position", "id"]
        verbose_name = "Pregunta de competencia"
        verbose_name_plural = "Preguntas de competencia"

    def __str__(self):
        return f"{self.text[:60]} — {self.project}"
