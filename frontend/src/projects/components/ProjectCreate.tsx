import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  BookOpen,
  Check,
  ClipboardCheck,
  Clock,
  Info,
  Network,
  Pencil,
  Search,
  Users,
} from "lucide-react";
import { englishError } from "../../api/serverErrors";
import { searchUsers } from "../../auth/api/authApi";
import type { AuthUser, UserSearchResult } from "../../auth/api/authApi";
import { createProject } from "../api/projectsApi";
import type { NewProjectMember, Project, ProjectRole } from "../api/projectsApi";
import { describeRole, memberDisplayName, roleName, versionsApproverHint } from "../roles";
import { useLanguage } from "../../i18n/LanguageContext";
import { MemberAvatar } from "./MemberAvatar";

/** Lo que la pantalla de creación necesita de quien la abre. */
type ProjectCreateProps = {
  currentUser: AuthUser;
  roles: ProjectRole[];
  onCancel: () => void;
  onCreated: (project: Project) => void;
};

/** Participante ya sumado al borrador del proyecto, todavia sin persistir. */
/** Un participante mientras se está armando el proyecto.
 *
 * Todavía no existe en el backend: es lo que se eligió en pantalla, y viaja
 * entero recién al crear.
 */
type DraftMember = {
  user: UserSearchResult;
  roleCodes: string[];
  versionsApprover: boolean;
};

/** Qué está mostrando el panel de la derecha.
 *
 * Es un **tipo unión discriminada**: cada variante tiene un campo `kind` que
 * dice cuál es, y TypeScript usa ese campo para saber qué otros campos existen
 * en cada caso. Así no hace falta un objeto con todo opcional.
 */
type Selection =
  | { kind: "candidate"; user: UserSearchResult }
  | { kind: "member"; user: UserSearchResult }
  | { kind: "owner" }
  | null;

const MEMBER_COLOR_VARIANTS = 4;

/** El rol que quien crea el proyecto tiene siempre: se ve marcado y no se saca. */
const ADMIN_ROLE = "administrator";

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

/** La etiqueta de un campo, con su ayuda al lado.
 *
 * Args (props):
 *   children: el texto de la etiqueta.
 *   hint: la aclaración.
 *
 * Returns:
 *   La etiqueta.
 */
function FieldLabel({ children, hint }: { children: string; hint: string }) {
  return (
    <span className="field-label">
      {children}
      <Info className="field-info" aria-hidden="true" />
      <span className="sr-only">{hint}</span>
    </span>
  );
}

/** Una persona en la lista de candidatos, con su acción.
 *
 * Args (props):
 *   user: la persona.
 *   selected: si ya está en el equipo del proyecto que se arma.
 *   onToggle: sumarla o sacarla.
 *
 * Returns:
 *   La fila.
 */
function UserRow({
  user,
  isSelected,
  onSelect,
  detail,
  colorIndex = 0,
}: {
  user: UserSearchResult;
  isSelected: boolean;
  onSelect: () => void;
  detail?: string;
  colorIndex?: number;
}) {
  return (
    <button
      className={`transfer-row ${isSelected ? "transfer-row-selected" : ""}`}
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
    >
      <MemberAvatar person={user} colorIndex={colorIndex} />
      <span className="transfer-row-text">
        <strong>{memberDisplayName(user)}</strong>
        {/* El email solo como dato secundario cuando ya se muestra el nombre. */}
        {user.full_name.trim() && <span>{user.email}</span>}
        {detail && <em>{detail}</em>}
      </span>
    </button>
  );
}

/** Panel informativo de la derecha. Cambia de contenido segun el paso para
 *  responder la duda que corresponde a ese momento. */
/** El panel lateral que explica en qué paso se está.
 *
 * Args (props):
 *   step: el paso actual.
 *
 * Returns:
 *   La explicación del paso.
 */
