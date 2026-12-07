# Roles y Permisos

PERMISSIONS = [
    ("MANAGE_PARTICIPANTS", "Gestionar participantes y roles"),
    ("MANAGE_PROJECT", "Editar o eliminar el proyecto"),
    ("MANAGE_ONTOLOGY", "Edición completa de la ontolgía"),
    ("MANAGE_VERSIONS", "Gestionar versiones"),
    ("JUSTIFY_CHANGES", "Justificar los cambios en la auditoría"),
    ("REVERT_ONTOLOGY", "Restaurar la ontología a un estado anterior"),
    ("RUN_ENRICHMENT", "Ejecutar enriquecimientos con la API"),
    ("MANAGE_COMPETENCY_QUESTIONS", "Crear, editar y borrar las preguntas de competencia"),
    ("DELETE_ONTOLOGY", "Eliminar ontologías del proyecto"),
]

# Cada rol trae un nombre y una descripción por defecto para el usuario final.
# Son solo la semilla inicial: una vez creados, name y description se pueden
# editar desde el admin sin tocar el código (el sync no los pisa).
ROLES = [
    (
        "ontology_expert",
        "Ingeniero de Ontología",
        "Edita por completo las ontologías del proyecto y sus preguntas de competencia, y puede utilizar las herramientas de enriquecimiento.",
    ),
    (
        "data_science",
        "Cientifico de Datos",
        "Experto en las herramientas de IA: maneja el módulo de enriquecimiento, su configuración y documentación, y las preguntas de competencia.",
    ),
    (
        "administrator",
        "Administrador del Proyecto",
        "Administra el proyecto, sus integrantes, los roles de cada uno y las preguntas de competencia.",
    ),
]

# Las preguntas de competencia las escriben quienes definen qué tiene que
# poder responder la ontología: quien administra el proyecto, quien la modela y
# quien la usa desde las herramientas de IA. El resto del equipo las lee.
#
# Eliminar una ontología es un permiso aparte de editarla, aunque la semilla se
# lo dé a los mismos roles: se recupera desde la auditoría, pero saca el archivo
# del proyecto para todos, y un rol creado desde el admin puede querer editar
# sin poder eliminar.
ROLE_PERMISSIONS = {
    "administrator": {
        "MANAGE_PARTICIPANTS", "MANAGE_PROJECT", "MANAGE_VERSIONS", "JUSTIFY_CHANGES",
        "REVERT_ONTOLOGY", "MANAGE_COMPETENCY_QUESTIONS",
    },
    "ontology_expert": {
        "MANAGE_ONTOLOGY", "DELETE_ONTOLOGY", "JUSTIFY_CHANGES", "REVERT_ONTOLOGY",
        "MANAGE_COMPETENCY_QUESTIONS", "RUN_ENRICHMENT",
    },
    "data_science": {"JUSTIFY_CHANGES", "MANAGE_COMPETENCY_QUESTIONS", "RUN_ENRICHMENT"},
}
