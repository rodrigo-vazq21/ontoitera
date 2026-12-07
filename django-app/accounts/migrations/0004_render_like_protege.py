""""Mostrar como" pasa a tener las opciones de Protégé.

Antes era un solo texto: `auto` (cualquier etiqueta), `iri` (el final de la
IRI) o un código de idioma. Ahora es un modo y una lista de propiedades de
anotación, cada una con sus idiomas. Las preferencias guardadas se convierten
para que nadie vea otra cosa que la que eligió:

- `auto` es nombrar por `rdfs:label` en cualquier idioma: la lista vacía.
- `iri` es el nombre corto. Los idiomas no se usan en ese modo, y quedan con el
  orden por defecto de Protégé —`es, es-ES, !, en`— por si después se cambia.
- un idioma es nombrar por `rdfs:label` en ese idioma, y por `skos:prefLabel`
  en el mismo si no hay etiqueta.

Las constantes van escritas acá y no importadas del modelo: una migración tiene
que dar siempre el mismo resultado, aunque el modelo cambie después.
"""

from django.db import migrations, models

import accounts.models

RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label"
SKOS_PREF_LABEL = "http://www.w3.org/2004/02/skos/core#prefLabel"
DEFAULT_LANGUAGES = ["es", "es-ES", "", "en"]


def from_label_mode(apps, schema_editor):
    """Convierte cada `label_mode` guardado a modo y propiedades.

    Args:
        apps: los modelos en el estado de esta migración.
        schema_editor: no se usa.
    """
    Preference = apps.get_model("accounts", "PreferenceProjectDisplay")
    for preference in Preference.objects.all():
        mode = preference.label_mode
        if mode == "iri":
            preference.render_mode = "short"
            languages = DEFAULT_LANGUAGES
        elif mode == "auto" or not mode:
            preference.render_mode = "annotation"
            languages = []
        else:
            preference.render_mode = "annotation"
            languages = [mode.lower()]
        preference.annotations = [
            {"iri": RDFS_LABEL, "languages": list(languages)},
            {"iri": SKOS_PREF_LABEL, "languages": list(languages)},
        ]
        preference.save(update_fields=["render_mode", "annotations"])


def to_label_mode(apps, schema_editor):
    """El camino de vuelta, con lo que el texto viejo podía decir.

    Args:
        apps: los modelos en el estado de esta migración.
        schema_editor: no se usa.
    """
    Preference = apps.get_model("accounts", "PreferenceProjectDisplay")
    for preference in Preference.objects.all():
        if preference.render_mode in ("short", "prefixed"):
            preference.label_mode = "iri"
        else:
            first = (preference.annotations or [{}])[0]
            languages = first.get("languages") or []
            preference.label_mode = (
                languages[0] if len(languages) == 1 and languages[0] else "auto")
        preference.save(update_fields=["label_mode"])


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0003_userpreference"),
    ]

    operations = [
        migrations.AddField(
            model_name="preferenceprojectdisplay",
            name="render_mode",
            field=models.CharField(
                choices=[
                    ("short", "Nombre corto de la IRI"),
                    ("prefixed", "Nombre con prefijo"),
                    ("annotation", "Por propiedad de anotación"),
                    ("prefixed_annotation", "Por propiedad de anotación con prefijo"),
                ],
                default="short",
                max_length=32,
                verbose_name="mostrar como",
            ),
        ),
        migrations.AddField(
            model_name="preferenceprojectdisplay",
            name="annotations",
            field=models.JSONField(
                default=accounts.models.default_annotations,
                help_text="Lista ordenada de {iri, languages}; '' son los valores sin idioma.",
                verbose_name="propiedades de anotación",
            ),
        ),
        migrations.RunPython(from_label_mode, to_label_mode),
        migrations.RemoveField(
            model_name="preferenceprojectdisplay",
            name="label_mode",
        ),
    ]
