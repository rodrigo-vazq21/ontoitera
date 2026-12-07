from django.conf import settings
from django.db import migrations
from django.db.models import Count
from django.db.models.functions import Upper


def check_repeated_emails(apps, schema_editor):
    """Corta con los emails repetidos a la vista, si los hay.

    No los resuelve sola: cuál de las cuentas se queda con el email lo tiene que
    decidir alguien.
    """
    User = apps.get_model('auth', 'User')
    repeated = (
        User.objects.using(schema_editor.connection.alias)
        .exclude(email='')
        .annotate(key=Upper('email'))
        .values('key')
        .annotate(total=Count('pk'))
        .filter(total__gt=1)
        .order_by('key')
        .values_list('key', flat=True)
    )
    emails = [email.lower() for email in repeated]
    if emails:
        raise RuntimeError(
            'Hay cuentas con el mismo email. Cambie o vacie el de las que sobren '
            'y vuelva a migrar: ' + ', '.join(emails)
        )


class Migration(migrations.Migration):
    """Un email no puede estar en dos cuentas, sin distinguir mayúsculas.

    Con `UPPER` porque es como compara `iexact`: las búsquedas por email usan el
    mismo índice.
    """

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('accounts', '0010_userpreference_email_notifications_enabled'),
    ]

    operations = [
        migrations.RunPython(check_repeated_emails, migrations.RunPython.noop),
        migrations.RunSQL(
            'CREATE UNIQUE INDEX auth_user_email_ci_unique '
            "ON auth_user (UPPER(email)) WHERE email <> ''",
            'DROP INDEX IF EXISTS auth_user_email_ci_unique',
        ),
    ]
