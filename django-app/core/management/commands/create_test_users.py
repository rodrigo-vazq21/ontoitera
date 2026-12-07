from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    """Siembra usuarios de prueba y el superusuario del panel.

    Es para desarrollo local: todos comparten una contrasena escrita en el
    repositorio, asi que no sirve para nada que se publique.
    """

    help = "Crea 20 usuarios de prueba y un superusuario admin, con contraseña común"

    def handle(self, *args, **options):
        """Siembra los usuarios de prueba y el superusuario del panel.

        Es idempotente: los que ya existen no se tocan, asi que se puede correr
        sobre una base a medio sembrar.

        Args:
            *args: sin uso.
            **options: sin uso.
        """
        User = get_user_model()
        default_password = "123"

        users_data = [
            {"username": "user1", "first_name": "Juan", "last_name": "Pérez", "email": "juan.perez@test.com"},
            {"username": "user2", "first_name": "María", "last_name": "González", "email": "maria.gonzalez@test.com"},
            {"username": "user3", "first_name": "Carlos", "last_name": "Rodríguez", "email": "carlos.rodriguez@test.com"},
            {"username": "user4", "first_name": "Ana", "last_name": "López", "email": "ana.lopez@test.com"},
            {"username": "user5", "first_name": "Diego", "last_name": "Martínez", "email": "diego.martinez@test.com"},
            {"username": "user6", "first_name": "Sofía", "last_name": "Ramírez", "email": "sofia.ramirez@test.com"},
            {"username": "user7", "first_name": "Andrés", "last_name": "Fernández", "email": "andres.fernandez@test.com"},
            {"username": "user8", "first_name": "Valentina", "last_name": "Trujillo", "email": "valentina.trujillo@test.com"},
            {"username": "user9", "first_name": "Sebastián", "last_name": "Peña", "email": "sebastian.pena@test.com"},
            {"username": "user10", "first_name": "Paola", "last_name": "Reyes", "email": "paola.reyes@test.com"},
            {"username": "user11", "first_name": "Fernando", "last_name": "Castro", "email": "fernando.castro@test.com"},
            {"username": "user12", "first_name": "Camila", "last_name": "Ortega", "email": "camila.ortega@test.com"},
            {"username": "user13", "first_name": "Nicolás", "last_name": "Morales", "email": "nicolas.morales@test.com"},
            {"username": "user14", "first_name": "Isabella", "last_name": "Cárdenas", "email": "isabella.cardenas@test.com"},
            {"username": "user15", "first_name": "Mateo", "last_name": "Ríos", "email": "mateo.rios@test.com"},
            {"username": "user16", "first_name": "Daniela", "last_name": "Salazar", "email": "daniela.salazar@test.com"},
            {"username": "user17", "first_name": "Javier", "last_name": "Mendoza", "email": "javier.mendoza@test.com"},
            {"username": "user18", "first_name": "Lucía", "last_name": "Quintero", "email": "lucia.quintero@test.com"},
            {"username": "user19", "first_name": "Alejandro", "last_name": "Torres", "email": "alejandro.torres@test.com"},
            {"username": "user20", "first_name": "Ximena", "last_name": "Velasco", "email": "ximena.velasco@test.com"},
        ]

        created_count = 0
        for user_data in users_data:
            user, created = User.objects.get_or_create(
                username=user_data["username"],
                defaults={
                    "first_name": user_data["first_name"],
                    "last_name": user_data["last_name"],
                    "email": user_data["email"],
                },
            )
            if created:
                user.set_password(default_password)
                user.save(update_fields=["password"])
                created_count += 1
            else:
                if not user.check_password(default_password):
                    user.set_password(default_password)
                    user.save(update_fields=["password"])

        admin_created = self._ensure_admin(User, default_password)

        self.stdout.write(
            self.style.SUCCESS(
                f"Se crearon o actualizaron {len(users_data)} usuarios de prueba. Contraseña: {default_password}"
            )
        )
        self.stdout.write(f"Usuarios nuevos: {created_count}")
        self.stdout.write(
            self.style.SUCCESS(
                f"Superusuario 'admin' {'creado' if admin_created else 'ya existía'}. "
                f"Panel: http://127.0.0.1:8000/admin/"
            )
        )

    def _ensure_admin(self, User, password):
        """Deja listo el superusuario del panel de Django.

        Se hace aca y no con `createsuperuser` porque ese pide los datos por
        consola, y esta siembra la corre `reset-db.bat` sin nadie mirando.

        Es solo para desarrollo local: la contrasena es la misma de los usuarios
        de prueba y esta escrita en el repositorio, asi que no sirve para nada
        que se publique.

        Args:
            User: el modelo de usuario del proyecto.
            password: la contrasena a fijarle.

        Returns:
            True si la cuenta se creo ahora, False si ya existia.
        """
        admin, created = User.objects.get_or_create(
            username="admin",
            defaults={
                "email": "admin@test.com",
                "is_staff": True,
                "is_superuser": True,
            },
        )

        # Los permisos se reafirman aunque la fila ya existiera: si "admin"
        # quedó de una corrida vieja como usuario común, sin esto la siembra
        # dice que está y el panel igual lo rechaza.
        changes = []
        if not admin.is_staff:
            admin.is_staff = True
            changes.append("is_staff")
        if not admin.is_superuser:
            admin.is_superuser = True
            changes.append("is_superuser")
        if not admin.check_password(password):
            admin.set_password(password)
            changes.append("password")

        if changes:
            admin.save(update_fields=changes)

        return created
