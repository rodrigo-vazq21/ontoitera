from django.conf import settings
from django.db import models, transaction
from django.utils import timezone
import uuid
from pathlib import Path

from projects.models import GraphView, Project, ProjectOntologyFile


# El orden de idiomas con que arranca toda propiedad, el de Protégé: el idioma
# del sistema, su variante regional, los valores sin idioma ('') y el inglés.
# Acá el idioma es el de la interfaz. Después cada uno lo edita.
DEFAULT_LANGUAGES = ("es", "es-ES", "", "en")


def user_profile_image_path(instance, filename):
    """Ruta histórica usada por la migración 0003.

    El modelo actual guarda la imagen en PostgreSQL; la función debe seguir
    disponible para que una base nueva pueda reproducir las migraciones
    anteriores antes de llegar a esa conversión.
    """
    extension = Path(filename).suffix.lower() or ".webp"
    return f"profiles/{instance.user_id}/{uuid.uuid4().hex}{extension}"


def default_annotations():
    """Las propiedades por las que se nombra de fábrica, con el orden de Protégé.

    Son las de Protégé: `rdfs:label` y, si no hay, `skos:prefLabel`, las dos con
    `DEFAULT_LANGUAGES`. Es una función y no una lista porque el default de un
    `JSONField` tiene que ser algo que se llame: una lista compartida la
    mutaría la primera fila que la toque.

    Returns:
        Una lista nueva de `{iri, languages}`.
    """
    return [
        {"iri": PreferenceProjectDisplay.RDFS_LABEL, "languages": list(DEFAULT_LANGUAGES)},
        {"iri": PreferenceProjectDisplay.SKOS_PREF_LABEL, "languages": list(DEFAULT_LANGUAGES)},
    ]


class UserPreference(models.Model):
    """Preferencias globales de interfaz de una cuenta."""

    SPANISH = "es"
    ENGLISH = "en"
    LANGUAGE_CHOICES = (
        (SPANISH, "Español"),
        (ENGLISH, "English"),
    )
    SMALL = "small"
    MEDIUM = "medium"
    LARGE = "large"
    TEXT_SIZE_CHOICES = (
        (SMALL, "Pequeño"),
        (MEDIUM, "Estándar"),
        (LARGE, "Grande"),
    )
    SYSTEM = "system"
    LIGHT = "light"
    DARK = "dark"
    THEME_CHOICES = (
        (SYSTEM, "Sistema"),
        (LIGHT, "Claro"),
        (DARK, "Oscuro"),
    )

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="interface_preferences",
        verbose_name="usuario",
    )
    language = models.CharField(
        max_length=2,
        choices=LANGUAGE_CHOICES,
        default=SPANISH,
        verbose_name="idioma de la interfaz",
    )
    # La instalación usa PostgreSQL como almacenamiento durable. Guardar acá el
    # WebP ya normalizado evita que la fila apunte a un archivo local que puede
    # desaparecer al cambiar de checkout, reinstalar o desplegar otro proceso.
    profile_image_data = models.BinaryField(
        blank=True,
        null=True,
        editable=False,
        verbose_name="foto de perfil",
    )
    profile_image_content_type = models.CharField(
        max_length=64,
        blank=True,
        default="",
        editable=False,
        verbose_name="tipo de la foto de perfil",
    )
    text_size = models.CharField(
        max_length=8,
        choices=TEXT_SIZE_CHOICES,
        default=MEDIUM,
        verbose_name="tamaño del texto",
    )
    theme = models.CharField(
        max_length=8,
        choices=THEME_CHOICES,
        default=SYSTEM,
        verbose_name="tema visual",
    )
    email_notifications_enabled = models.BooleanField(
        default=False,
        verbose_name="recibe notificaciones por email",
    )

    class Meta:
        db_table = "user_preferences"
        verbose_name = "Preferencia de usuario"
        verbose_name_plural = "Preferencias de usuario"

    def __str__(self):
        return f"{self.user} ({self.language})"

    @classmethod
    def language_for(cls, user):
        """El idioma en que hay que escribirle a alguien.

        Args:
            user: la persona.

        Returns:
            Su idioma, o español si nunca eligió.
        """
        chosen = cls.objects.filter(user=user).values_list("language", flat=True).first()
        return chosen or cls.SPANISH


