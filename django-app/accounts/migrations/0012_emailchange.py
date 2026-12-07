import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('accounts', '0011_unique_email'),
    ]

    operations = [
        migrations.CreateModel(
            name='EmailChange',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('new_email', models.EmailField(blank=True, max_length=254, verbose_name='email nuevo')),
                ('code_hash', models.CharField(blank=True, max_length=64, verbose_name='hash del código')),
                ('expires_at', models.DateTimeField(verbose_name='vence el código')),
                ('resend_available_at', models.DateTimeField(verbose_name='próximo reenvío')),
                ('failed_attempts', models.PositiveSmallIntegerField(default=0, verbose_name='intentos fallidos')),
                ('sent_count', models.PositiveSmallIntegerField(default=0, verbose_name='envíos en la ventana')),
                ('sent_window_started_at', models.DateTimeField(verbose_name='inicio de ventana de envíos')),
                ('created_at', models.DateTimeField(auto_now_add=True, verbose_name='creado')),
                ('user', models.OneToOneField(
                    on_delete=django.db.models.deletion.CASCADE,
                    related_name='email_change',
                    to=settings.AUTH_USER_MODEL,
                    verbose_name='usuario',
                )),
            ],
            options={
                'verbose_name': 'Cambio de email',
                'verbose_name_plural': 'Cambios de email',
                'db_table': 'email_changes',
            },
        ),
    ]
