import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  BadgeCheck,
  Boxes,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Database,
  EllipsisVertical,
  FileText,
  LoaderCircle,
  MessageCircleQuestion,
  Plus,
  Search,
  Shield,
  SquarePen,
  Star,
  Tag,
  Trash2,
  Users,
  Workflow,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { OntologyGraphView } from "../../ontology/components/OntologyGraphView";
import { searchUsers } from "../../auth/api/authApi";
import type { AuthUser, UserSearchResult } from "../../auth/api/authApi";
import { useClickOutside } from "../../hooks/useClickOutside";
import {
  inviteProjectMember,
  deleteProject,
  fetchMyProjects,
  fetchProjectRoles,
  removeProjectMember,
  setMemberRoles,
  setMemberVersionsApprover,
} from "../api/projectsApi";
import type { Project, ProjectMember, ProjectRole } from "../api/projectsApi";
import { fetchOntologyFiles, fetchOntologyRevision } from "../api/editorApi";
import type { EditingStatus, OntologyFiles } from "../api/editorApi";
import { CompetencyQuestionsCard, CompetencyQuestionsPanel } from "./CompetencyQuestions";
import { useCompetencyQuestions } from "../hooks/useCompetencyQuestions";
import { usePendingInvitations } from "../hooks/usePendingInvitations";
import { CancelInvitationButton, PendingInvitationMark } from "./PendingInvitation";
import {
  clearNavigationSnapshot,
  readNavigationSnapshot,
  writeNavigationSnapshot,
} from "../navigationSnapshot";
import {
  describeRole,
  memberDisplayName,
  permissionsForRoles,
  roleName,
  versionsApproverHint,
} from "../roles";
import { AppLayout } from "./AppLayout";
import type { AppSection } from "./AppLayout";
import { OntologyEditing } from "./OntologyEditing";
import { useEditingLock } from "../hooks/useEditingLock";
import { ProjectPulseContext, usePulse, useProjectPulse } from "../hooks/useProjectPulse";
import { useAccountPulse } from "../hooks/useAccountPulse";
import { useEnrichmentLoad } from "../hooks/useEnrichmentLoad";
import type { EnrichmentLoadOutcome } from "../hooks/useEnrichmentLoad";
import { OntologyEnrichment } from "./OntologyEnrichment";
import { OntologyMetrics } from "./OntologyMetrics";
import { ProjectAudit } from "./ProjectAudit";
import { Dropdown } from "../../components/Dropdown";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ErrorBanner } from "../../components/ErrorBanner";
import { ProjectCreate } from "./ProjectCreate";
import { ProjectEdit } from "./ProjectEdit";
import { ProjectSidebar } from "./ProjectSidebar";
import type { ProjectNav } from "./ProjectSidebar";
import { UserSettings } from "../../auth/components/UserSettings";
import { useLanguage } from "../../i18n/LanguageContext";
import { HelpSection, ProjectHelp } from "./HelpSection";
import { MemberAvatar } from "./MemberAvatar";
import AnimatedContent from "./AnimatedContent";
import type { AnimatedContentProps } from "./AnimatedContent";

/** Lo que el escritorio necesita: quién está conectado y cómo avisarle a la
 *  aplicación de los cambios de sesión. */
type ProjectDashboardProps = {
  user: AuthUser;
  onLogout: () => void;
  onUserUpdated: (user: AuthUser) => void;
};

/** Filtro segun el vinculo del usuario con el proyecto. */
type ProjectTab = "all" | "own" | "member";
/** Por qué criterio se ordena la lista de proyectos. */
type ProjectSort = "recent" | "name";

const PROJECT_TABS: { id: ProjectTab; label: [string, string] }[] = [
  { id: "all", label: ["Todos", "All"] },
  { id: "own", label: ["Propios", "Owned by me"] },
  { id: "member", label: ["En los que participo", "Shared with me"] },
];

// Cada tarjeta usa una de estas tonalidades de portada, ciclando por posicion.
const COVER_VARIANTS = 4;

// La entrada a un proyecto: los bloques de su inicio suben un poco, se enfocan
// y aparecen, uno tras otro. Arranca rapido y frena despacio ("power4.out"):
// se nota enseguida, y el final se asienta sin cortarse.
const WORKSPACE_ENTRANCE = {
  distance: 24,
  blur: 3,
  duration: 0.85,
  ease: "power4.out",
  stagger: 0.06,
} satisfies Partial<AnimatedContentProps>;

// Sin entrada: la misma pieza, sin movimiento ni fundido.
const NO_ENTRANCE = {
  distance: 0,
  animateOpacity: false,
  duration: 0,
} satisfies Partial<AnimatedContentProps>;

