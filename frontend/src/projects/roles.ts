import type { ProjectRole } from "./api/projectsApi";
import type { Language } from "../i18n/LanguageContext";

const ROLE_NAMES_ENGLISH: Record<string, string> = {
  administrator: "Project Administrator",
  ontology_expert: "Ontology Engineer",
  data_science: "Data Scientist",
};

/** Roles que ya no existen, para leer la auditoría anterior a que se quitaran:
 * sus registros siguen nombrándolos por el código. */
const RETIRED_ROLE_NAMES: Record<string, { es: string; en: string }> = {
  domain_expert: { es: "Especialista del Dominio", en: "Domain Expert" },
};

const ROLE_DESCRIPTIONS_ENGLISH: Record<string, string> = {
  administrator: "Manages the project, its members, each person's roles, and the competency questions.",
  ontology_expert:
    "Fully edits project ontologies and their competency questions, and can use enrichment tools.",
  data_science:
    "Works with AI tools, manages enrichment configuration and documentation, and the competency questions.",
};

/**
 * Nombre visible de un rol a partir de su codigo.
 *
 * Los miembros traen sus roles como codigos (`member.roles`), mientras que los
 * nombres viven en el catalogo que devuelve /api/projects/roles/. Para los
 * tres roles fijos se ofrece ademas su nombre ingles; los roles creados por
 * administracion conservan el texto que manda el backend.
 *
 * Si el codigo no esta en el catalogo, se busca entre los que se quitaron, y si
 * tampoco, se muestra el codigo crudo, que es mejor que un hueco en blanco.
 */
export function roleName(code: string, roles: ProjectRole[], language: Language = "es") {
  if (language === "en" && ROLE_NAMES_ENGLISH[code]) {
    return ROLE_NAMES_ENGLISH[code];
  }
  return roles.find((role) => role.code === code)?.name ?? RETIRED_ROLE_NAMES[code]?.[language] ?? code;
}

/**
 * Permisos efectivos de un conjunto de roles.
 *
 * El backend no expone "que puedo hacer yo en este proyecto", pero si expone
 * los permisos de cada rol en /api/projects/roles/ y los roles de cada miembro,
 * asi que el permiso se deriva en el cliente en vez de duplicar la tabla
 * ROLE_PERMISSIONS del backend.
 *
 * Es solo para decidir que mostrar: cada endpoint vuelve a validar el permiso.
 */
export function permissionsForRoles(roleCodes: string[], roles: ProjectRole[]) {
  const permissionsByCode = new Map(roles.map((role) => [role.code, role.permissions]));
  const permissions = new Set<string>();

  roleCodes.forEach((code) => {
    permissionsByCode.get(code)?.forEach((permission) => permissions.add(permission));
  });

  return permissions;
}

// Fallback para roles sin descripción cargada: se arma la frase a partir de sus
// permisos (los permisos sí son parte del código, se chequean en el backend).
const PERMISSION_HINTS: Record<string, string> = {
  MANAGE_PARTICIPANTS: "gestionar participantes y roles",
  MANAGE_PROJECT: "editar o eliminar el proyecto",
  MANAGE_ONTOLOGY: "editar la ontologia por completo",
  DELETE_ONTOLOGY: "eliminar ontologias del proyecto",
  MANAGE_COMPETENCY_QUESTIONS: "crear, editar y borrar las preguntas de competencia",
};

/**
 * Descripción legible de un rol para el usuario final.
 *
 * En español la fuente es la `description` que administra el backend. Los
 * tres roles fijos tienen traduccion inglesa; un rol personalizado conserva
 * su descripcion del backend. Si no hay descripción, se arma una frase a
 * partir de sus permisos como respaldo.
 */
export function describeRole(role: ProjectRole, language: Language = "es") {
  if (language === "en" && ROLE_DESCRIPTIONS_ENGLISH[role.code]) {
    return ROLE_DESCRIPTIONS_ENGLISH[role.code];
  }

  if (role.description?.trim()) {
    return role.description;
  }

  const hints = role.permissions
    .map((permission) => PERMISSION_HINTS[permission])
    .filter(Boolean);

  if (hints.length === 0) {
    return "Participa del proyecto sin permisos de administracion.";
  }

  // "a, b y c" en vez de "a y b y c".
  const listed =
    hints.length === 1
      ? hints[0]
      : `${hints.slice(0, -1).join(", ")} y ${hints[hints.length - 1]}`;

  return `Puede ${listed}.`;
}

/** Qué significa el permiso de "aprobar versiones", en clave de usuario final:
 * el sistema es iterativo y aprobar una versión congela ("freeze") el estado
 * actual como punto de referencia al que se puede volver. */
export const VERSIONS_APPROVER_HINT =
  "Congela el estado del proyecto como una iteración de referencia documentada.";

export function versionsApproverHint(language: Language = "es") {
  return language === "en"
    ? "Freezes the project state as a documented reference iteration."
    : VERSIONS_APPROVER_HINT;
}

/** A la gente se la identifica por su nombre; si no lo tiene cargado, se cae al
 * email (usuarios del sistema) o al username (integrantes de un proyecto), en
 * ese orden. El username nunca se muestra si hay una alternativa. */
type Named = { full_name: string; email?: string; username?: string };

/** Cómo nombrar a una persona en pantalla.
 *
 * Prueba nombre completo, email y recién después el nombre de usuario: ese es
 * una credencial de acceso, así que se muestra solo si no hay alternativa.
 *
 * Args:
 *   person: la persona.
 *
 * Returns:
 *   El nombre a mostrar. Nunca vacío.
 */
export function memberDisplayName(person: Named) {
  return person.full_name.trim() || person.email?.trim() || person.username || "Usuario";
}

/** Las iniciales de una persona, para el círculo del avatar.
 *
 * Args:
 *   person: la persona.
 *
 * Returns:
 *   Dos letras si tiene nombre y apellido, una si no.
 */
export function memberInitials(person: Named) {
  const source = memberDisplayName(person);
  const parts = source.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  return source.slice(0, 2).toUpperCase();
}
