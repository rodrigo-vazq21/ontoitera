from django.db import migrations, models


def copy_existing_images(apps, schema_editor):
    """Copia al registro los archivos que todavía existen.

    Las rutas rotas se dejan vacías: así la API devuelve ``null`` y el
    frontend muestra el avatar predeterminado en vez de una imagen dañada.
    """
    UserPreference = apps.get_model("accounts", "UserPreference")
    for preference in UserPreference.objects.exclude(profile_image="").iterator():
        image = preference.profile_image
        try:
            if not image or not image.storage.exists(image.name):
                continue
            with image.storage.open(image.name, "rb") as source:
                preference.profile_image_data = source.read()
            preference.profile_image_content_type = "image/webp"
            preference.save(
                update_fields=["profile_image_data", "profile_image_content_type"]
            )
        except OSError:
            # Una referencia a un archivo ausente no debe bloquear el despliegue.
            continue


class Migration(migrations.Migration):
    dependencies = [("accounts", "0004_render_like_protege")]

    operations = [
        migrations.AddField(
            model_name="userpreference",
            name="profile_image_data",
            field=models.BinaryField(
                blank=True,
                editable=False,
                null=True,
                verbose_name="foto de perfil",
            ),
        ),
        migrations.AddField(
            model_name="userpreference",
            name="profile_image_content_type",
            field=models.CharField(
                blank=True,
                default="",
                editable=False,
                max_length=64,
                verbose_name="tipo de la foto de perfil",
            ),
        ),
        migrations.RunPython(copy_existing_images, migrations.RunPython.noop),
        migrations.RemoveField(
            model_name="userpreference",
            name="profile_image",
        ),
    ]