/** Fecha en formato dd/mm/yyyy a partir de una cadena ISO. */
function formatDate(iso: string) {
  const date = new Date(iso);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${date.getFullYear()}`;
}

/** El mensaje de un error, sea lo que sea que se haya lanzado.
 *
 * En JavaScript se puede lanzar cualquier cosa, no solo un `Error`, así que hay
 * que comprobarlo antes de leerle el mensaje.
 *
 * Args:
 *   error: lo que se atrapó.
 *   fallback: qué decir si no era un Error con mensaje.
 *
 * Returns:
 *   El mensaje a mostrar.
 */
function errorMessage(error: unknown, fallback: string) {
  if (document.documentElement.lang === "en") return englishError(error, fallback);
  return error instanceof Error ? error.message : fallback;
}

/** Un proyecto en la grilla, con su ícono y su equipo.
 *
 * Args (props):
 *   project: el proyecto.
 *   onOpen: entrar a trabajarlo.
 *
 * Returns:
 *   La tarjeta.
 */
function ProjectCard({
  project,
  colorIndex,
  isFavorite,
  onOpen,
  onToggleFavorite,
}: {
  project: Project;
  colorIndex: number;
  isFavorite: boolean;
  onOpen: () => void;
  onToggleFavorite: () => void;
}) {
  const { t } = useLanguage();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, () => setIsMenuOpen(false), isMenuOpen);

  const memberCount = project.members.length;

  return (
    <article className={`pcard ${isMenuOpen ? "pcard-menu-open" : ""}`}>
      <button
        className={`pcard-cover pcard-cover-${colorIndex % COVER_VARIANTS}`}
        type="button"
        onClick={onOpen}
        aria-label={`${t("Abrir", "Open")} ${project.name}`}
      >
        {isFavorite && <Star className="pcard-fav-mark" aria-hidden="true" />}
      </button>

      <div className="pcard-body">
        <button className="pcard-title" type="button" onClick={onOpen}>
          {project.name}
        </button>
        <p className="pcard-desc">
          {project.description.trim() || t("Sin descripción.", "No description.")}
        </p>

        <div className="pcard-footer">
          <span className="pcard-meta">
            <CalendarDays aria-hidden="true" />
            {t("Creado", "Created")} {formatDate(project.creation_date)}
          </span>
          <div className="pcard-footer-end">
            <span className="pcard-meta">
              <Users aria-hidden="true" />
              {memberCount} {memberCount === 1 ? t("miembro", "member") : t("miembros", "members")}
            </span>
            <div className="pcard-menu-wrap" ref={menuRef}>
              <button
                className="pcard-menu-button"
                type="button"
                aria-label={t("Opciones del proyecto", "Project options")}
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                onClick={() => setIsMenuOpen((open) => !open)}
              >
                <EllipsisVertical aria-hidden="true" />
              </button>
              {isMenuOpen && (
                <div className="pcard-menu" role="menu">
                  <button
                    className="pcard-menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onOpen();
                    }}
                  >
                    {t("Abrir proyecto", "Open project")}
                  </button>
                  <button
                    className="pcard-menu-item"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onToggleFavorite();
                    }}
                  >
                    {isFavorite ? t("Quitar de favoritos", "Remove from favorites") : t("Marcar como favorito", "Add to favorites")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

/** El armazón de una ventana modal.
 *
 * Solo pone el fondo oscurecido y la caja; lo de adentro lo decide quien lo
 * usa, y llega por `children`. Así los distintos modales de esta pantalla
 * comparten apariencia sin repetir su estructura.
 *
 * Args (props):
 *   title: encabezado.
 *   children: el contenido.
 *   onClose: cerrar.
 *
 * Returns:
 *   La ventana.
 */
function Modal({
  title,
  subtitle,
  avatar,
  onClose,
  className = "",
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  avatar?: ReactNode;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className={`modal-card ${className}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className={`modal-header ${avatar ? "modal-header-rich" : ""}`}>
          {avatar}
          <div className="modal-header-text">
            <h2>{title}</h2>
            {subtitle && <p className="modal-subtitle">{subtitle}</p>}
          </div>
          <button className="modal-close" type="button" onClick={onClose} aria-label={t("Cerrar", "Close")}>
            &times;
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

// Icono y color de cada rol para las tarjetas del popup de edición. El nombre y
// la descripción del rol vienen de una única fuente (backend + describeRole);
// esto es solo la capa visual. Los roles no previstos caen a un icono neutro.
const ROLE_ICONS: Record<string, { icon: LucideIcon; tone: string }> = {
  administrator: { icon: Shield, tone: "tone-blue" },
  ontology_expert: { icon: Workflow, tone: "tone-green" },
  data_science: { icon: Database, tone: "tone-violet" },
};

/** El ícono que representa a un rol.
 *
 * Args:
 *   role: el rol.
 *
 * Returns:
 *   Su ícono.
 */
function roleIcon(role: ProjectRole) {
  return ROLE_ICONS[role.code] ?? { icon: Tag, tone: "tone-gray" };
}

/**
 * La ventana para sumar a alguien al proyecto.
 *
 * Busca en el padrón de usuarios y deja elegir con qué roles entra. La búsqueda
 * la resuelve el backend. Se identifica a la gente por nombre y email, usando
 * el username como último recurso cuando ambos faltan.
 *
 * Args (props):
 *   project: a qué proyecto se suma.
 *   roles: los roles disponibles.
 *   onClose: cerrar sin agregar.
 *   pendingUserIds: a quiénes ya se invitó: no se los vuelve a ofrecer.
 *   onAdded: avisar que se envió la invitación.
 *
 * Returns:
 *   La ventana.
 */
function AddMemberModal({
  project,
  roles,
  pendingUserIds,
  onClose,
  onAdded,
}: {
  project: Project;
  roles: ProjectRole[];
  pendingUserIds: Set<number>;
  onClose: () => void;
  onAdded: () => void;
}) {
  const { language, t } = useLanguage();
  const [allUsers, setAllUsers] = useState<UserSearchResult[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState("");
  const [filter, setFilter] = useState("");
  const [selectedUser, setSelectedUser] = useState<UserSearchResult | null>(null);
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [versionsApprover, setVersionsApprover] = useState(false);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const existingUserIds = useMemo(
    () => new Set(project.members.map((member) => member.user_id)),
    [project.members],
  );

  // Sin texto se sugieren colaboradores anteriores; al escribir se busca en el
  // servidor. El pequeño debounce evita un pedido por cada tecla.
  useEffect(() => {
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      setIsLoadingUsers(true);
      setUsersError("");
      setAllUsers([]);
      searchUsers(filter.trim())
        .then((users) => {
          if (!cancelled) setAllUsers(users);
        })
        .catch((err) => {
          if (!cancelled) setUsersError(language === "en" ? englishError(err, "Users could not be loaded") : errorMessage(err, "No se pudieron cargar los usuarios"));
        })
        .finally(() => {
          if (!cancelled) setIsLoadingUsers(false);
        });
    }, filter.trim() ? 250 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [filter, language]);

  const candidates = useMemo(() => {
    const term = filter.trim().toLowerCase();

    return allUsers.filter((user) => {
      if (existingUserIds.has(user.id) || pendingUserIds.has(user.id)) {
        return false;
      }
      if (!term) {
        return true;
      }
      return (
        user.full_name.toLowerCase().includes(term) ||
        user.email.toLowerCase().includes(term) ||
        user.username.toLowerCase().includes(term)
      );
    });
  }, [allUsers, existingUserIds, pendingUserIds, filter]);

  const selectCandidate = (candidate: UserSearchResult) => {
    setSelectedUser(candidate);
    setSelectedRoles([]);
    setVersionsApprover(false);
  };

  const toggleRole = (code: string) => {
    setSelectedRoles((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedUser) {
      setError(t("Elegí un usuario de la lista", "Choose a user from the list"));
      return;
    }

    setIsSaving(true);
    setError("");

    try {
      await inviteProjectMember(project.id, {
        user_id: selectedUser.id,
        role_codes: selectedRoles,
        versions_approver: versionsApprover,
      });
      onAdded();
    } catch (err) {
      setError(language === "en" ? englishError(err, "The member could not be added") : errorMessage(err, "No se pudo agregar al integrante"));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal title={t("Invitar integrante", "Invite member")} onClose={onClose} className="modal-card-wide">
      <form className="modal-form" onSubmit={handleSubmit}>
        <div className="add-member">
          <div className="add-member-search">
            <div className="transfer-filter-wrap">
              <Search className="transfer-filter-icon" aria-hidden="true" />
              <input
                className="transfer-filter"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder={t("Buscar por nombre, email o usuario", "Search by name, email, or username")}
                aria-label={t("Buscar usuarios", "Search users")}
                autoFocus
              />
            </div>
            <div className="transfer-list" aria-label={t("Usuarios del sistema", "System users")}>
              {isLoadingUsers && <p className="transfer-empty">{t("Cargando usuarios...", "Loading users...")}</p>}
              {usersError && <p className="form-error">{usersError}</p>}
              {!isLoadingUsers && !usersError && candidates.length === 0 && (
                <p className="transfer-empty">
                  {filter.trim()
                    ? t("Ningún usuario coincide con el filtro.", "No users match the filter.")
                    : t("No hay colaboradores anteriores para sugerir. Usá el buscador para encontrar a alguien.", "There are no previous collaborators to suggest. Use search to find someone.")}
                </p>
              )}
              {candidates.map((candidate, index) => (
                <button
                  className={`transfer-row ${
                    selectedUser?.id === candidate.id ? "transfer-row-selected" : ""
                  }`}
                  type="button"
                  key={candidate.id}
                  onClick={() => selectCandidate(candidate)}
                  aria-pressed={selectedUser?.id === candidate.id}
                >
                  <MemberAvatar person={candidate} colorIndex={index} />
                  <span className="transfer-row-text">
                    <strong>{memberDisplayName(candidate)}</strong>
                    {candidate.full_name.trim() && <span>{candidate.email}</span>}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="transfer-config add-member-config">
            {!selectedUser ? (
              <div className="transfer-config-empty">
                <Users aria-hidden="true" />
                <p>{t("Elegí a alguien de la lista para asignarle sus roles.", "Choose someone from the list to assign their roles.")}</p>
              </div>
            ) : (
              <>
                <div className="transfer-config-user">
                  <MemberAvatar person={selectedUser} colorIndex={1} />
                  <div>
                    <strong>{memberDisplayName(selectedUser)}</strong>
                    {selectedUser.full_name.trim() && <span>{selectedUser.email}</span>}
                  </div>
                </div>

                <fieldset className="transfer-config-group">
                  <legend>{t("Roles", "Roles")}</legend>
                  <p className="transfer-config-note">
                    {t("Puede tener más de uno. Sin roles, la persona ve el proyecto pero no puede modificar nada.", "A person can have more than one role. Without roles, they can view the project but cannot change anything.")}
                  </p>
                  {roles.map((role) => (
                    <label className="role-option role-option-block" key={role.code}>
                      <input
                        type="checkbox"
                        checked={selectedRoles.includes(role.code)}
                        onChange={() => toggleRole(role.code)}
                      />
                      <span>
                        <strong>{roleName(role.code, roles, language)}</strong>
                        <em>{describeRole(role, language)}</em>
                      </span>
                    </label>
                  ))}
                </fieldset>

                <fieldset className="transfer-config-group">
                  <legend>{t("Versiones", "Versions")}</legend>
                  <label className="role-option role-option-block">
                    <input
                      type="checkbox"
                      checked={versionsApprover}
                      onChange={(event) => setVersionsApprover(event.target.checked)}
                    />
                    <span>
                      <strong>{t("Puede aprobar versiones", "Can approve versions")}</strong>
                      <em>{versionsApproverHint(language)}</em>
                    </span>
                  </label>
                </fieldset>
              </>
            )}
          </div>
        </div>

        {error && <p className="modal-error">{error}</p>}

        <div className="modal-actions">
          <button className="modal-button-ghost" type="button" onClick={onClose}>
            {t("Cancelar", "Cancel")}
          </button>
          <button className="modal-button" type="submit" disabled={isSaving || !selectedUser}>
            {isSaving ? t("Enviando...", "Sending...") : t("Enviar invitación", "Send invitation")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * La ventana para cambiar los roles de un participante.
 *
 * Los roles se reemplazan, no se suman. Al dueño no se le puede quitar el de
 * administrador: quedaría sin poder administrar su propio proyecto.
 *
 * Args (props):
 *   member: a quién se le cambian.
 *   project: el proyecto, para saber quién es el dueño.
 *   roles: los roles disponibles.
 *   onClose: cerrar sin cambiar.
 *   onUpdated: avisar con la membresía actualizada.
 *
 * Returns:
 *   La ventana.
 */
function MemberRolesModal({
  member,
  project,
  roles,
  onClose,
  onChanged,
}: {
  member: ProjectMember;
  project: Project;
  roles: ProjectRole[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { language, t } = useLanguage();
  const [selectedRoles, setSelectedRoles] = useState<string[]>(member.roles);
  const [approver, setApprover] = useState(member.versions_approver);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const isOwner = member.user_id === project.owner_id;

  const toggleRole = (code: string) => {
    setSelectedRoles((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError("");

    try {
      // Solo se persiste lo que cambió, para no disparar notificaciones de más.
      const rolesChanged =
        selectedRoles.length !== member.roles.length ||
        !selectedRoles.every((code) => member.roles.includes(code));
      if (rolesChanged) {
        await setMemberRoles(member.id, selectedRoles);
      }
      if (approver !== member.versions_approver) {
        await setMemberVersionsApprover(member.id, approver);
      }
      onChanged();
    } catch (err) {
      setError(language === "en" ? englishError(err, "The changes could not be saved") : errorMessage(err, "No se pudieron guardar los cambios"));
      setIsSaving(false);
    }
  };

  const handleRemove = async () => {
    setIsSaving(true);
    setError("");

    try {
      await removeProjectMember(member.id);
      onChanged();
    } catch (err) {
      // Se cierra la confirmación para que el error se vea en la ventana.
      setConfirmingRemove(false);
      setError(language === "en" ? englishError(err, "The member could not be removed") : errorMessage(err, "No se pudo quitar al integrante"));
      setIsSaving(false);
    }
  };

  return (
    <>
      <Modal
        title={memberDisplayName(member)}
        subtitle={
          <>
            {/* Es un dato de la persona: va con su nombre. */}
            <span className="role-modal-since">
              <CalendarDays aria-hidden="true" />
              {t("Miembro desde", "Member since")} <strong>{formatDate(member.join_date)}</strong>
            </span>
            {t("Gestioná los roles y permisos de este integrante.", "Manage this member's roles and permissions.")}
          </>
        }
        avatar={<MemberAvatar person={member} className="modal-avatar" />}
        onClose={onClose}
        className="modal-card-role"
      >
        <div className="role-modal">
          <div className="role-modal-head">
            <h3>{t("Roles en el proyecto", "Project roles")}</h3>
            <p>{t("Seleccioná los roles que tendrá dentro del proyecto.", "Select the roles this member will have in the project.")}</p>
          </div>

          <div className="role-card-list">
            {roles.map((role) => {
              const { icon: Icon, tone } = roleIcon(role);
              const checked = selectedRoles.includes(role.code);
              // El dueño conserva siempre el rol de administrador: se ve marcado
              // pero no se puede desmarcar.
              const lockedAdmin = isOwner && role.code === "administrator";

              return (
                <label
                  className={`role-card ${checked ? "role-card-selected" : ""} ${
                    lockedAdmin ? "role-card-locked" : ""
                  }`}
                  key={role.code}
                >
                  <span className={`role-card-icon ${tone}`}>
                    <Icon aria-hidden="true" />
                  </span>
                  <span className="role-card-text">
                    <strong>{roleName(role.code, roles, language)}</strong>
                    <span>{describeRole(role, language)}</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={lockedAdmin}
                    onChange={() => toggleRole(role.code)}
                  />
                </label>
              );
            })}
          </div>

          <div className="role-modal-head">
            <h3>{t("Aprobación de versiones", "Version approval")}</h3>
          </div>

          <label className={`role-card ${approver ? "role-card-selected" : ""}`}>
            <span className="role-card-icon tone-blue">
              <BadgeCheck aria-hidden="true" />
            </span>
            <span className="role-card-text">
              <strong>{t("Puede aprobar versiones", "Can approve versions")}</strong>
              <span>{versionsApproverHint(language)}</span>
            </span>
            <input
              type="checkbox"
              checked={approver}
              onChange={(event) => setApprover(event.target.checked)}
            />
          </label>

          {isOwner && (
            <p className="role-modal-note">
              {t("Dueño del proyecto: conserva siempre el rol de administrador.", "Project owner: always retains the administrator role.")}
            </p>
          )}

          {error && <p className="modal-error">{error}</p>}

          <div className="modal-actions">
            {!isOwner && (
              <button
                className="modal-button-danger role-modal-remove"
                type="button"
                onClick={() => setConfirmingRemove(true)}
                disabled={isSaving}
              >
                <Trash2 aria-hidden="true" />
                {t("Eliminar del proyecto", "Remove from project")}
              </button>
            )}
            <button className="modal-button-ghost" type="button" onClick={onClose} disabled={isSaving}>
              {t("Cancelar", "Cancel")}
            </button>
            <button className="modal-button" type="button" onClick={handleSave} disabled={isSaving}>
              {isSaving ? t("Guardando...", "Saving...") : t("Guardar cambios", "Save changes")}
            </button>
          </div>
        </div>
      </Modal>
      {/* Al lado de la ventana y no adentro: el fondo de la ventana la cierra
          con un clic, y el de la confirmación quedaría debajo. */}
      {confirmingRemove && (
        <ConfirmDialog
          danger
          title={t("Eliminar del proyecto", "Remove from project")}
          confirmLabel={t("Eliminar", "Remove")}
          busy={isSaving}
          onCancel={() => setConfirmingRemove(false)}
          onConfirm={() => void handleRemove()}
        >
          <p>
            {t(
              `¿Eliminar a ${memberDisplayName(member)} del proyecto? Va a dejar de tener acceso a él.`,
              `Remove ${memberDisplayName(member)} from the project? They will no longer have access to it.`,
            )}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

/**
 * El escritorio: la pantalla que envuelve a todo lo demás una vez adentro.
 *
 * Es la que decide qué se está mirando —la lista de proyectos, un proyecto
 * abierto, la configuración— y mantiene ese estado mientras dure la sesión.
 *
 * Acá vive `useEditingLock`, y no dentro del editor, a propósito: el modo
 * edición tiene que sobrevivir a que la persona se vaya a mirar otra pantalla.
 * Si el hook estuviera en el editor, cambiar de pestaña cortaría el heartbeat y
 * el lock vencería mientras la persona sigue trabajando.
 *
 * Args (props):
 *   user: quien está conectado.
 *   onLogout: cerrar sesión.
 *   onUserUpdated: avisar si cambian sus datos.
 *
 * Returns:
 *   La sección que corresponda.
 */
/**
 * El aviso de la carga de un resultado de enriquecimiento en el editor, arriba
 * de cualquier pestaña del proyecto.
 *
 * Mientras carga dice que no conviene editar (la carga se cancela para no pisar
 * esos cambios); al terminar dice cómo salió y ofrece ir al editor.
 *
 * Args (props):
 *   loadingRunId: la corrida que se está cargando, o null.
 *   notice: cómo terminó la última carga, si todavía no se cerró el aviso.
 *   inEditor: si ya se está en la pestaña de edición.
 *   onOpenEditor: lleva al editor.
 *   onDismiss: cierra el aviso.
 *
 * Returns:
 *   El aviso, o nada.
 */
function EnrichmentLoadBanner({
  loadingRunId,
  notice,
  inEditor,
  onOpenEditor,
  onDismiss,
}: {
  loadingRunId: number | null;
  notice: EnrichmentLoadOutcome | null;
  inEditor: boolean;
  onOpenEditor: () => void;
  onDismiss: () => void;
}) {
  const { t } = useLanguage();

  if (loadingRunId !== null) {
    return (
      <p className="en-banner en-banner-info project-banner" role="status">
        <LoaderCircle className="en-spin" aria-hidden="true" />
        <span>
          {t(
            `Se está cargando en el editor el resultado del enriquecimiento #${loadingRunId}. No edites la ontología mientras tanto: la carga se cancelaría para no pisar esos cambios.`,
            `The result of enrichment #${loadingRunId} is being loaded into the editor. Do not edit the ontology meanwhile: the load would be cancelled so as not to overwrite those changes.`,
          )}
        </span>
      </p>
    );
  }

  if (notice === null) return null;

  return (
    <div
      className={`en-banner ${notice.loaded ? "en-banner-success" : "en-banner-error"} project-banner`}
      role="status"
    >
      {notice.loaded ? <Check aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
      <span>
        {notice.loaded
          ? t(
              `El resultado del enriquecimiento #${notice.runId} ya está cargado en el editor, listo para revisar.`,
              `The result of enrichment #${notice.runId} is now loaded in the editor, ready to review.`,
            )
          : t(
              `No se pudo cargar en el editor el resultado del enriquecimiento #${notice.runId}: ${notice.error}`,
              `The result of enrichment #${notice.runId} could not be loaded into the editor: ${notice.error}`,
            )}
      </span>
      <span className="project-banner-actions">
        {notice.loaded && !inEditor && (
          <button className="button-ghost" type="button" onClick={onOpenEditor}>
            {t("Ir al editor", "Go to the editor")}
          </button>
        )}
        <button
          className="project-banner-close"
          type="button"
          onClick={onDismiss}
          aria-label={t("Cerrar el aviso", "Dismiss")}
          title={t("Cerrar el aviso", "Dismiss")}
        >
          <X aria-hidden="true" />
        </button>
      </span>
    </div>
  );
}

/** Una carga de ontología que pidió esta pantalla, con su inicio en el reloj local. */
type LocalOntologyLoad = { projectId: number; file: string; since: number };

/**
 * Los segundos desde `since`, que avanzan solos mientras haya algo que contar.
 *
 * Args:
 *   since: el inicio, en milisegundos del reloj local, o null.
 *
 * Returns:
 *   Los segundos enteros transcurridos; 0 sin inicio.
 */
function useElapsedSeconds(since: number | null) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (since === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [since]);

  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

/** "8 s", "2 min 05 s". */
function formatElapsed(seconds: number) {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}

/**
 * El aviso de que se está cargando una ontología en el proyecto, arriba de
 * cualquier pestaña y para todos los que lo miran.
 *
 * Una ontología grande tarda minutos, y mientras tanto el editor, el grafo y
 * las métricas esperan sin decir por qué. Quien la carga lo ve desde que elige
 * el archivo, antes de que termine de subir; los demás, por el pulso, apenas el
 * servidor empieza a cargarla.
 *
 * El tiempo transcurrido queda fuera de lo que leen los lectores de pantalla:
 * cambia cada segundo, y se anunciaría cada vez.
 *
 * Args (props):
 *   local: la carga que pidió esta pantalla, si la hay.
 *   lock: el modo edición según el pulso, con la carga que anunció el servidor.
 *
 * Returns:
 *   El aviso, o nada.
 */
function OntologyLoadBanner({
  local,
  lock,
}: {
  local: LocalOntologyLoad | null;
  lock: EditingStatus | null;
}) {
  const { t } = useLanguage();
  const announced = lock?.loading ?? null;
  const file = local?.file ?? announced?.file ?? null;
  const since = local?.since ?? (announced ? Date.parse(announced.since) : null);
  const seconds = useElapsedSeconds(since);

  if (file === null) return null;

  const who = lock?.locked_by_name || lock?.locked_by || t("Otra persona", "Someone else");

  return (
    <p className="en-banner en-banner-info project-banner" role="status">
      <LoaderCircle className="en-spin" aria-hidden="true" />
      <span>
        {local !== null || lock?.locked_by_me
          ? t(
              `Cargando la ontología «${file}». Si es grande puede tardar unos minutos, y mientras tanto el editor, el grafo y las métricas van a tardar en responder.`,
              `Loading the ontology "${file}". A large one can take a few minutes, and meanwhile the editor, the graph and the metrics will be slow to respond.`,
            )
          : t(
              `${who} está cargando la ontología «${file}». Hasta que termine, el editor, el grafo y las métricas van a tardar en responder.`,
              `${who} is loading the ontology "${file}". Until it finishes, the editor, the graph and the metrics will be slow to respond.`,
            )}
      </span>
      <span className="project-banner-timer" aria-hidden="true">
        {formatElapsed(seconds)}
      </span>
    </p>
  );
}

export function ProjectDashboard({ user, onLogout, onUserUpdated }: ProjectDashboardProps) {
  const { language, t } = useLanguage();
  const [projects, setProjects] = useState<Project[]>([]);
  const [roles, setRoles] = useState<ProjectRole[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  // Favoritos todavia no existen en el backend, asi que viven solo en esta
  // sesion y se pierden al recargar.
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tab, setTab] = useState<ProjectTab>("all");
  const [sortBy, setSortBy] = useState<ProjectSort>("recent");
  // Donde se estaba antes de recargar la pestania, si se recargo.
  // Inicialización diferida: la función se ejecuta una sola vez, al montar, y
  // no en cada render. La posición guardada se lee ahí y se usa como valor
  // inicial de los estados de abajo.
  const [restored] = useState(() => readNavigationSnapshot(user.id));
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(restored.projectId);
  // Seccion interna del proyecto abierto ("general" y "graph" por ahora).
  const [projectNav, setProjectNav] = useState<ProjectNav>(restored.projectNav);
  // Pedido desde Edición para abrir directamente los roles de quien está
  // conectado. Se limpia al cerrar la ventana o al navegar, para que no vuelva
  // a abrirse al regresar más tarde.
  const [requestedRoleEditorUserId, setRequestedRoleEditorUserId] = useState<number | null>(null);
  // El evento que la auditoría abre al entrar, cuando se llega desde el
  // historial de una entidad. Entrar desde el menú la abre en la lista.
  const [auditEntryId, setAuditEntryId] = useState<number | null>(null);
  // La edicion de un proyecto es una pantalla propia, no un popup.
  const [isEditing, setIsEditing] = useState(false);
  // Campo controlado: el valor del `<input>` sale de este estado
  // (`value={searchTerm}`) y cada tecla lo actualiza por `onChange`. Así el
  // texto vive en React, y la lista se filtra en cada render a partir de él.
  const [searchTerm, setSearchTerm] = useState("");
  const [activeSection, setActiveSection] = useState<AppSection>(restored.section);
  // Cuántas veces se volvió al inicio con la casita o el logo: cada una le
  // pide al fondo un anillo de luz.
  const [homePulse, setHomePulse] = useState(0);
  // Se acaba de entrar a un proyecto y su inicio todavía no hizo la animación
  // de entrada. Volver a la pestaña General más tarde no la repite.
  const [enteringProject, setEnteringProject] = useState(false);
  /**
   * El proyecto que se tenía abierto y desapareció de la lista: sacaron a
   * quien mira o lo borraron. Sin el aviso, la pantalla volvía a la lista sin
   * decir por qué.
   */
  const [lostProject, setLostProject] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([fetchMyProjects(), fetchProjectRoles()])
      .then(([projectList, roleList]) => {
        setProjects(projectList);
        setRoles(roleList);
        setLoadError("");
        // El proyecto recordado pudo dejar de ser accesible. Se olvida, o se
        // abriría solo si más adelante aparece en la lista.
        setSelectedProjectId((current) =>
          projectList.some((project) => project.id === current) ? current : null,
        );
      })
      .catch((error) => setLoadError(errorMessage(error, t("No se pudieron cargar los proyectos", "Projects could not be loaded"))))
      .finally(() => setIsLoading(false));
  }, [t]);

  useEffect(() => {
    writeNavigationSnapshot(user.id, { section: activeSection, projectId: selectedProjectId, projectNav });
  }, [user.id, activeSection, selectedProjectId, projectNav]);

  const refreshProjects = async () => {
    try {
      setProjects(await fetchMyProjects());
    } catch (error) {
      setLoadError(errorMessage(error, t("No se pudieron actualizar los proyectos", "Projects could not be refreshed")));
    }
  };

  // Valor derivado: se guarda solo el id y el proyecto se busca en cada render,
  // así no hay dos copias que mantener sincronizadas. `??` devuelve el lado
  // derecho si el izquierdo es null o undefined, y `?.` corta la expresión en
  // ese mismo caso.
  const selectedProject = projects.find((project) => project.id === selectedProjectId) ?? null;
  // Permisos del usuario en el proyecto abierto, para gatear la edicion de datos
  // y de participantes.
  const selectedRolesForMe =
    selectedProject?.members.find((member) => member.user_id === user.id)?.roles ?? [];
  const selectedPermissions = permissionsForRoles(selectedRolesForMe, roles);
  // El proyecto en el que se está trabajando: abierto y en pantalla. En la
  // lista, en configuración o en la ayuda general no hay ninguno, aunque quede
  // recordado cuál se miró último.
  const openProjectId = activeSection === "projects" && selectedProject ? selectedProject.id : null;

  // Lo que les pasa a los proyectos de quien mira, aunque no tenga ninguno
  // abierto: que lo sumaron a uno, lo sacaron, o en uno de los suyos cambió el
  // nombre, quién participa o sus roles. La lista se vuelve a pedir sola, y con
  // ella los permisos del proyecto abierto, que salen de ahí.
  const accountPulse = useAccountPulse();
  const openProjectRef = useRef<{ id: number; name: string } | null>(null);
  useEffect(() => {
    openProjectRef.current = selectedProject
      ? { id: selectedProject.id, name: selectedProject.name }
      : null;
  }, [selectedProject]);
  useEffect(
    () =>
      accountPulse.subscribe((next, previous) => {
        if (previous === null || next.projects.token === previous.projects.token) return;
        fetchMyProjects()
          .then((list) => {
            setProjects(list);
            const open = openProjectRef.current;
            if (open !== null && !list.some((project) => project.id === open.id)) {
              setSelectedProjectId(null);
              setLostProject(open.name);
            }
          })
          .catch(() => {
            // Se vuelve a intentar con el próximo cambio; la lista sigue como
            // estaba, que es lo que se veía hasta ahora.
          });
      }),
    [accountPulse],
  );

  // Lo que hacen los demás en el proyecto abierto, cada pocos segundos: quién
  // tiene el modo edición, que la ontología cambió, que hay historial nuevo.
  // Solo mientras se está dentro del proyecto: en configuración o en la lista
  // no hay nada que mostrar al día.
  const pulse = useProjectPulse(openProjectId);

  // El modo edicion vive aca y no dentro del editor: este componente sobrevive a
  // cambiar de pestania dentro del proyecto, asi que el lock y los cambios sin
  // guardar sobreviven con el. Si viviera abajo, pasar al grafo soltaria el lock
  // y descartaria el trabajo. Salir del proyecto, en cambio, lo suelta: ver
  // `leaveProject`.
  // El estado de este hook vive en este componente, que sigue montado mientras
  // se cambia de pestaña. Las pantallas lo reciben como prop
  // (`editingLock={editingLock}`) y por eso todas comparten el mismo estado. Si
  // cada una llamara al hook, cada llamada tendría su propio estado. Ver la
  // explicación completa en `projects/hooks/useEditingLock.ts`.
  const editingLock = useEditingLock(
    openProjectId,
    selectedPermissions.has("MANAGE_ONTOLOGY"),
    pulse,
  );

  /**
   * Una salida del proyecto esperando confirmación: había cambios sin guardar
   * —o no se pudo saber— y salir los descarta.
   */
  const [pendingLeave, setPendingLeave] = useState<{ go: () => void; unknown: boolean } | null>(
    null,
  );
  const checkingLeaveRef = useRef(false);

  /**
   * Sale del proyecto abierto, soltando el modo edición si lo tiene.
   *
   * Soltarlo descarta lo que no se guardó, así que si hay cambios sin guardar
   * se pregunta antes, como el botón "Salir de edición". Se pregunta al
   * servidor y no al editor: el editor puede no estar en pantalla —se sale
   * desde el grafo o la auditoría— y lo cargado de un enriquecimiento cuenta
   * igual.
   *
   * Lo suelta `useEditingLock` cuando deja de haber un proyecto abierto; acá
   * solo se decide si se puede salir.
   *
   * @param go la navegación que saca del proyecto.
   */
  const leaveProject = async (go: () => void) => {
    if (openProjectId === null || !editingLock.holdsLock) {
      go();
      return;
    }
    if (checkingLeaveRef.current) return;
    checkingLeaveRef.current = true;
    try {
      const { has_unsaved_changes: unsaved } = await fetchOntologyRevision(openProjectId);
      if (unsaved) setPendingLeave({ go, unknown: false });
      else go();
    } catch {
      // Sin poder preguntar se pregunta igual: mejor un diálogo de más que un
      // trabajo perdido sin aviso.
      setPendingLeave({ go, unknown: true });
    } finally {
      checkingLeaveRef.current = false;
    }
  };

  // La carga de un resultado de enriquecimiento en el editor tarda, y se sigue
  // desde acá por la misma razón que el modo edición: la persona puede cambiar
  // de pestaña mientras tanto. Al terminar, si seguía en la pestaña de
  // enriquecimiento se la lleva al editor; si no, se le avisa.
  const projectNavRef = useRef(projectNav);
  useEffect(() => {
    projectNavRef.current = projectNav;
  }, [projectNav]);
  const [loadNotice, setLoadNotice] = useState<EnrichmentLoadOutcome | null>(null);
  // La ontología que el editor de esta pantalla está cargando. Vive acá y no en
  // el editor para que el aviso siga aunque la persona cambie de pestaña.
  const [ontologyLoad, setOntologyLoad] = useState<LocalOntologyLoad | null>(null);
  // Cambia cuando se carga un resultado con el editor abierto: lo vuelve a
  // montar para que muestre la ontología nueva y su revisión.
  // Este número forma parte de la `key` del editor. `key` es la identidad que
  // React le asigna a un componente: si cambia, desmonta el anterior con todo
  // su estado y monta uno nuevo. Incrementarlo es la forma de recargar el
  // editor desde cero.
  const [editorReloadTick, setEditorReloadTick] = useState(0);
  const enrichmentLoad = useEnrichmentLoad(selectedProject?.id ?? null, (outcome) => {
    const nav = projectNavRef.current;
    if (outcome.loaded && nav === "enrichment") {
      setProjectNav("editing");
      return;
    }
    if (outcome.loaded && nav === "editing") setEditorReloadTick((tick) => tick + 1);
    // En la pestaña de enriquecimiento el motivo ya se ve en la corrida.
    if (!outcome.loaded && nav === "enrichment") return;
    setLoadNotice(outcome);
  });

  const normalizedSearch = searchTerm.trim().toLowerCase();

  const visibleProjects = useMemo(() => {
    const matchesTab = (project: Project) => {
      if (tab === "own") return project.owner_id === user.id;
      if (tab === "member") return project.owner_id !== user.id;
      return true;
    };

    const filtered = projects.filter(
      (project) =>
        matchesTab(project) &&
        (!favoritesOnly || favoriteIds.includes(project.id)) &&
        project.name.toLowerCase().includes(normalizedSearch),
    );

    return [...filtered].sort((a, b) =>
      sortBy === "name"
        ? a.name.localeCompare(b.name, language)
        : // "recent": el backend ya ordena por fecha de creacion desc, pero se
          // reordena explicitamente para que el orden no dependa del endpoint.
          b.creation_date.localeCompare(a.creation_date),
    );
  }, [projects, tab, favoritesOnly, favoriteIds, normalizedSearch, sortBy, user.id, language]);

  // Cuántos proyectos caen en cada pestaña, para los contadores del tabbar.
  const tabCounts = useMemo(
    () => ({
      all: projects.length,
      own: projects.filter((project) => project.owner_id === user.id).length,
      member: projects.filter((project) => project.owner_id !== user.id).length,
    }),
    [projects, user.id],
  );

  const goHome = () => {
    setActiveSection("projects");
    setSelectedProjectId(null);
    setProjectNav("general");
    setIsEditing(false);
    setTab("all");
    setFavoritesOnly(false);
  };

  const backToList = () => {
    setSelectedProjectId(null);
    setProjectNav("general");
    setIsEditing(false);
  };

  const toggleFavorite = (projectId: number) => {
    setFavoriteIds((current) =>
      current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [...current, projectId],
    );
  };

  const openProject = (projectId: number) => {
    setSelectedProjectId(projectId);
    setProjectNav("general");
    setIsEditing(false);
    // El aviso de un proyecto perdido ya se leyó: abrir otro lo cierra.
    setLostProject(null);
    setEnteringProject(true);
  };

  const navigate = (section: AppSection) => {
    setActiveSection(section);
    setIsEditing(false);
    if (section === "projects") {
      setSelectedProjectId(null);
      setProjectNav("general");
    }
  };

  const handleProjectCreated = async (project: Project) => {
    await refreshProjects();
    setActiveSection("projects");
    // Se abre el proyecto recien creado para que se vea el resultado del alta,
    // ya con su equipo cargado.
    openProject(project.id);
  };

  // Al abrir un proyecto, el sidebar global se reemplaza por la navegacion
  // propia del proyecto.
  const inProject = activeSection === "projects" && selectedProject !== null;

  const layout = (
    <AppLayout
      user={user}
      onLogout={() =>
        leaveProject(() => {
          // Cerrar sesión desmonta todo esto antes de que el modo edición se
          // suelte solo: se suelta acá, y recién después se sale.
          void editingLock.release().finally(() => {
            clearNavigationSnapshot(user.id);
            onLogout();
          });
        })
      }
      activeSection={activeSection}
      onNavigate={(section) => (inProject ? leaveProject(() => navigate(section)) : navigate(section))}
      onGoHome={() =>
        // El anillo sale recién cuando se llega: si salir del proyecto pide
        // confirmar y se cancela, no hay a dónde volver.
        leaveProject(() => {
          goHome();
          setHomePulse((count) => count + 1);
        })
      }
      accountPulse={accountPulse}
      backgroundPulse={homePulse}
      sidebar={
        inProject ? (
          <ProjectSidebar
            active={projectNav}
            onSelect={(section) => {
              setProjectNav(section);
              setRequestedRoleEditorUserId(null);
              setAuditEntryId(null);
              setIsEditing(false);
              setEnteringProject(false);
            }}
          />
        ) : undefined
      }
    >
      {lostProject !== null && activeSection === "projects" && selectedProject === null && (
        <div className="en-banner en-banner-warning project-banner" role="status">
          <CircleAlert aria-hidden="true" />
          <span>
            {t(
              `Ya no formás parte de «${lostProject}»: fuiste removido del proyecto.`,
              `You are no longer part of "${lostProject}": you were removed from the project.`,
            )}
          </span>
          <span className="project-banner-actions">
            <button
              className="project-banner-close"
              type="button"
              onClick={() => setLostProject(null)}
              aria-label={t("Cerrar el aviso", "Dismiss")}
              title={t("Cerrar el aviso", "Dismiss")}
            >
              <X aria-hidden="true" />
            </button>
          </span>
        </div>
      )}

      {pendingLeave && (
        <ConfirmDialog
          danger
          title={
            pendingLeave.unknown
              ? t("Salir del modo edición", "Leave editing mode")
              : t("Hay cambios sin guardar", "There are unsaved changes")
          }
          confirmLabel={t("Salir y descartar", "Leave and discard")}
          busy={editingLock.busy}
          onCancel={() => setPendingLeave(null)}
          onConfirm={() => {
            const { go } = pendingLeave;
            setPendingLeave(null);
            go();
          }}
        >
          <p>
            {pendingLeave.unknown &&
              t(
                "No se pudo comprobar si hay cambios sin guardar. ",
                "It could not be checked whether there are unsaved changes. ",
              )}
            {t(
              "Salir del proyecto suelta el modo edición y descarta lo que editaste desde el último guardado.",
              "Leaving the project releases editing mode and discards what you edited since the last save.",
            )}
          </p>
          <p>
            <strong>{t("No se puede deshacer.", "This cannot be undone.")}</strong>{" "}
            {t(
              "Si querés conservarlo, cancelá y guardá antes de salir.",
              "To keep it, cancel and save before leaving.",
            )}
          </p>
        </ConfirmDialog>
      )}

      {activeSection === "create" && (
        <ProjectCreate
          currentUser={user}
          roles={roles}
          onCancel={() => navigate("projects")}
          onCreated={handleProjectCreated}
        />
      )}

      {activeSection === "help" && <HelpSection onNavigate={navigate} />}

      {activeSection === "settings" && (
        <UserSettings user={user} onUserUpdated={onUserUpdated} />
      )}

      {inProject && !isEditing && (
        <EnrichmentLoadBanner
          loadingRunId={projectNav === "enrichment" ? null : enrichmentLoad.loadingRunId}
          notice={loadNotice?.projectId === selectedProject?.id ? loadNotice : null}
          inEditor={projectNav === "editing"}
          onOpenEditor={() => {
            setProjectNav("editing");
            setLoadNotice(null);
          }}
          onDismiss={() => setLoadNotice(null)}
        />
      )}

      {inProject && !isEditing && (
        <OntologyLoadBanner
          local={ontologyLoad?.projectId === selectedProject?.id ? ontologyLoad : null}
          lock={pulse.snapshot?.pulse.lock ?? null}
        />
      )}

      {activeSection === "projects" && (
        selectedProject ? (
          isEditing ? (
            <ProjectEdit
              key={`edit-${selectedProject.id}`}
              project={selectedProject}
              roles={roles}
              currentUser={user}
              canManageParticipants={selectedPermissions.has("MANAGE_PARTICIPANTS")}
              onBack={() => setIsEditing(false)}
              onRefresh={refreshProjects}
            />
          ) : projectNav === "graph" ? (
            <OntologyGraphView
              key={`graph-${selectedProject.id}`}
              project={selectedProject}
              onBackToList={() => leaveProject(backToList)}
              onBackToProject={() => setProjectNav("general")}
              onOpenEditor={() => setProjectNav("editing")}
            />
          ) : projectNav === "editing" ? (
            <OntologyEditing
              key={`ontology-editing-${selectedProject.id}-${editorReloadTick}`}
              project={selectedProject}
              // El del servidor: los roles de `selectedPermissions` pueden
              // haber quedado viejos si otro usuario los cambió.
              canEdit={editingLock.hasPermission}
              canJustify={selectedPermissions.has("JUSTIFY_CHANGES")}
              canDelete={selectedPermissions.has("DELETE_ONTOLOGY")}
              canManageParticipants={selectedPermissions.has("MANAGE_PARTICIPANTS")}
              editingLock={editingLock}
              onOpenAuditEntry={(entryId) => {
                setAuditEntryId(entryId);
                setProjectNav("audit");
              }}
              onOpenRoleManagement={() => {
                setRequestedRoleEditorUserId(
                  selectedPermissions.has("MANAGE_PARTICIPANTS") ? user.id : null,
                );
                setProjectNav("general");
              }}
              onLoadingChange={(file) =>
                setOntologyLoad(
                  file === null ? null : { projectId: selectedProject.id, file, since: Date.now() },
                )
              }
            />
          ) : projectNav === "metrics" ? (
            <OntologyMetrics
              key={`ontology-metrics-${selectedProject.id}`}
              project={selectedProject}
            />
          ) : projectNav === "enrichment" ? (
            <OntologyEnrichment
              key={`enrichment-${selectedProject.id}`}
              project={selectedProject}
              canRun={selectedPermissions.has("RUN_ENRICHMENT")}
              canApply={selectedPermissions.has("MANAGE_ONTOLOGY")}
              editingLock={editingLock}
              onOpenEditor={() => setProjectNav("editing")}
              onLoadStarted={enrichmentLoad.watch}
            />
          ) : projectNav === "audit" ? (
            <ProjectAudit
              // Con otro evento es otra entrada a la pantalla: la key la
              // vuelve a montar abierta en él.
              key={`audit-${selectedProject.id}-${auditEntryId ?? ""}`}
              project={selectedProject}
              initialEntryId={auditEntryId}
              currentUser={user}
              roles={roles}
              canJustify={selectedPermissions.has("JUSTIFY_CHANGES")}
              canRevert={selectedPermissions.has("REVERT_ONTOLOGY")}
            />
          ) : projectNav === "help" ? (
            <ProjectHelp
              projectName={selectedProject.name}
              onNavigate={(section) => setProjectNav(section)}
            />
          ) : (
            <ProjectWorkspace
              key={selectedProject.id}
              project={selectedProject}
              roles={roles}
              currentUser={user}
              isFavorite={favoriteIds.includes(selectedProject.id)}
              onToggleFavorite={() => toggleFavorite(selectedProject.id)}
              onBackToList={() => {
                setRequestedRoleEditorUserId(null);
                leaveProject(backToList);
              }}
              onEdit={() => setIsEditing(true)}
              onRefresh={refreshProjects}
              onDeleted={goHome}
              animateEntrance={enteringProject}
              onEntered={() => setEnteringProject(false)}
              requestedRoleEditorUserId={requestedRoleEditorUserId}
              onRoleEditorRequestHandled={() => setRequestedRoleEditorUserId(null)}
            />
          )
        ) : selectedProjectId !== null && isLoading ? (
          // Recargando dentro de un proyecto: sin esto se asoma la lista.
          <p className="empty-projects">{t("Cargando proyectos...", "Loading projects...")}</p>
        ) : (
          <section className="projects-page">
            <header className="page-header page-header-row">
              <div>
                <h1>{t("Proyectos", "Projects")}</h1>
              </div>
              <div className="page-header-tools">
                <div className="page-search">
                  <Search aria-hidden="true" />
                  <input
                    aria-label={t("Buscar proyecto", "Search projects")}
                    placeholder={t("Buscar proyecto", "Search projects")}
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                  />
                </div>
                <button
                  className={`page-filter ${favoritesOnly ? "page-filter-active" : ""}`}
                  type="button"
                  onClick={() => setFavoritesOnly((only) => !only)}
                  aria-pressed={favoritesOnly}
                >
                  <Star aria-hidden="true" />
                  {t("Favoritos", "Favorites")}
                </button>
                <button className="button-primary" type="button" onClick={() => navigate("create")}>
                  <Plus aria-hidden="true" />
                  {t("Nuevo proyecto", "New project")}
                </button>
              </div>
            </header>

            <div className="tabbar">
              <div className="tabs" role="tablist" aria-label={t("Filtrar proyectos", "Filter projects")}>
                {PROJECT_TABS.map((item) => (
                  <button
                    key={item.id}
                    className={`tab ${tab === item.id ? "tab-active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    onClick={() => setTab(item.id)}
                  >
                    {t(item.label[0], item.label[1])}
                    <span className="tab-count">{tabCounts[item.id]}</span>
                  </button>
                ))}
              </div>

              <div className="sort-control">
                <span aria-hidden="true">{t("Ordenar por", "Sort by")}</span>
                <Dropdown
                  value={sortBy}
                  options={[
                    { value: "recent", label: t("Recientes", "Most recent") },
                    { value: "name", label: t("Nombre", "Name") },
                  ]}
                  onChange={(next) => setSortBy(next as ProjectSort)}
                  ariaLabel={t("Ordenar proyectos", "Sort projects")}
                />
              </div>
            </div>

            {visibleProjects.length === 0 ? (
              <p className="empty-projects">
                {isLoading
                  ? t("Cargando proyectos...", "Loading projects...")
                  : loadError
                    ? loadError
                    : normalizedSearch
                      ? t("No hay proyectos con ese nombre.", "No projects match that name.")
                      : favoritesOnly
                        ? t("Todavía no marcaste proyectos como favoritos.", "You haven't added any projects to favorites yet.")
                        : tab === "own"
                          ? t("Todavía no creaste ningún proyecto.", "You haven't created any projects yet.")
                          : tab === "member"
                            ? t("Todavía no participás en proyectos de otros.", "You haven't joined anyone else's projects yet.")
                            : t("Todavía no participás de ningún proyecto.", "You aren't part of any projects yet.")}
              </p>
            ) : (
              <section className="pcard-grid" aria-label={t("Listado de proyectos", "Project list")}>
                {visibleProjects.map((project, index) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    colorIndex={index}
                    isFavorite={favoriteIds.includes(project.id)}
                    onOpen={() => openProject(project.id)}
                    onToggleFavorite={() => toggleFavorite(project.id)}
                  />
                ))}
              </section>
            )}
          </section>
        )
      )}
    </AppLayout>
  );

  // Las pantallas del proyecto leen el pulso del contexto, en vez de recibirlo
  // cada una por props.
  return <ProjectPulseContext.Provider value={pulse}>{layout}</ProjectPulseContext.Provider>;
}

/** Las pestañas de un proyecto abierto. */
type WorkspaceTab = "general" | "ontologies" | "questions";

const WORKSPACE_TABS: { id: WorkspaceTab; label: [string, string] }[] = [
  { id: "general", label: ["Información general", "General information"] },
  { id: "ontologies", label: ["Ontologías", "Ontologies"] },
  { id: "questions", label: ["Preguntas de competencia", "Competency questions"] },
];

/**
 * Los archivos de ontología que tiene cargados el proyecto.
 *
 * Son los .owl de su repositorio, los mismos que ofrece el selector de archivo
 * del editor; el que está en uso es el que se abre al editar.
 *
 * Args (props):
 *   files: lo que respondió el backend, o null mientras se pide.
 *   error: lo que falló al pedirlos.
 *   limit: cuántos mostrar como mucho; sin él, todos.
 *
 * Returns:
 *   La lista, o el aviso de que no hay ninguno.
 */
function OntologyFileList({
  files,
  error,
  limit,
}: {
  files: OntologyFiles | null;
  error: string;
  limit?: number;
}) {
  const { t } = useLanguage();
  if (error) return <ErrorBanner>{error}</ErrorBanner>;
  if (!files) return <p className="ws-placeholder-note">{t("Cargando…", "Loading…")}</p>;
  if (files.files.length === 0) {
    return (
      <p className="ws-placeholder-note">
        {t(
          "Todavía no se cargó ninguna ontología. Se crea o se carga desde Edición.",
          "No ontology has been uploaded yet. Create or upload one from Editing.",
        )}
      </p>
    );
  }
  const visibleFiles = limit === undefined ? files.files : files.files.slice(0, limit);
  return (
    <ul className="ws-file-list">
      {visibleFiles.map((file) => (
        <li key={file}>
          <FileText aria-hidden="true" />
          <span className="ws-file-name">{file}</span>
          {file === files.current_file && (
            <span className="ws-tag" title={t("La que se abre al editar", "The one that opens for editing")}>
              {t("En uso", "In use")}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * La confirmación para borrar un proyecto.
 *
 * Pide escribir el nombre: borrar se lleva las ontologías y toda su historia,
 * así que no alcanza con un click.
 *
 * Args (props):
 *   project: el proyecto a borrar.
 *   onClose: cerrar sin borrar.
 *   onDeleted: avisar cuando se borró.
 *
 * Returns:
 *   La ventana.
 */
function DeleteProjectModal({
  project,
  onClose,
  onDeleted,
}: {
  project: Project;
  onClose: () => void;
  onDeleted: () => Promise<void> | void;
}) {
  const { t } = useLanguage();
  const [error, setError] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    setIsDeleting(true);
    setError("");
    try {
      await deleteProject(project.id);
      // Al eliminarse, el proyecto se cierra y esta vista se desmonta; por eso
      // no se resetea isDeleting en el camino feliz.
      await onDeleted();
    } catch (err) {
      setError(errorMessage(err, t("No se pudo eliminar el proyecto", "The project could not be deleted")));
      setIsDeleting(false);
    }
  };

  return (
    <Modal title={t("Eliminar proyecto", "Delete project")} onClose={onClose}>
      <div className="modal-form">
        <p className="confirm-text">
          {t("¿Seguro que querés eliminar", "Are you sure you want to delete")} <strong>“{project.name}”</strong>? {t("Esta acción no se puede deshacer.", "This action cannot be undone.")}
        </p>

        {error && <p className="modal-error">{error}</p>}

        <div className="modal-actions">
          <button
            className="modal-button-ghost"
            type="button"
            onClick={onClose}
            disabled={isDeleting}
          >
            {t("Cancelar", "Cancel")}
          </button>
          <button
            className="modal-button modal-button-danger-solid"
            type="button"
            onClick={handleConfirm}
            disabled={isDeleting}
          >
            <Trash2 aria-hidden="true" />
            {isDeleting ? t("Eliminando...", "Deleting...") : t("Eliminar proyecto", "Delete project")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * Un proyecto abierto, con sus pestañas.
 *
 * Cada pestaña es un componente aparte; esto solo decide cuál se muestra y les
 * pasa lo que necesitan. Los permisos se resuelven acá: lo que la persona no
 * puede hacer, directamente no se le ofrece.
 *
 * Args (props):
 *   project: el proyecto abierto.
 *   user: quien lo está mirando.
 *   editing: el estado del modo edición, que viene de arriba.
 *   animateEntrance: si se acaba de entrar al proyecto. Los bloques entran en
 *     cascada; se lee al montar, y cambiarlo después no hace nada.
 *   onEntered: terminó la animación de entrada (o no había).
 *
 * Returns:
 *   La pestaña activa.
 */
function ProjectWorkspace({
  project,
  roles,
  currentUser,
  isFavorite,
  onToggleFavorite,
  onBackToList,
  onEdit,
  onRefresh,
  onDeleted,
  animateEntrance,
  onEntered,
  requestedRoleEditorUserId,
  onRoleEditorRequestHandled,
}: {
  project: Project;
  roles: ProjectRole[];
  currentUser: AuthUser;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onBackToList: () => void;
  onEdit: () => void;
  onRefresh: () => Promise<void>;
  onDeleted: () => void;
  animateEntrance: boolean;
  onEntered: () => void;
  requestedRoleEditorUserId: number | null;
  onRoleEditorRequestHandled: () => void;
}) {
  const { t } = useLanguage();
  // Solo el valor con que se monta: cuando la animación termina, arriba se
  // apaga, y eso no tiene que volver a armarla.
  const [animate] = useState(animateEntrance);
  const [tab, setTab] = useState<WorkspaceTab>("general");
  const [isAddMemberOpen, setIsAddMemberOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<ProjectMember | null>(() =>
    requestedRoleEditorUserId === currentUser.id
      ? project.members.find((member) => member.user_id === currentUser.id) ?? null
      : null,
  );
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [isLeaveOpen, setIsLeaveOpen] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, () => setIsMenuOpen(false), isMenuOpen);

  const myMember = project.members.find((member) => member.user_id === currentUser.id);
  const myPermissions = permissionsForRoles(myMember?.roles ?? [], roles);
  const canManageProject = myPermissions.has("MANAGE_PROJECT");
  const canManageParticipants = myPermissions.has("MANAGE_PARTICIPANTS");
  const invitations = usePendingInvitations(project, canManageParticipants);
  const isOwner = project.owner_id === currentUser.id;

  const initials = project.name.trim().slice(0, 2).toUpperCase() || "PR";
  const coverIndex = project.id % COVER_VARIANTS;

  // El usuario conectado se muestra siempre primero en la lista de integrantes.
  const orderedMembers = useMemo(() => {
    const me = project.members.filter((member) => member.user_id === currentUser.id);
    const others = project.members.filter((member) => member.user_id !== currentUser.id);
    return [...me, ...others];
  }, [project.members, currentUser.id]);

  const handleMembersChanged = async () => {
    setIsAddMemberOpen(false);
    setEditingMember(null);
    onRoleEditorRequestHandled();
    await onRefresh();
  };

  const handleProjectDeleted = async () => {
    await onRefresh();
    onDeleted();
  };

  const handleLeaveProject = async () => {
    if (!myMember || isOwner) return;
    setIsLeaving(true);
    setLeaveError("");
    try {
      await removeProjectMember(myMember.id);
      setIsLeaveOpen(false);
      await onRefresh();
      onDeleted();
    } catch (error) {
      setLeaveError(
        errorMessage(error, t("No se pudo salir del proyecto", "The project could not be left")),
      );
    } finally {
      setIsLeaving(false);
    }
  };

  const canManageQuestions = myPermissions.has("MANAGE_COMPETENCY_QUESTIONS");
  const questions = useCompetencyQuestions(project.id);
  // Pedido desde la tarjeta de la pestaña general: abrir la de preguntas con
  // el alta ya abierta.
  const [questionsStartAdding, setQuestionsStartAdding] = useState(false);

  const [ontologyFiles, setOntologyFiles] = useState<OntologyFiles | null>(null);
  const [ontologyFilesError, setOntologyFilesError] = useState("");

  // Cargar, crear, renombrar, eliminar o elegir otra ontología cambia la lista:
  // se vuelve a pedir sola, con la marca de cuál es la actual.
  const { subscribe: subscribePulse } = usePulse();
  useEffect(
    () =>
      subscribePulse((snapshot, previous) => {
        if (previous === null || snapshot.projectId !== project.id) return;
        if (
          snapshot.pulse.ontology.file === previous.pulse.ontology.file
          && snapshot.pulse.ontologies?.token === previous.pulse.ontologies?.token
        ) {
          return;
        }
        fetchOntologyFiles(project.id)
          .then((result) => {
            setOntologyFiles(result);
            setOntologyFilesError("");
          })
          .catch(() => {
            // Se queda con lo que mostraba; el próximo cambio lo reintenta.
          });
      }),
    [subscribePulse, project.id],
  );

  useEffect(() => {
    let cancelled = false;
    fetchOntologyFiles(project.id)
      .then((result) => {
        if (!cancelled) setOntologyFiles(result);
      })
      .catch((err) => {
        if (!cancelled) {
          setOntologyFilesError(
            errorMessage(err, t("No se pudieron leer las ontologías", "The ontologies could not be read")),
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, t]);
  const ontologyCount = ontologyFiles?.files.length ?? 0;

  return (
    // Animated Content dibuja el `div` de la sección: la cascada mueve a sus
    // hijos directos (la barra, el encabezado, las pestañas y su contenido).
    // Sin entrada, la misma pieza con todo en cero, para no cambiar de
    // elemento según el caso.
    <AnimatedContent
      className="workspace"
      role="region"
      aria-label={`${t("Proyecto", "Project")} ${project.name}`}
      trigger="mount"
      {...(animate ? WORKSPACE_ENTRANCE : NO_ENTRANCE)}
      onComplete={onEntered}
    >
      <div className="workspace-bar">
        <nav className="breadcrumb" aria-label={t("Ruta de navegación", "Breadcrumb")}>
          <button type="button" onClick={onBackToList}>
            {t("Proyectos", "Projects")}
          </button>
          <ChevronRight aria-hidden="true" />
          <span aria-current="page" title={project.name}>{project.name}</span>
        </nav>

        <div className="workspace-bar-actions">
          {canManageProject && (
            <button className="button-ghost" type="button" onClick={onEdit}>
              <SquarePen aria-hidden="true" />
              {t("Editar proyecto", "Edit project")}
            </button>
          )}
          <div className="pcard-menu-wrap" ref={menuRef}>
            <button
              className="ws-kebab"
              type="button"
              aria-label={t("Más opciones", "More options")}
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              onClick={() => setIsMenuOpen((open) => !open)}
            >
              <EllipsisVertical aria-hidden="true" />
            </button>
            {isMenuOpen && (
              <div className="pcard-menu" role="menu">
                <button
                  className="pcard-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onToggleFavorite();
                    setIsMenuOpen(false);
                  }}
                >
                  {isFavorite ? t("Quitar de favoritos", "Remove from favorites") : t("Marcar como favorito", "Add to favorites")}
                </button>
                {isOwner && (
                  <button
                    className="pcard-menu-item pcard-menu-item-danger"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      setIsDeleteOpen(true);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    {t("Eliminar proyecto", "Delete project")}
                  </button>
                )}
                {!isOwner && (
                  <button
                    className="pcard-menu-item pcard-menu-item-danger"
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsMenuOpen(false);
                      setLeaveError("");
                      setIsLeaveOpen(true);
                    }}
                  >
                    {t("Salir del proyecto", "Leave project")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <header className="ws-header card">
        <div className={`ws-cover pcard-cover-${coverIndex}`}>
          <span className="ws-cover-initials">{initials}</span>
        </div>

        <div className="ws-headline">
          <div className="ws-title-row">
            <h1 title={project.name}>{project.name}</h1>
            <button
              className={`ws-fav ${isFavorite ? "ws-fav-active" : ""}`}
              type="button"
              onClick={onToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? t("Quitar de favoritos", "Remove from favorites") : t("Marcar como favorito", "Add to favorites")}
            >
              <Star aria-hidden="true" />
            </button>
          </div>
          <p className="ws-meta">
            <CalendarDays aria-hidden="true" />
            {t("Creado", "Created")} {formatDate(project.creation_date)}
          </p>
        </div>

        <div className="ws-summary">
          <h2>{t("Resumen rápido", "Quick summary")}</h2>
          <div className="ws-stats">
            <div className="ws-stat">
              <span className="ws-stat-icon ws-stat-icon-blue">
                <Users aria-hidden="true" />
              </span>
              <div>
                <span className="ws-stat-label">{t("Integrantes", "Members")}</span>
                <strong>{project.members.length}</strong>
              </div>
            </div>
            <div className="ws-stat">
              <span className="ws-stat-icon ws-stat-icon-violet">
                <Boxes aria-hidden="true" />
              </span>
              <div>
                <span className="ws-stat-label">{t("Ontologías", "Ontologies")}</span>
                <strong>{ontologyCount}</strong>
              </div>
            </div>
            {/* "Preguntas" a secas: el nombre entero no entra al lado de los otros dos
                sin partirse, y la pestaña de al lado ya dice cuáles son. */}
            <div
              className="ws-stat"
              title={t("Preguntas de competencia", "Competency questions")}
            >
              <span className="ws-stat-icon ws-stat-icon-green">
                <MessageCircleQuestion aria-hidden="true" />
              </span>
              <div>
                <span className="ws-stat-label">{t("Preguntas", "Questions")}</span>
                <strong>{questions.questions.length}</strong>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="ws-tabs" role="tablist" aria-label={t("Secciones del proyecto", "Project sections")}>
        {WORKSPACE_TABS.map((item) => (
          <button
            key={item.id}
            className={`ws-tab ${tab === item.id ? "ws-tab-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => {
              setQuestionsStartAdding(false);
              setTab(item.id);
            }}
          >
            {t(item.label[0], item.label[1])}
          </button>
        ))}
      </div>

      {tab === "general" && (
        <div className="ws-grid">
          <div className="ws-col">
            <section className="card ws-card">
              <div className="ws-card-head">
                <FileText aria-hidden="true" />
                <h3>{t("Descripción del proyecto", "Project description")}</h3>
              </div>
              <p className="ws-card-text">
                {project.description.trim() || t("Este proyecto todavía no tiene descripción.", "This project does not have a description yet.")}
              </p>
            </section>

            <section className="card ws-card">
              <div className="ws-card-head">
                <Boxes aria-hidden="true" />
                <h3>
                  {t("Ontologías", "Ontologies")} ({ontologyCount})
                </h3>
                {ontologyCount > 3 && (
                  <button className="ws-link" type="button" onClick={() => setTab("ontologies")}>
                    {t("Ver todas", "View all")}
                  </button>
                )}
              </div>
              <OntologyFileList files={ontologyFiles} error={ontologyFilesError} limit={3} />
            </section>

          </div>

          <div className="ws-col">
            <section className="card ws-card">
              <div className="ws-card-head">
                <Users aria-hidden="true" />
                <h3>{t("Integrantes", "Members")} ({project.members.length})</h3>
                {canManageParticipants && (
                  <button className="ws-link" type="button" onClick={() => setIsAddMemberOpen(true)}>
                    <Plus aria-hidden="true" />
                    {t("Agregar", "Add")}
                  </button>
                )}
              </div>
              <div className="ws-members">
                {orderedMembers.map((member, index) => {
                  const isAdmin = member.roles.includes("administrator");
                  const isYou = member.user_id === currentUser.id;
                  const rolesText =
                    member.roles.map((code) => roleName(code, roles)).join(" + ") || t("Sin roles asignados", "No roles assigned");
                  const row = (
                    <>
                      <MemberAvatar
                        person={member}
                        colorIndex={index}
                        profileImageUrl={isYou ? currentUser.profile_image_url : member.profile_image_url}
                      />
                      <span className="ws-member-text">
                        <strong>{memberDisplayName(member)}</strong>
                        <span>{rolesText}</span>
                      </span>
                      {isAdmin && <span className="ws-tag">{t("Administrador", "Administrator")}</span>}
                    </>
                  );

                  return canManageParticipants ? (
                    <button
                      key={member.id}
                      type="button"
                      className={`ws-member ws-member-action ${isYou ? "ws-member-you" : ""}`}
                      onClick={() => setEditingMember(member)}
                      aria-label={`${t("Editar roles de", "Edit roles for")} ${memberDisplayName(member)}`}
                    >
                      {row}
                    </button>
                  ) : (
                    <div key={member.id} className={`ws-member ${isYou ? "ws-member-you" : ""}`}>
                      {row}
                    </div>
                  );
                })}
                {invitations.pending.map((invitation, index) => (
                  <div className="ws-member ws-member-pending" key={`invitation-${invitation.id}`}>
                    <MemberAvatar
                      person={invitation}
                      colorIndex={orderedMembers.length + index}
                      profileImageUrl={invitation.profile_image_url}
                    />
                    <span className="ws-member-text">
                      <strong>{memberDisplayName(invitation)}</strong>
                      <span>
                        {invitation.role_codes.map((code) => roleName(code, roles)).join(" + ") ||
                          t("Sin roles asignados", "No roles assigned")}
                      </span>
                      <PendingInvitationMark />
                    </span>
                    <CancelInvitationButton
                      invitation={invitation}
                      disabled={invitations.cancellingId !== null}
                      onCancel={() => void invitations.cancel(invitation)}
                    />
                  </div>
                ))}
              </div>
              {invitations.error && <p className="form-error">{invitations.error}</p>}
            </section>

            <CompetencyQuestionsCard
              questions={questions.questions}
              loading={questions.loading}
              error={questions.error}
              canManage={canManageQuestions}
              onShowAll={() => setTab("questions")}
              onAdd={() => {
                setQuestionsStartAdding(true);
                setTab("questions");
              }}
            />
          </div>
        </div>
      )}

      {tab === "ontologies" && (
        <div className="ws-single">
          <section className="card ws-card">
            <div className="ws-card-head">
              <Boxes aria-hidden="true" />
              <h3>
                {t("Ontologías", "Ontologies")} ({ontologyCount})
              </h3>
            </div>
            <OntologyFileList files={ontologyFiles} error={ontologyFilesError} />
            {/* Con la lista vacía, el aviso de OntologyFileList ya dice dónde se cargan. */}
            {ontologyCount > 0 && (
              <p className="ws-placeholder-note">
                {t(
                  "Las ontologías se cargan y se cambian desde Edición. La ontología en uso es la que se abre para editar y visualizar en el grafo.",
                  "The ontologies are uploaded and switched from Editing. The ontology in use is the one that opens for editing and graph visualization.",
                )}
              </p>
            )}
          </section>
        </div>
      )}

      {tab === "questions" && (
        <div className="ws-single">
          <CompetencyQuestionsPanel
            projectId={project.id}
            projectName={project.name}
            questions={questions.questions}
            loading={questions.loading}
            error={questions.error}
            canManage={canManageQuestions}
            startAdding={questionsStartAdding}
            onChanged={questions.reload}
          />
        </div>
      )}

      {isAddMemberOpen && (
        <AddMemberModal
          project={project}
          roles={roles}
          pendingUserIds={invitations.pendingUserIds}
          onClose={() => setIsAddMemberOpen(false)}
          onAdded={() => {
            void invitations.reload();
            void handleMembersChanged();
          }}
        />
      )}

      {editingMember && (
        <MemberRolesModal
          member={
            editingMember.user_id === currentUser.id
              ? { ...editingMember, profile_image_url: currentUser.profile_image_url }
              : editingMember
          }
          project={project}
          roles={roles}
          onClose={() => {
            setEditingMember(null);
            onRoleEditorRequestHandled();
          }}
          onChanged={handleMembersChanged}
        />
      )}

      {isDeleteOpen && (
        <DeleteProjectModal
          project={project}
          onClose={() => setIsDeleteOpen(false)}
          onDeleted={handleProjectDeleted}
        />
      )}

      {isLeaveOpen && (
        <ConfirmDialog
          danger
          title={t("Salir del proyecto", "Leave project")}
          confirmLabel={t("Salir", "Leave")}
          busy={isLeaving}
          onCancel={() => setIsLeaveOpen(false)}
          onConfirm={handleLeaveProject}
        >
          <p>
            {t(
              `Vas a dejar de tener acceso a «${project.name}». Para volver, un administrador tendrá que invitarte nuevamente.`,
              `You will lose access to “${project.name}”. To return, an administrator will need to invite you again.`,
            )}
          </p>
          {leaveError && <p className="form-error">{leaveError}</p>}
        </ConfirmDialog>
      )}
    </AnimatedContent>
  );
}