function StepAside({ step }: { step: number }) {
  const { t } = useLanguage();

  if (step === 0) {
    return (
      <aside className="wizard-aside" aria-label={t("Qué es un proyecto", "What is a project")}>
        <h2>{t("¿Qué es un proyecto?", "What is a project?")}</h2>
        <p className="wizard-aside-lead">
          {t(
            "Un proyecto reúne el trabajo alrededor de una o varias ontologías: su modelo, las versiones que va teniendo, el equipo y la asistencia con IA.",
            "A project brings together the work around one or more ontologies: their model, versions, team, and AI assistance.",
          )}
        </p>
        <ul className="wizard-aside-list">
          <li>
            <span className="wizard-aside-icon">
              <Network aria-hidden="true" />
            </span>
            <span>
              <strong>{t("Modelo de conocimiento", "Knowledge model")}</strong>
              {t("Definí clases, propiedades y relaciones.", "Define classes, properties, and relationships.")}
            </span>
          </li>
          <li>
            <span className="wizard-aside-icon">
              <Users aria-hidden="true" />
            </span>
            <span>
              <strong>{t("Trabajo en equipo", "Teamwork")}</strong>
              {t("Colaborá con otros en su construcción.", "Collaborate with others to build it.")}
            </span>
          </li>
          <li>
            <span className="wizard-aside-icon">
              <Clock aria-hidden="true" />
            </span>
            <span>
              <strong>{t("Proceso iterativo", "Iterative process")}</strong>
              {t("Congelá versiones de referencia y volvé atrás si hace falta.", "Freeze reference versions and go back when needed.")}
            </span>
          </li>
        </ul>
      </aside>
    );
  }

  return (
    <aside className="wizard-aside" aria-label={t("Qué pasa al confirmar", "What happens after confirmation")}>
      <h2>{t("¿Qué pasa al confirmar?", "What happens after confirmation?")}</h2>
      <ul className="wizard-aside-list">
        <li>
          <span className="wizard-aside-icon">
            <ClipboardCheck aria-hidden="true" />
          </span>
          <span>
            <strong>{t("Se crea el proyecto", "The project is created")}</strong>
            {t("Quedás como administrador del equipo.", "You become the team administrator.")}
          </span>
        </li>
        <li>
          <span className="wizard-aside-icon">
            <BellRing aria-hidden="true" />
          </span>
          <span>
            <strong>{t("Se avisa al equipo", "The team is notified")}</strong>
            {t("Cada participante recibe una notificación.", "Each participant receives a notification.")}
          </span>
        </li>
        <li>
          <span className="wizard-aside-icon">
            <Pencil aria-hidden="true" />
          </span>
          <span>
            <strong>{t("Nada es definitivo", "Nothing is final")}</strong>
            {t("Podés editar los datos y el equipo después.", "You can edit project details and the team later.")}
          </span>
        </li>
      </ul>
    </aside>
  );
}

/**
 * El asistente para crear un proyecto.
 *
 * Todo lo que se elige —nombre, descripción, equipo, roles— vive en el estado
 * de este componente hasta el final. Recién al confirmar viaja al backend en un
 * solo pedido, que lo crea todo dentro de una transacción: un participante
 * inválido no deja un proyecto a medio armar.
 *
 * Al dueño no hace falta agregarlo: entra solo como administrador. Su fila se
 * elige como la de cualquiera para sumarse otros roles —el de administrador
 * no los incluye: sin uno que edite la ontología, no podría ni cargarla— y
 * para aprobar versiones.
 *
 * Args (props):
 *   currentUser: quien lo está creando, que queda como dueño.
 *   roles: los roles disponibles, para ofrecerlos.
 *   onCancel: salir sin crear nada.
 *   onCreated: avisar con el proyecto ya creado.
 *
 * Returns:
 *   El asistente.
 */
