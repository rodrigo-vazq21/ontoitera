import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Search, Users } from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { searchUsers } from "../../auth/api/authApi";
import type { AuthUser, UserSearchResult } from "../../auth/api/authApi";
import {
  inviteProjectMember,
  removeProjectMember,
  setMemberRoles,
  setMemberVersionsApprover,
  updateProject,
} from "../api/projectsApi";
import type { Project, ProjectMember, ProjectRole } from "../api/projectsApi";
import { usePendingInvitations } from "../hooks/usePendingInvitations";
import { CancelInvitationButton, PendingInvitationMark } from "./PendingInvitation";
import {
  describeRole,
  memberDisplayName,
  roleName,
  versionsApproverHint,
} from "../roles";
import { useLanguage } from "../../i18n/LanguageContext";
import { MemberAvatar } from "./MemberAvatar";
import { ConfirmDialog } from "../../components/ConfirmDialog";

/** El proyecto a editar y a quién avisarle de los cambios. */
type ProjectEditProps = {
  project: Project;
  roles: ProjectRole[];
  currentUser: AuthUser;
  canManageParticipants: boolean;
  onBack: () => void;
  onRefresh: () => Promise<void>;
};

/** A quién se le están editando roles: un candidato a sumar o un integrante ya en el proyecto. */
type EditSelection =
  | { kind: "candidate"; user: UserSearchResult }
  | { kind: "member"; member: ProjectMember }
  | null;

const MEMBER_COLOR_VARIANTS = 4;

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

/**
 * Pantalla dedicada a editar un proyecto: datos generales y gestión de
 * integrantes en la misma vista (sin popups). La gestión de participantes
 * reusa el mismo patrón de "transferencia" que la creación, pero acá cada
 * acción se persiste de inmediato contra el backend.
 */
