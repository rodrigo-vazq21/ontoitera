from django.db import migrations


def remove_domain_expert(apps, schema_editor):
    """Borra el rol "Especialista del Dominio".

    No tenía permisos, así que nadie pierde nada: quien solo tenía ese rol
    sigue en el proyecto, sin roles, con lo mismo que podía hacer. Sacarlo de
    `roles_and_permissions.py` no alcanza, porque la siembra nunca borra roles.

    De las invitaciones pendientes también se lo quita: al aceptarlas se
    asignan los roles que tienen anotados. Las ya respondidas quedan como
    registro.
    """
    Role = apps.get_model('projects', 'Role')
    ProjectInvitation = apps.get_model('projects', 'ProjectInvitation')

    Role.objects.filter(code='domain_expert').delete()
    pending = ProjectInvitation.objects.filter(
        status='pending', role_codes__contains=['domain_expert'],
    )
    for invitation in pending:
        invitation.role_codes = [
            code for code in invitation.role_codes if code != 'domain_expert'
        ]
        invitation.save(update_fields=['role_codes'])


class Migration(migrations.Migration):

    dependencies = [
        ('projects', '0008_projectinvitation'),
    ]

    operations = [
        migrations.RunPython(remove_domain_expert, migrations.RunPython.noop),
    ]
