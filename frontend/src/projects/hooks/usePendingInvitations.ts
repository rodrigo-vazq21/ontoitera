import { useCallback, useEffect, useMemo, useState } from "react";

import { englishError } from "../../api/serverErrors";
import { cancelProjectInvitation, fetchPendingProjectInvitations } from "../api/projectsApi";
import type { ApiError, Project, ProjectInvitation } from "../api/projectsApi";
import { uiText } from "../../i18n/uiText";
import { usePulse } from "./useProjectPulse";

/** El mensaje de un error, sea lo que sea que se haya lanzado. */
function errorMessage(error: unknown, spanish: string, english: string) {
  return uiText(
    error instanceof Error && error.message ? error.message : spanish,
    englishError(error, english),
  );
}

/** El mensaje para cuando no se pudo pedir la lista. */
function loadErrorMessage(error: unknown) {
  return errorMessage(
    error,
    "No se pudieron cargar las invitaciones pendientes",
    "Pending invitations could not be loaded",
  );
}

/**
 * Las invitaciones del proyecto que esperan respuesta.
 *
 * Las muestran Información general y la edición del proyecto. Lo que hacen los
 * demás —aceptar, rechazar, invitar o cancelar— llega solo, por el pulso.
 *
 * Args:
 *   project: el proyecto.
 *   enabled: si quien mira puede gestionar participantes. Sin ese permiso no se
 *     piden.
 *
 * Returns:
 *   Las pendientes, los ids de las personas invitadas, si se están cargando, el
 *   último error, cuál se está cancelando, `cancel` y `reload`.
 */
export function usePendingInvitations(project: Project, enabled: boolean) {
  const projectId = project.id;
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [loadError, setLoadError] = useState("");
  // Aparte del de carga: la lista se vuelve a pedir sola por el pulso, y eso no
  // tiene que borrar el motivo por el que no se pudo cancelar. Va con la
  // invitación, para que se vaya con ella.
  const [cancelError, setCancelError] = useState<{ id: number; message: string } | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);

  const reload = useCallback(async () => {
    try {
      setInvitations(await fetchPendingProjectInvitations(projectId));
      setLoadError("");
    } catch (err) {
      setLoadError(loadErrorMessage(err));
    }
  }, [projectId]);

  const { subscribe } = usePulse();
  useEffect(() => {
    if (!enabled) return;
    return subscribe((snapshot, previous) => {
      if (previous === null || snapshot.projectId !== projectId) return;
      if (snapshot.pulse.invitations?.token !== previous.pulse.invitations?.token) reload();
    });
  }, [enabled, subscribe, projectId, reload]);

  // La primera carga va aparte de `reload`: si el proyecto cambia mientras se
  // pide, la respuesta vieja no pisa la nueva.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    fetchPendingProjectInvitations(projectId)
      .then((result) => {
        if (cancelled) return;
        setInvitations(result);
        setLoadError("");
      })
      .catch((err) => {
        if (!cancelled) setLoadError(loadErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, projectId]);

  const cancel = async (invitation: ProjectInvitation) => {
    setCancellingId(invitation.id);
    setCancelError(null);
    try {
      await cancelProjectInvitation(invitation.id);
    } catch (err) {
      // Si ya no existe, alguien la respondió o la canceló antes: se va de la
      // lista igual, y quien aceptó aparece como integrante.
      if ((err as ApiError).status !== 404) {
        setCancelError({
          id: invitation.id,
          message: errorMessage(
            err,
            "No se pudo cancelar la invitación",
            "The invitation could not be cancelled",
          ),
        });
        return;
      }
    } finally {
      setCancellingId(null);
    }
    setInvitations((current) => current.filter((item) => item.id !== invitation.id));
  };

  // Quien ya es integrante no está pendiente, aunque la lista todavía no se haya
  // enterado: los integrantes llegan por otro pulso.
  const pending = useMemo(() => {
    const memberIds = new Set(project.members.map((member) => member.user_id));
    return enabled ? invitations.filter((invitation) => !memberIds.has(invitation.user_id)) : [];
  }, [enabled, invitations, project.members]);
  const pendingUserIds = useMemo(
    () => new Set(pending.map((invitation) => invitation.user_id)),
    [pending],
  );

  const shownCancelError =
    cancelError !== null && pending.some((invitation) => invitation.id === cancelError.id)
      ? cancelError.message
      : "";

  return {
    pending,
    pendingUserIds,
    loading: enabled && loading,
    // Sin permiso no se muestra nada de las invitaciones, tampoco un error de antes.
    error: enabled ? shownCancelError || loadError : "",
    cancellingId,
    cancel,
    reload,
  };
}
