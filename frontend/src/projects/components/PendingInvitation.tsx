import { Clock3, X } from "lucide-react";

import { useLanguage } from "../../i18n/LanguageContext";
import type { ProjectInvitation } from "../api/projectsApi";
import { memberDisplayName } from "../roles";

/** La marca de que alguien todavía no respondió.
 *
 * Args (props):
 *   approvesVersions: decir también que va a poder aprobar versiones.
 *
 * Returns:
 *   El reloj con el texto.
 */
export function PendingInvitationMark({ approvesVersions = false }: { approvesVersions?: boolean }) {
  const { t } = useLanguage();
  return (
    <em className="invitation-mark">
      <Clock3 aria-hidden="true" />
      {t("Invitación pendiente", "Pending invitation")}
      {approvesVersions && ` · ${t("aprueba versiones", "approves versions")}`}
    </em>
  );
}

/** El botón para cancelar una invitación.
 *
 * Args (props):
 *   invitation: la invitación.
 *   disabled: ya se está cancelando una.
 *   onCancel: cancelarla.
 *
 * Returns:
 *   El botón.
 */
export function CancelInvitationButton({
  invitation,
  disabled,
  onCancel,
}: {
  invitation: ProjectInvitation;
  disabled: boolean;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const name = memberDisplayName(invitation);
  return (
    <button
      className="invitation-cancel"
      type="button"
      onClick={onCancel}
      disabled={disabled}
      aria-label={t(`Cancelar invitación a ${name}`, `Cancel invitation to ${name}`)}
      title={t("Cancelar invitación", "Cancel invitation")}
    >
      <X aria-hidden="true" />
      <span>{t("Cancelar", "Cancel")}</span>
    </button>
  );
}
