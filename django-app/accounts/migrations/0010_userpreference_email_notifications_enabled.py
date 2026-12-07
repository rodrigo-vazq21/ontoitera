from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0009_passwordreset'),
    ]

    operations = [
        migrations.AddField(
            model_name='userpreference',
            name='email_notifications_enabled',
            field=models.BooleanField(
                default=False,
                verbose_name='recibe notificaciones por email',
            ),
        ),
    ]
