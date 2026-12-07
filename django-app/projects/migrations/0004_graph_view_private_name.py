from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('projects', '0003_graph_views'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    # Las privadas pasan a tener su propio nombre unico, contado por duenio y
    # no contra las de los demas: bloquear a alguien por una vista que no puede
    # ver seria dejarlo sin motivo visible, y de paso contarle que existe. Las
    # publicas ya tenian el suyo desde 0003 y no se tocan.
    operations = [
        migrations.AddConstraint(
            model_name='graphview',
            constraint=models.UniqueConstraint(
                condition=models.Q(('is_public', False)),
                fields=('project', 'ontology_file', 'owner', 'name'),
                name='unique_private_graph_view_name',
            ),
        ),
    ]