export function ProjectCreate({ currentUser, roles, onCancel, onCreated }: ProjectCreateProps) {
  const { language, t } = useLanguage();
  const [step, setStep] = useState(0);

  const steps = [
    { title: t("De qué se trata", "About the project"), subtitle: t("Información básica", "Basic information") },
    { title: t("Quiénes participan", "Participants"), subtitle: t("Roles y miembros", "Roles and members") },
  ];

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const [allUsers, setAllUsers] = useState<UserSearchResult[]>([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(true);
  const [usersError, setUsersError] = useState("");
  const [filter, setFilter] = useState("");

  const [draftMembers, setDraftMembers] = useState<DraftMember[]>([]);
  // Lo que quien crea elige para sí. Arranca como antes: solo administrador.
  const [ownerRoles, setOwnerRoles] = useState<string[]>([ADMIN_ROLE]);
  const [ownerApprover, setOwnerApprover] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  // Buffer de edicion del panel central: no se aplica hasta confirmar.
  const [draftRoles, setDraftRoles] = useState<string[]>([]);
  const [draftApprover, setDraftApprover] = useState(false);

  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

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
          if (!cancelled) {
            setUsersError(errorMessage(err, t("No se pudieron cargar los usuarios", "Users could not be loaded")));
          }
        })
        .finally(() => {
          if (!cancelled) setIsLoadingUsers(false);
        });
    }, filter.trim() ? 250 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [filter, t]);

  // `useMemo` guarda el resultado y lo recalcula solo si cambian las
  // dependencias.
  const addedUserIds = useMemo(
    () => new Set(draftMembers.map((member) => member.user.id)),
    [draftMembers],
  );

  const candidates = useMemo(() => {
    const term = filter.trim().toLowerCase();

    return allUsers.filter((user) => {
      // El creador ya queda como administrador, no se elige a si mismo.
      if (user.id === currentUser.id || addedUserIds.has(user.id)) {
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
  }, [allUsers, addedUserIds, currentUser.id, filter]);

  const selectCandidate = (user: UserSearchResult) => {
    setSelection({ kind: "candidate", user });
    setDraftRoles([]);
    setDraftApprover(false);
  };

  const selectMember = (member: DraftMember) => {
    setSelection({ kind: "member", user: member.user });
    setDraftRoles(member.roleCodes);
    setDraftApprover(member.versionsApprover);
  };

  const selectOwner = () => {
    setSelection({ kind: "owner" });
    setDraftRoles(ownerRoles);
    setDraftApprover(ownerApprover);
  };

  const clearSelection = () => {
    setSelection(null);
    setDraftRoles([]);
    setDraftApprover(false);
  };

  const toggleDraftRole = (code: string) => {
    setDraftRoles((current) =>
      current.includes(code) ? current.filter((item) => item !== code) : [...current, code],
    );
  };

  const confirmSelection = () => {
    if (!selection) {
      return;
    }

    if (selection.kind === "owner") {
      setOwnerRoles(draftRoles.includes(ADMIN_ROLE) ? draftRoles : [ADMIN_ROLE, ...draftRoles]);
      setOwnerApprover(draftApprover);
      clearSelection();
      return;
    }

    const { user } = selection;
    setDraftMembers((current) => {
      const updated = {
        user,
        roleCodes: draftRoles,
        versionsApprover: draftApprover,
      };
      const index = current.findIndex((member) => member.user.id === user.id);

      // Al editar a alguien que ya estaba se lo reemplaza en su lugar, para que
      // no salte al final de la lista mientras se le tocan los roles.
      if (index === -1) {
        return [...current, updated];
      }

      return current.map((member, position) => (position === index ? updated : member));
    });

    clearSelection();
  };

  const removeSelectedMember = () => {
    if (selection?.kind !== "member") {
      return;
    }

    const { user } = selection;
    setDraftMembers((current) => current.filter((member) => member.user.id !== user.id));
    clearSelection();
  };

  const roleNamesOf = (roleCodes: string[]) =>
    roleCodes.map((code) => roleName(code, roles, language));

  const goNext = () => {
    if (step === 0 && !name.trim()) {
      setError(t("Poné un nombre para el proyecto antes de seguir.", "Enter a project name before continuing."));
      return;
    }

    setError("");
    setStep((current) => Math.min(steps.length - 1, current + 1));
  };

  const goBack = () => {
    setError("");
    setStep((current) => Math.max(0, current - 1));
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError(t("Poné un nombre para el proyecto antes de crearlo.", "Enter a project name before creating it."));
      setStep(0);
      return;
    }

    setIsSaving(true);
    setError("");

    // Quien crea viaja en la lista con lo que eligió para sí; el backend le
    // deja el de administrador igual.
    const members: NewProjectMember[] = [
      { user_id: currentUser.id, role_codes: ownerRoles, versions_approver: ownerApprover },
      ...draftMembers.map((member) => ({
        user_id: member.user.id,
        role_codes: member.roleCodes,
        versions_approver: member.versionsApprover,
      })),
    ];

    try {
      const project = await createProject({
        name: name.trim(),
        description: description.trim(),
        members,
        invite_members: true,
      });
      onCreated(project);
    } catch (err) {
      setError(errorMessage(err, t("No se pudo crear el proyecto", "The project could not be created")));
      setIsSaving(false);
    }
  };

  const selectedMember =
    selection?.kind === "member"
      ? draftMembers.find((member) => member.user.id === selection.user.id)
      : null;
  const ownerSelected = selection?.kind === "owner";
  const ownerName = currentUser.full_name || currentUser.username;
  // El panel del centro muestra a quien está elegido; quien crea no viene de
  // la búsqueda, así que se arma con sus datos.
  const selectedPerson: UserSearchResult | null = !selection
    ? null
    : selection.kind === "owner"
      ? {
          id: currentUser.id,
          username: currentUser.username,
          full_name: currentUser.full_name,
          email: currentUser.email,
          profile_image_url: currentUser.profile_image_url,
        }
      : selection.user;
  const ownerDetail = [
    roleNamesOf(ownerRoles).join(" + "),
    ownerApprover ? t("aprueba versiones", "approves versions") : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const isLastStep = step === steps.length - 1;

  return (
    <section className="wizard" aria-label={t("Crear un proyecto nuevo", "Create a new project")}>
      <header className="page-header">
        <h1>{t("Nuevo proyecto", "New project")}</h1>
        <p>
          {t(
            "Un proyecto es el espacio donde un equipo construye y hace evolucionar una ontología.",
            "A project is the workspace where a team builds and evolves an ontology.",
          )}
          <br />
          {t(
            "Acá definís de qué se trata y quiénes van a trabajar en ella.",
            "Here you define its purpose and who will work on it.",
          )}
        </p>
      </header>

      <div className="wizard-card">
        {/* El paso del equipo necesita el ancho completo para las dos listas. */}
        <div className={`wizard-grid ${step === 1 ? "wizard-grid-wide" : ""}`}>
          <ol className="wizard-steps" aria-label={t("Pasos", "Steps")}>
            {steps.map((item, index) => (
              <li
                key={item.title}
                className={`wizard-step ${index === step ? "wizard-step-active" : ""} ${
                  index < step ? "wizard-step-done" : ""
                }`}
                aria-current={index === step ? "step" : undefined}
              >
                <span className="wizard-step-marker">
                  {index < step ? <Check aria-hidden="true" /> : index + 1}
                </span>
                <span className="wizard-step-text">
                  <strong>{item.title}</strong>
                  <span>{item.subtitle}</span>
                </span>
              </li>
            ))}
          </ol>

          <div className="wizard-main">
            {step === 0 && (
              <>
                <div className="wizard-section-head">
                  <span className="wizard-section-icon">
                    <BookOpen aria-hidden="true" />
                  </span>
                  <div>
                    <h2>{t("De qué se trata", "About the project")}</h2>
                    <p>
                      {t(
                        "Esta información es la que va a ver el equipo para ubicarse: conviene que describa el dominio que la ontología representa y para qué se está modelando.",
                        "This information helps the team understand the project. Describe the domain represented by the ontology and why it is being modeled.",
                      )}
                    </p>
                  </div>
                </div>

                <label className="wizard-field">
                  <FieldLabel hint={t("Nombre con el que se identifica el proyecto en el listado", "Name used to identify the project in the list")}>
                    {t("Nombre del proyecto", "Project name")}
                  </FieldLabel>
                  <span className="field-hint">
                    {t(
                      "Cómo lo van a identificar en el listado. Suele nombrar el dominio modelado, por ejemplo \"Ontología de instituciones educativas\".",
                      "How it will appear in the list. It usually names the modeled domain, for example, \"Educational institutions ontology\".",
                    )}
                  </span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={t("Ontología sobre...", "Ontology about...")}
                    maxLength={255}
                    autoFocus
                  />
                </label>

                <label className="wizard-field">
                  <FieldLabel hint={t("Contexto del proyecto para el equipo y para la IA", "Project context for the team and AI tools")}>
                    {t("Descripción", "Description")}
                  </FieldLabel>
                  <span className="field-hint">
                    {t(
                      "Qué representa la ontología, qué alcance tiene y qué se busca resolver. Ayuda a que el equipo entienda el contexto y también sirve como insumo para las herramientas de enriquecimiento con IA. Se puede editar más adelante.",
                      "What the ontology represents, its scope, and the problem it aims to solve. This helps the team understand the context and can be used by AI enrichment tools. You can edit it later.",
                    )}
                  </span>
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder={t(
                      "Esta ontología modela... El objetivo es... Quedan fuera del alcance...",
                      "This ontology models... Its goal is... Out of scope...",
                    )}
                    rows={6}
                  />
                </label>
              </>
            )}

            {step === 1 && (
              <>
                <div className="wizard-section-head">
                  <span className="wizard-section-icon">
                    <Users aria-hidden="true" />
                  </span>
                  <div>
                    <h2>{t("Quiénes participan", "Participants")}</h2>
                    <p>
                      {t(
                        "Elegí a alguien de la izquierda, asignale sus roles y confirmá para invitarlo. La persona se suma cuando acepta. Tus propios roles se eligen desde tu fila a la derecha.",
                        "Choose someone from the left, assign their roles, and confirm to invite them. They join after accepting. Choose your own roles from your row on the right.",
                      )}
                    </p>
                  </div>
                </div>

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
                            : t("Todavía no compartiste proyectos con otras personas. Usá el buscador para encontrar a alguien.", "You have not shared projects with other people yet. Use search to find someone.")}
                        </p>
                      )}
                      {candidates.map((user, index) => (
                        <UserRow
                          key={user.id}
                          user={user}
                          colorIndex={index}
                          isSelected={
                            selection?.kind === "candidate" && selection.user.id === user.id
                          }
                          onSelect={() => selectCandidate(user)}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="transfer-config">
                    {!selectedPerson ? (
                      <div className="transfer-config-empty">
                        <Users aria-hidden="true" />
                        <p>{t("Seleccioná a alguien para asignarle sus roles.", "Select someone to assign their roles.")}</p>
                        <p className="transfer-config-empty-hint">
                          {t(
                            "Podés elegir a alguien de la izquierda para invitarlo, o a un participante de la derecha para modificar el borrador.",
                            "Choose someone from the left to invite them, or a participant from the right to edit the draft.",
                          )}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="transfer-config-user">
                          <MemberAvatar
                            person={selectedPerson}
                            colorIndex={ownerSelected ? MEMBER_COLOR_VARIANTS - 1 : 1}
                          />
                          <div>
                            <strong>
                              {memberDisplayName(selectedPerson)}
                              {ownerSelected && ` (${t("vos", "you")})`}
                            </strong>
                            {selectedPerson.full_name.trim() && <span>{selectedPerson.email}</span>}
                          </div>
                        </div>

                        <fieldset className="transfer-config-group">
                          <legend>{t("Roles", "Roles")}</legend>
                          <p className="transfer-config-note">
                            {ownerSelected
                              ? t(
                                  "Como creador quedás siempre como administrador, que maneja el proyecto y su equipo pero no edita la ontología: para cargarla y editarla sumate el rol que lo permite.",
                                  "As the creator you always remain an administrator, who manages the project and its team but does not edit the ontology: to upload and edit it, add the role that allows it.",
                                )
                              : t(
                                  "Puede tener más de uno. Sin roles, la persona ve el proyecto pero no puede modificar nada.",
                                  "A person can have more than one. Without roles, they can view the project but cannot modify it.",
                                )}
                          </p>
                          {roles.map((role) => {
                            // Quien crea conserva siempre el de administrador:
                            // se ve marcado pero no se puede desmarcar.
                            const lockedAdmin = ownerSelected && role.code === ADMIN_ROLE;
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

                        <div className="transfer-config-actions">
                          {selectedMember && (
                            <button
                              className="button-danger"
                              type="button"
                              onClick={removeSelectedMember}
                            >
                              {t("Quitar", "Remove")}
                            </button>
                          )}
                          <button className="button-ghost" type="button" onClick={clearSelection}>
                            {t("Cancelar", "Cancel")}
                          </button>
                          <button
                            className="button-primary"
                            type="button"
                            onClick={confirmSelection}
                          >
                            {selectedMember || ownerSelected
                              ? t("Guardar cambios", "Save changes")
                              : t("Agregar", "Add")}
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="transfer-panel">
                    <div className="transfer-panel-header">
                      <h3>{t("Participantes", "Participants")}</h3>
                      <span className="transfer-count">{draftMembers.length + 1}</span>
                    </div>

                    <div className="transfer-list transfer-list-added">
                      <button
                        className={`transfer-row transfer-row-owner ${
                          ownerSelected ? "transfer-row-selected" : ""
                        }`}
                        type="button"
                        onClick={selectOwner}
                        aria-pressed={ownerSelected}
                      >
                        <MemberAvatar
                          person={currentUser}
                          colorIndex={MEMBER_COLOR_VARIANTS - 1}
                        />
                        <span className="transfer-row-text">
                          <strong>
                            {ownerName} ({t("vos", "you")})
                          </strong>
                          <span>{ownerDetail}</span>
                          <em>
                            {t(
                              "Como creador quedás siempre como administrador.",
                              "As the creator, you always remain an administrator.",
                            )}
                          </em>
                        </span>
                      </button>

                      {draftMembers.map((member, index) => (
                        <UserRow
                          key={member.user.id}
                          user={member.user}
                          colorIndex={index}
                          isSelected={
                            selection?.kind === "member" && selection.user.id === member.user.id
                          }
                          onSelect={() => selectMember(member)}
                          detail={[
                            roleNamesOf(member.roleCodes).join(" + ") || t("Sin roles asignados", "No roles assigned"),
                            member.versionsApprover ? t("aprueba versiones", "approves versions") : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        />
                      ))}

                      {draftMembers.length === 0 && (
                        <p className="transfer-empty">
                          {t(
                            "Todavía no sumaste a nadie más. Podés crear el proyecto solo y agregar gente después.",
                            "You haven't added anyone else yet. You can create the project on your own and add people later.",
                          )}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="wizard-section-head">
                  <span className="wizard-section-icon">
                    <ClipboardCheck aria-hidden="true" />
                  </span>
                  <div>
                    <h2>{t("Revisión", "Review")}</h2>
                    <p>
                      {t(
                        "Repasá los datos antes de confirmar. Podés volver a cualquier paso para corregir, y todo esto también se puede editar una vez creado el proyecto.",
                        "Review the details before confirming. You can go back to any step to make corrections, and edit everything after the project is created.",
                      )}
                    </p>
                  </div>
                </div>

                <dl className="review-list">
                  <div className="review-item">
                    <dt>{t("Nombre del proyecto", "Project name")}</dt>
                    <dd>{name.trim() || <span className="review-empty">{t("Sin completar", "Not completed")}</span>}</dd>
                  </div>
                  <div className="review-item">
                    <dt>{t("Descripción", "Description")}</dt>
                    <dd>
                      {description.trim() || (
                        <span className="review-empty">
                          {t("Sin descripción. Se puede agregar después.", "No description. You can add one later.")}
                        </span>
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="review-team">
                  <h3>
                    {t("Equipo", "Team")}
                    <span className="transfer-count">{draftMembers.length + 1}</span>
                  </h3>
                  <div className="review-team-list">
                    <div className="transfer-row transfer-row-static">
                      <MemberAvatar
                        person={currentUser}
                        colorIndex={MEMBER_COLOR_VARIANTS - 1}
                      />
                      <span className="transfer-row-text">
                        <strong>
                          {ownerName} ({t("vos", "you")})
                        </strong>
                        <span>{roleNamesOf(ownerRoles).join(" + ")}</span>
                        {ownerApprover && <em>{t("Puede aprobar versiones", "Can approve versions")}</em>}
                      </span>
                    </div>

                    {draftMembers.map((member, index) => (
                      <div className="transfer-row transfer-row-static" key={member.user.id}>
                        <MemberAvatar person={member.user} colorIndex={index} />
                        <span className="transfer-row-text">
                          <strong>{memberDisplayName(member.user)}</strong>
                          <span>
                            {roleNamesOf(member.roleCodes).join(" + ") || t("Sin roles asignados", "No roles assigned")}
                          </span>
                          {member.versionsApprover && <em>{t("Puede aprobar versiones", "Can approve versions")}</em>}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {step !== 1 && <StepAside step={step} />}
        </div>

        <footer className="wizard-footer">
          {error && <p className="form-error">{error}</p>}
          <div className="wizard-footer-actions">
            <button className="button-ghost" type="button" onClick={onCancel} disabled={isSaving}>
              {t("Cancelar", "Cancel")}
            </button>
            {step > 0 && (
              <button className="button-ghost" type="button" onClick={goBack} disabled={isSaving}>
                <ArrowLeft aria-hidden="true" />
                {t("Atrás", "Back")}
              </button>
            )}
            {isLastStep ? (
              <button
                className="button-primary"
                type="button"
                onClick={handleSubmit}
                disabled={isSaving}
              >
                {isSaving ? t("Creando proyecto...", "Creating project...") : t("Crear proyecto", "Create project")}
                {!isSaving && <ArrowRight aria-hidden="true" />}
              </button>
            ) : (
              <button className="button-primary" type="button" onClick={goNext}>
                {t("Siguiente", "Next")}
                <ArrowRight aria-hidden="true" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </section>
  );
}