class EmailVerification(models.Model):
    """Código temporal para activar una cuenta recién registrada.

    Solo se persiste un hash del código: quien acceda a la base no puede usarlo
    para activar la cuenta. Cada nuevo envío reemplaza al anterior.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="email_verification",
        verbose_name="usuario",
    )
    code_hash = models.CharField(max_length=64, verbose_name="hash del código")
    expires_at = models.DateTimeField(verbose_name="vence")
    resend_available_at = models.DateTimeField(verbose_name="próximo reenvío")
    failed_attempts = models.PositiveSmallIntegerField(default=0, verbose_name="intentos fallidos")
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="creado")

    class Meta:
        db_table = "email_verifications"
        verbose_name = "Verificación de email"
        verbose_name_plural = "Verificaciones de email"

    def __str__(self):
        return f"{self.user} — vence {self.expires_at.isoformat()}"

    @classmethod
    def discard_expired_accounts(cls, *, email, username=""):
        """Borra las cuentas que nadie verificó a tiempo y ocupan esos datos.

        Sin esto, un registro que no se completó se queda con el usuario y el
        email para siempre. Solo las que nunca se usaron: una desactivada desde
        el panel no tiene un código pendiente. Antes de que venza el código no
        se tocan, para no sacarle la cuenta a quien se está registrando.

        Necesita una transacción abierta: con la cuenta bloqueada, nadie la
        verifica mientras se la borra.

        Args:
            email: el email que hace falta.
            username: el nombre de usuario que hace falta, si hace falta.
        """
        taken = models.Q(user__email__iexact=email)
        if username:
            taken |= models.Q(user__username=username)
        # Se bloquea solo la cuenta, que es lo primero que bloquean la verificación
        # y el reenvío: en otro orden se trabarían entre sí.
        expired = cls.objects.select_for_update(of=("user",)).select_related("user").filter(
            taken,
            expires_at__lte=timezone.now(),
            user__is_active=False,
            user__is_staff=False,
            user__is_superuser=False,
            user__last_login__isnull=True,
        )
        for verification in expired:
            # Mientras se esperaba el bloqueo pudo salir un código nuevo.
            if not cls.objects.filter(
                pk=verification.pk, expires_at__lte=timezone.now(),
            ).exists():
                continue
            try:
                with transaction.atomic():
                    verification.user.delete()
            except models.ProtectedError:
                # Alguien ya la usó para algo, por ejemplo desde el panel. Queda
                # como está y sus datos siguen ocupados.
                continue


class PasswordReset(models.Model):
    """Código temporal y límites para recuperar una contraseña.

    El código nunca se guarda en claro. Cada envío reemplaza al anterior, pero
    conserva la ventana diaria para impedir que reenviar saltee el límite.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="password_reset",
        verbose_name="usuario",
    )
    code_hash = models.CharField(max_length=64, blank=True, verbose_name="hash del código")
    expires_at = models.DateTimeField(verbose_name="vence el código")
    resend_available_at = models.DateTimeField(verbose_name="próximo reenvío")
    failed_attempts = models.PositiveSmallIntegerField(default=0, verbose_name="intentos fallidos")
    sent_count = models.PositiveSmallIntegerField(default=1, verbose_name="envíos en la ventana")
    sent_window_started_at = models.DateTimeField(verbose_name="inicio de ventana de envíos")
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="creado")

    class Meta:
        db_table = "password_resets"
        verbose_name = "Recuperación de contraseña"
        verbose_name_plural = "Recuperaciones de contraseña"

    def __str__(self):
        return f"{self.user} — vence {self.expires_at.isoformat()}"