export function ProjectEdit({
  project,
  roles,
  currentUser,
  canManageParticipants,
  onBack,
  onRefresh,
}: ProjectEditProps) {
  const { language, t } = useLanguage();
  // Datos del proyecto
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [dataError, setDataError] = useState("");
  const [dataStatus, setDataStatus] = useState<"idle" | "saving" | "saved">("idle");

  // Integrantes
  const [allUsers, setAllUsers] = useState<UserSearchResult[]>([]);
  // Solo hay carga si el usuario puede gestionar participantes (si no, la lista
  // es de solo lectura y no se piden los usuarios del sistema).
  const [isLoadingUsers, setIsLoadingUsers] = useState(canManageParticipants);
  const [usersError, setUsersError] = useState("");
  const [filter, setFilter] = useState("");
  const [selection, setSelection] = useState<EditSelection>(null);
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [draftApprover, setDraftApprover] = useState(false);
  const [memberError, setMemberError] = useState("");
  const [isMemberSaving, setIsMemberSaving] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const invitations = usePendingInvitations(project, canManageParticipants);
  const { pendingUserIds } = invitations;

  useEffect(() => {
    if (!canManageParticipants) {
      return;
    }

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
  }, [canManageParticipants, filter, language]);

  // `useMemo` guarda el resultado y lo recalcula solo si cambian las
  // dependencias.
  const memberUserIds = useMemo(
    () => new Set(project.members.map((member) => member.user_id)),
    [project.members],
  );

  const candidates = useMemo(() => {
    const term = filter.trim().toLowerCase();

    return allUsers.filter((user) => {
      if (memberUserIds.has(user.id) || pendingUserIds.has(user.id)) {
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
  }, [allUsers, memberUserIds, pendingUserIds, filter]);

  // El dueño va primero; el resto conserva el orden que trae el backend.
  const orderedMembers = useMemo(() => {
    const owner = project.members.filter((member) => member.user_id === project.owner_id);
    const others = project.members.filter((member) => member.user_id !== project.owner_id);
    return [...owner, ...others];
  }, [project.members, project.owner_id]);

  const handleSaveData = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setDataError(t("El nombre es obligatorio", "Name is required"));
      return;
    }

    setDataStatus("saving");
    setDataError("");
    try {
      await updateProject(project.id, { name: name.trim(), description });
      await onRefresh();
      setDataStatus("saved");
    } catch (err) {
      setDataError(language === "en" ? englishError(err, "The project could not be saved") : errorMessage(err, "No se pudo guardar el proyecto"));
      setDataStatus("idle");
    }
  };

  const selectCandidate = (user: UserSearchResult) => {
    setSelection({ kind: "candidate", user });
    setDraftRoles([]);
    setDraftApprover(false);
    setMemberError("");
  };

  const selectMember = (member: ProjectMember) => {
    setSelection({ kind: "member", member });
    setDraftRoles(member.roles);
    setDraftApprover(member.versions_approver);
    setMemberError("");
  };

  const clearSelection = () => {
    setSelection(null);
    setDraftRoles([]);
    setDraftApprover(false);
    setMemberError("");
  };

  const toggleDraftRole = (code: string) => {
    setDraftRoles((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  };

  const confirmSelection = async () => {
    if (!selection) {
      return;
    }

    setIsMemberSaving(true);
    setMemberError("");
    try {
      if (selection.kind === "candidate") {
        await inviteProjectMember(project.id, {
          user_id: selection.user.id,
          role_codes: draftRoles,
          versions_approver: draftApprover,
        });
        await invitations.reload();
      } else {
        const { member } = selection;
        // Solo se pega al backend lo que efectivamente cambió, para no disparar
        // notificaciones ni escrituras de más.
        const rolesChanged =
          draftRoles.length !== member.roles.length ||
          !draftRoles.every((code) => member.roles.includes(code));
        if (rolesChanged) {
          await setMemberRoles(member.id, draftRoles);
        }
        if (draftApprover !== member.versions_approver) {
          await setMemberVersionsApprover(member.id, draftApprover);
        }
      }
      await onRefresh();
      clearSelection();
    } catch (err) {
      setMemberError(language === "en" ? englishError(err, "The member could not be saved") : errorMessage(err, "No se pudo guardar el integrante"));
    } finally {
      setIsMemberSaving(false);
    }
  };

  const removeSelectedMember = async () => {
    setConfirmingRemove(false);
    if (selection?.kind !== "member") {
      return;
    }

    setIsMemberSaving(true);
    setMemberError("");
    try {
      await removeProjectMember(selection.member.id);
      await onRefresh();
      clearSelection();
    } catch (err) {
      setMemberError(language === "en" ? englishError(err, "The member could not be removed") : errorMessage(err, "No se pudo quitar al integrante"));
    } finally {
      setIsMemberSaving(false);
    }
  };

  const selectedMemberIsOwner =
    selection?.kind === "member" && selection.member.user_id === project.owner_id;

  return (
    <section className="project-edit" aria-label={`${t("Editar", "Edit")} ${project.name}`}>
      <div className="workspace-bar">
        <nav className="breadcrumb" aria-label={t("Ruta de navegación", "Breadcrumb")}>
          <button type="button" onClick={onBack}>
            {t("Proyectos", "Projects")}
          </button>
          <ChevronRight aria-hidden="true" />
          <button type="button" onClick={onBack}>
            {project.name}
          </button>
          <ChevronRight aria-hidden="true" />
          <span aria-current="page">{t("Editar", "Edit")}</span>
        </nav>

        <button className="button-ghost" type="button" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />
          {t("Volver al proyecto", "Back to project")}
        </button>
      </div>

      <header className="page-header">
        <h1>{t("Editar proyecto", "Edit project")}</h1>
        <p>{t("Actualizá la información del proyecto y gestioná quién participa.", "Update project information and manage its members.")}</p>
      </header>

      <form className="card edit-card" onSubmit={handleSaveData}>
        <div className="wizard-section-head">
          <span className="wizard-section-icon">
            <BookOpen aria-hidden="true" />
          </span>
          <div>
            <h2>{t("Datos del proyecto", "Project details")}</h2>
            <p>{t("El nombre y la descripción que ve el equipo para ubicarse.", "The name and description the team uses to identify the project.")}</p>
          </div>
        </div>

        <label className="wizard-field">
          <span className="field-label">{t("Nombre del proyecto", "Project name")}</span>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setDataStatus("idle");
            }}
            placeholder={t("Ontología sobre...", "Ontology about...")}
            maxLength={255}
          />
        </label>

        <label className="wizard-field">
          <span className="field-label">{t("Descripción", "Description")}</span>
          <textarea
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              setDataStatus("idle");
            }}
            placeholder={t("Qué representa la ontología, qué alcance tiene y qué se busca resolver.", "What the ontology represents, its scope, and what it is intended to solve.")}
            rows={5}
          />
        </label>

        <div className="edit-card-actions">
          {dataError && <p className="form-error">{dataError}</p>}
          {dataStatus === "saved" && <p className="edit-saved">{t("Cambios guardados.", "Changes saved.")}</p>}
          <button className="button-primary" type="submit" disabled={dataStatus === "saving"}>
            {dataStatus === "saving" ? t("Guardando...", "Saving...") : t("Guardar datos", "Save details")}
          </button>
        </div>
      </form>

      <section className="card edit-card">
        <div className="wizard-section-head">
          <span className="wizard-section-icon">
            <Users aria-hidden="true" />
          </span>
          <div>
            <h2>{t("Integrantes", "Members")}</h2>
            <p>
              {canManageParticipants
                ? t("Invitá personas, cambiales los roles o eliminalas del proyecto. Cada invitación debe ser aceptada.", "Invite people, change their roles, or remove them from the project. Every invitation must be accepted.")
                : t("Lista de participantes del proyecto.", "Project member list.")}
            </p>
          </div>
        </div>

        {canManageParticipants ? (
          <div className="transfer">
            <div className="transfer-panel">
              <div className="transfer-panel-header">
                <h3>{t("Personas", "People")}</h3>
                <span className="transfer-count">{candidates.length}</span>
              </div>
              <div className="transfer-filter-wrap">
                <Search className="transfer-filter-icon" aria-hidden="true" />
                <input
                  className="transfer-filter"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                  placeholder={t("Buscar por nombre, email o usuario", "Search by name, email, or username")}
                  aria-label={t("Buscar usuarios", "Search users")}
                />
              </div>
              <div className="transfer-list">
                {isLoadingUsers && <p className="transfer-empty">{t("Cargando usuarios...", "Loading users...")}</p>}
                {usersError && <p className="form-error">{usersError}</p>}
                {!isLoadingUsers && !usersError && candidates.length === 0 && (
                  <p className="transfer-empty">
                    {filter.trim()
                      ? t("Ningún usuario coincide con el filtro.", "No users match the filter.")
                      : t("No hay colaboradores anteriores para sugerir. Usá el buscador para encontrar a alguien.", "There are no previous collaborators to suggest. Use search to find someone.")}
                  </p>
                )}
                {candidates.map((user, index) => (
                  <button
                    key={user.id}
                    className={`transfer-row ${
                      selection?.kind === "candidate" && selection.user.id === user.id
                        ? "transfer-row-selected"
                        : ""
                    }`}
                    type="button"
                    onClick={() => selectCandidate(user)}
                    aria-pressed={selection?.kind === "candidate" && selection.user.id === user.id}
                  >
                    <MemberAvatar person={user} colorIndex={index} />
                    <span className="transfer-row-text">
                      <strong>{memberDisplayName(user)}</strong>
                      {user.full_name.trim() && <span>{user.email}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="transfer-config">
              {!selection ? (
                <div className="transfer-config-empty">
                  <Users aria-hidden="true" />
                  <p>{t("Seleccioná a alguien para asignarle sus roles.", "Select someone to assign their roles.")}</p>
                  <p className="transfer-config-empty-hint">
                    {t("Elegí una persona de la izquierda para invitarla, o un integrante de la derecha para cambiarle los roles o quitarlo.", "Choose someone on the left to invite them, or a member on the right to change their roles or remove them.")}
                  </p>
                </div>
              ) : (
                <>
                  <div className="transfer-config-user">
                    <MemberAvatar
                      person={selection.kind === "candidate" ? selection.user : selection.member}
                      colorIndex={1}
                      profileImageUrl={
                        selection.kind === "member" && selection.member.user_id === currentUser.id
                          ? currentUser.profile_image_url
                          : selection.kind === "candidate"
                            ? selection.user.profile_image_url
                            : selection.member.profile_image_url
                      }
                    />
                    <div>
                      <strong>
                        {selection.kind === "candidate"
                          ? memberDisplayName(selection.user)
                          : memberDisplayName(selection.member)}
                      </strong>
                      {selection.kind === "candidate" && selection.user.full_name.trim() && (
                        <span>{selection.user.email}</span>
                      )}
                    </div>
                  </div>

                  <fieldset className="transfer-config-group">
                    <legend>{t("Roles", "Roles")}</legend>
                    <p className="transfer-config-note">
                      {t("Puede tener más de uno. Sin roles, la persona ve el proyecto pero no puede modificar nada.", "A person can have more than one role. Without roles, they can view the project but cannot change anything.")}
                    </p>
                    {roles.map((role) => {
                      // El dueño puede sumar o quitar sus demás roles, pero
                      // siempre conserva Administrador para no dejar el
                      // proyecto sin quien pueda gestionarlo.
                      const lockedAdmin = selectedMemberIsOwner && role.code === "administrator";
                      return (
                        <label className="role-option role-option-block" key={role.code}>
                          <input
                            type="checkbox"
                            checked={lockedAdmin || draftRoles.includes(role.code)}
                            disabled={lockedAdmin}
                            onChange={() => toggleDraftRole(role.code)}
                          />
                          <span>
                            <strong>{roleName(role.code, roles, language)}</strong>
                            <em>{describeRole(role, language)}</em>
                          </span>
                        </label>
                      );
                    })}
                  </fieldset>

                  <fieldset className="transfer-config-group">
                    <legend>{t("Versiones", "Versions")}</legend>
                    <label className="role-option role-option-block">
                      <input
                        type="checkbox"
                        checked={draftApprover}
                        onChange={(event) => setDraftApprover(event.target.checked)}
                      />
                      <span>
                        <strong>{t("Puede aprobar versiones", "Can approve versions")}</strong>
                        <em>{versionsApproverHint(language)}</em>
                      </span>
                    </label>
                  </fieldset>

                  {memberError && <p className="form-error">{memberError}</p>}

                  <div className="transfer-config-actions">
                    {selection.kind === "member" && !selectedMemberIsOwner && (
                      <button
                        className="button-danger"
                        type="button"
                        onClick={() => setConfirmingRemove(true)}
                        disabled={isMemberSaving}
                      >
                        {t("Eliminar del proyecto", "Remove from project")}
                      </button>
                    )}
                    <button
                      className="button-ghost"
                      type="button"
                      onClick={clearSelection}
                      disabled={isMemberSaving}
                    >
                      {t("Cancelar", "Cancel")}
                    </button>
                    <button
                      className="button-primary"
                      type="button"
                      onClick={confirmSelection}
                      disabled={isMemberSaving}
                    >
                      {isMemberSaving
                        ? t("Guardando...", "Saving...")
                        : selection.kind === "member"
                          ? t("Guardar cambios", "Save changes")
                          : t("Enviar invitación", "Send invitation")}
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="transfer-panel">
              <div className="transfer-panel-header">
                <h3>{t("Participantes", "Members")}</h3>
                <span className="transfer-count">{project.members.length}</span>
              </div>
              <div className="transfer-list transfer-list-added">
                {orderedMembers.map((member, index) => {
                  const isMemberOwner = member.user_id === project.owner_id;
                  const rolesText =
                    member.roles.map((code) => roleName(code, roles, language)).join(" + ") ||
                    t("Sin roles asignados", "No roles assigned");
                  const isYou = member.user_id === currentUser.id;

                  if (isMemberOwner) {
                    return (
                      <button
                        className={`transfer-row transfer-row-owner ${
                          selection?.kind === "member" && selection.member.id === member.id
                            ? "transfer-row-selected"
                            : ""
                        }`}
                        key={member.id}
                        type="button"
                        onClick={() => selectMember(member)}
                        aria-pressed={
                          selection?.kind === "member" && selection.member.id === member.id
                        }
                      >
                        <MemberAvatar
                          person={member}
                          colorIndex={MEMBER_COLOR_VARIANTS - 1}
                          profileImageUrl={
                            isYou ? currentUser.profile_image_url : member.profile_image_url
                          }
                        />
                        <span className="transfer-row-text">
                          <strong>
                            {memberDisplayName(member)}
                            {isYou ? t(" (vos)", " (you)") : ""}
                          </strong>
                          <span>{rolesText}</span>
                          <em>{t("Dueño del proyecto", "Project owner")}</em>
                        </span>
                      </button>
                    );
                  }

                  return (
                    <button
                      key={member.id}
                      className={`transfer-row ${
                        selection?.kind === "member" && selection.member.id === member.id
                          ? "transfer-row-selected"
                          : ""
                      }`}
                      type="button"
                      onClick={() => selectMember(member)}
                      aria-pressed={
                        selection?.kind === "member" && selection.member.id === member.id
                      }
                    >
                      <MemberAvatar
                        person={member}
                        colorIndex={index}
                        profileImageUrl={
                          isYou ? currentUser.profile_image_url : member.profile_image_url
                        }
                      />
                      <span className="transfer-row-text">
                        <strong>
                          {memberDisplayName(member)}
                          {isYou ? t(" (vos)", " (you)") : ""}
                        </strong>
                        <span>{rolesText}</span>
                        {member.versions_approver && <em>{t("aprueba versiones", "approves versions")}</em>}
                      </span>
                    </button>
                  );
                })}
                {invitations.loading && (
                  <p className="transfer-empty">
                    {t("Cargando invitaciones pendientes...", "Loading pending invitations...")}
                  </p>
                )}
                {invitations.pending.map((invitation, index) => {
                  const rolesText =
                    invitation.role_codes
                      .map((code) => roleName(code, roles, language))
                      .join(" + ") || t("Sin roles asignados", "No roles assigned");
                  return (
                    <div className="transfer-row transfer-row-pending" key={`invitation-${invitation.id}`}>
                      <MemberAvatar
                        person={invitation}
                        colorIndex={orderedMembers.length + index}
                        profileImageUrl={invitation.profile_image_url}
                      />
                      <span className="transfer-row-text">
                        <strong>{memberDisplayName(invitation)}</strong>
                        <span>{rolesText}</span>
                        <PendingInvitationMark approvesVersions={invitation.versions_approver} />
                      </span>
                      <CancelInvitationButton
                        invitation={invitation}
                        disabled={invitations.cancellingId !== null}
                        onCancel={() => void invitations.cancel(invitation)}
                      />
                    </div>
                  );
                })}
                {invitations.error && <p className="form-error">{invitations.error}</p>}
              </div>
            </div>
          </div>
        ) : (
          <div className="transfer-list">
            {orderedMembers.map((member, index) => (
              <div className="transfer-row transfer-row-static" key={member.id}>
                <MemberAvatar
                  person={member}
                  colorIndex={index}
                  profileImageUrl={
                    member.user_id === currentUser.id
                      ? currentUser.profile_image_url
                      : member.profile_image_url
                  }
                />
                <span className="transfer-row-text">
                  <strong>{memberDisplayName(member)}</strong>
                  <span>
                    {member.roles.map((code) => roleName(code, roles, language)).join(" + ") ||
                      t("Sin roles asignados", "No roles assigned")}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {confirmingRemove && selection?.kind === "member" && (
        <ConfirmDialog
          danger
          title={t("Eliminar del proyecto", "Remove from project")}
          confirmLabel={t("Eliminar", "Remove")}
          busy={isMemberSaving}
          onCancel={() => setConfirmingRemove(false)}
          onConfirm={() => void removeSelectedMember()}
        >
          <p>
            {t(
              `¿Eliminar a ${memberDisplayName(selection.member)} del proyecto? Va a dejar de tener acceso a él.`,
              `Remove ${memberDisplayName(selection.member)} from the project? They will no longer have access to it.`,
            )}
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
