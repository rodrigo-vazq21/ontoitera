from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        ("accounts", "0008_emailverification"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="PasswordReset",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("code_hash", models.CharField(blank=True, max_length=64, verbose_name="hash del código")),
                ("expires_at", models.DateTimeField(verbose_name="vence el código")),
                ("resend_available_at", models.DateTimeField(verbose_name="próximo reenvío")),
                ("failed_attempts", models.PositiveSmallIntegerField(default=0, verbose_name="intentos fallidos")),
                ("sent_count", models.PositiveSmallIntegerField(default=1, verbose_name="envíos en la ventana")),
                ("sent_window_started_at", models.DateTimeField(verbose_name="inicio de ventana de envíos")),
                ("created_at", models.DateTimeField(auto_now_add=True, verbose_name="creado")),
                ("user", models.OneToOneField(on_delete=django.db.models.deletion.CASCADE, related_name="password_reset", to=settings.AUTH_USER_MODEL, verbose_name="usuario")),
            ],
            options={
                "verbose_name": "Recuperación de contraseña",
                "verbose_name_plural": "Recuperaciones de contraseña",
                "db_table": "password_resets",
            },
        ),
    ]