class EmailChange(models.Model):
    """El email nuevo que alguien pidió y todavía no confirmó.

    Hasta que ingrese el código, la cuenta sigue con el anterior. Como en
    `PasswordReset`, del código queda solo el hash y los límites de envío
    sobreviven a que se confirme o se cancele: `new_email` vacío es que no hay
    ninguno pendiente.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="email_change",
        verbose_name="usuario",
    )
    new_email = models.EmailField(blank=True, verbose_name="email nuevo")
    code_hash = models.CharField(max_length=64, blank=True, verbose_name="hash del código")
    expires_at = models.DateTimeField(verbose_name="vence el código")
    resend_available_at = models.DateTimeField(verbose_name="próximo reenvío")
    failed_attempts = models.PositiveSmallIntegerField(default=0, verbose_name="intentos fallidos")
    sent_count = models.PositiveSmallIntegerField(default=0, verbose_name="envíos en la ventana")
    sent_window_started_at = models.DateTimeField(verbose_name="inicio de ventana de envíos")
    created_at = models.DateTimeField(auto_now_add=True, verbose_name="creado")

    class Meta:
        db_table = "email_changes"
        verbose_name = "Cambio de email"
        verbose_name_plural = "Cambios de email"

    def __str__(self):
        return f"{self.user} — {self.new_email or 'sin cambio pendiente'}"

    @classmethod
    def pending_for(cls, user):
        """El email nuevo que una cuenta tiene sin confirmar.

        Args:
            user: la cuenta.

        Returns:
            El email, o cadena vacía si no hay ninguno.
        """
        pending = cls.objects.filter(user=user).values_list("new_email", flat=True).first()
        return pending or ""


class PreferenceProjectDisplay(models.Model):
    """Con qué nombre ve un usuario a las entidades de un proyecto.

    Parecido a Protégé: nombre corto, nombre con prefijo, por
    propiedad de anotación y por propiedad de anotación con prefijo. Para las
    dos últimas se guarda una lista ordenada de propiedades, cada una con su
    propia lista ordenada de idiomas; la cadena vacía son los valores sin marca
    de idioma, y una lista vacía acepta cualquiera. Quien las interpreta es el
    gateway (`EntityRendering`).

    Vive en `accounts` y no en `projects` porque lo que guarda es una decisión
    de la persona, no del proyecto: borrar la fila no cambia la ontología ni el
    trabajo de nadie más, solo hace que quien la eligió vuelva a ver el default.

    La ausencia de fila es el nombre corto: el final de la IRI, que es lo único
    que tiene toda entidad.
    """

    SHORT = "short"
    PREFIXED = "prefixed"
    ANNOTATION = "annotation"
    PREFIXED_ANNOTATION = "prefixed_annotation"
    MODES = (
        (SHORT, "Nombre corto de la IRI"),
        (PREFIXED, "Nombre con prefijo"),
        (ANNOTATION, "Por propiedad de anotación"),
        (PREFIXED_ANNOTATION, "Por propiedad de anotación con prefijo"),
    )

    RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label"
    SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel"

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="display_preferences",
        verbose_name="usuario",
    )
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="display_preferences",
        verbose_name="proyecto",
    )
    render_mode = models.CharField(
        max_length=32,
        choices=MODES,
        default=SHORT,
        verbose_name="mostrar como",
    )
    # Se guardan aunque el modo no las use: quien pasa un rato al nombre corto
    # y vuelve no tiene que rehacer su lista de idiomas.
    annotations = models.JSONField(
        default=default_annotations,
        verbose_name="propiedades de anotación",
        help_text="Lista ordenada de {iri, languages}; '' son los valores sin idioma.",
    )

    class Meta:
        db_table = "project_display_preferences"
        verbose_name = "Preferencia de visualización"
        verbose_name_plural = "Preferencias de visualización"
        unique_together = ("user", "project")

    def __str__(self):
        return f"{self.user} — {self.project} ({self.render_mode})"

    @classmethod
    def default_rendering(cls):
        """Lo que ve quien nunca eligió: el nombre corto.

        Returns:
            La configuración, con las propiedades de fábrica para cuando elija
            nombrar por anotación.
        """
        return {"mode": cls.SHORT, "annotations": default_annotations()}

    @classmethod
    def rendering_for(cls, user, project_id):
        """Cómo quiere ver este usuario las entidades del proyecto.

        El editor la consulta en cada carga de sección, así que pide solo las
        dos columnas en vez de traer la fila entera.

        Args:
            user: usuario que mira. Uno anónimo siempre obtiene la de fábrica.
            project_id: PK del proyecto que se está viendo.

        Returns:
            `{"mode": ..., "annotations": [{"iri": ..., "languages": [...]}]}`,
            la forma que entiende el gateway.
        """
        if not getattr(user, "is_authenticated", False):
            return cls.default_rendering()

        chosen = (
            cls.objects.filter(user=user, project_id=project_id)
            .values("render_mode", "annotations")
            .first()
        )
        if chosen is None:
            return cls.default_rendering()
        return {
            "mode": chosen["render_mode"],
            "annotations": chosen["annotations"] or default_annotations(),
        }


class PreferenceGraphView(models.Model):
    """Qué vista de grafo abre cada persona al entrar a una ontología.

    Es una preferencia de cada uno y no del proyecto. Dos personas sobre la
    misma ontología no arrancan por el mismo lado —quien modela las coberturas
    y quien revisa la jerarquía entran por lugares distintos—, así que cada una
    elige el suyo.

    Por eso la marca no vive en la vista. Ahí sería una sola para todo el
    equipo, y tendría que ser pública: nadie puede abrir por defecto algo que
    no ve. Acá una privada puede ser la propia sin que eso signifique nada
    para el resto.

    Vive en `accounts` por lo mismo que `PreferenceProjectDisplay`: lo que
    guarda es una decisión de la persona. Es un modelo aparte y no una columna
    de aquella porque la clave es otra —esta lleva además el archivo— y porque
    apuntar a una vista es una relación, con lo que eso trae: si la vista se
    borra, la preferencia se va con ella.

    Una preferencia que apunta a una vista que dejó de verse —su dueño la hizo
    privada— no se toca: simplemente no encuentra nada al abrir el grafo, y si
    vuelve a compartirse vuelve a valer.
    """

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="graph_view_preferences",
        verbose_name="usuario",
    )
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="graph_view_preferences",
        verbose_name="proyecto",
    )
    # A qué ontología corresponde. Un proyecto puede tener varias, y un recorte
    # de pizza.owl no significa nada sobre go-basic. Por la ontología y no por
    # el nombre del archivo, como la vista: renombrarla no la cambia.
    ontology = models.ForeignKey(
        ProjectOntologyFile,
        on_delete=models.CASCADE,
        related_name="graph_view_preferences",
        verbose_name="ontología",
    )

    view = models.ForeignKey(
        GraphView,
        on_delete=models.CASCADE,
        related_name="chosen_as_default",
        verbose_name="vista",
    )

    class Meta:
        db_table = "preference_graph_views"
        verbose_name = "Preferencia de vista de grafo"
        verbose_name_plural = "Preferencias de vista de grafo"
        # "La que abro al entrar" no puede ser dos.
        unique_together = ("user", "ontology")

    def __str__(self):
        return f"{self.user} abre {self.view.name} en {self.ontology.filename}"
