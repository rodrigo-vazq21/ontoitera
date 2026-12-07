import { useEffect, useRef, useState } from "react";
import { Check, Mail, Trash2, X } from "lucide-react";
import { useClickOutside } from "../../hooks/useClickOutside";
import {
  deleteNotification,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  respondToProjectInvitation,
} from "../api/notificationsApi";
import type { ApiError, NotificationItem } from "../api/notificationsApi";
import { useLanguage } from "../../i18n/LanguageContext";
import type { AccountPulseHandle } from "../../projects/hooks/useAccountPulse";

/** Una fecha ISO como la escribiría alguien acá.
 *
 * El backend manda ISO 8601 porque es lo que se transporta sin ambigüedad; el
 * formato local se arma recién al mostrarlo.
 *
 * Args:
 *   iso: la fecha tal como vino del backend.
 *
 * Returns:
 *   Día, mes y hora en formato uruguayo.
 */
function formatDateTime(iso: string, language: "es" | "en") {
  return new Date(iso).toLocaleString(language === "en" ? "en-US" : "es-UY", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * La campanita de avisos, con su panel desplegable.
 *
 * Mantiene tres cosas en estado: los avisos, cuántos hay sin leer, y si el
 * panel está abierto. Cada vez que uno cambia, React vuelve a dibujar el
 * componente.
 *
 * El panel se cierra al hacer click afuera; de eso se encarga
 * `useClickOutside`, que necesita una referencia al elemento "de adentro" —eso
 * es `wrapRef`— para saber qué clicks no cuentan.
 *
 * Returns:
 *   El botón con su contador, y el panel cuando está abierto.
 */
export function NotificationsBell({ pulse }: { pulse?: AccountPulseHandle }) {
  const { language, t } = useLanguage();
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [invitationError, setInvitationError] = useState("");
  const [respondingInvitationId, setRespondingInvitationId] = useState<number | null>(null);
  // Ref al elemento que contiene el panel: `useClickOutside` lo usa para saber
  // si un clic cayó afuera.
  const wrapRef = useRef<HTMLDivElement>(null);

  useClickOutside(wrapRef, () => setIsOpen(false), isOpen);

  // Los avisos llegan solos, con el pulso de la cuenta: trae el más nuevo y
  // cuántos hay sin leer, y recién si no coincide con lo cargado se pide la
  // lista. Antes se pedía una vez al entrar, y a quien sumaban a un proyecto no
  // se enteraba hasta recargar la página.
  //
  // Se compara contra lo cargado y no contra la foto anterior del pulso: un
  // aviso que llega mientras se carga la lista no se escapa.
  const subscribe = pulse?.subscribe;
  useEffect(() => {
    let cancelled = false;
    let loaded: { latest: number | null; unread: number } | null = null;
    let loading = false;
    // Llegó una foto distinta mientras se cargaba: se vuelve a cargar al terminar.
    let again = false;

    const load = () => {
      loading = true;
      fetchNotifications()
        .then((data) => {
          if (cancelled) return;
          setNotifications(data.results);
          setUnreadCount(data.unread_count);
          loaded = { latest: data.results[0]?.id ?? null, unread: data.unread_count };
        })
        .catch(() => {
          // Sin red o sin servidor: el próximo cambio lo vuelve a intentar.
        })
        .finally(() => {
          loading = false;
          if (again && !cancelled) {
            again = false;
            load();
          }
        });
    };

    load();
    const unsubscribe = subscribe?.((next) => {
      const { latest_id, unread } = next.notifications;
      if (loaded !== null && loaded.latest === latest_id && loaded.unread === unread) return;
      if (loading) {
        again = true;
        return;
      }
      load();
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [subscribe]);

  const handleNotificationClick = async (notification: NotificationItem) => {
    if (notification.is_read) {
      return;
    }

    try {
      await markNotificationRead(notification.id);
      setNotifications((current) =>
        current.map((item) => (item.id === notification.id ? { ...item, is_read: true } : item)),
      );
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch {
      // La notificacion sigue visible como no leida; el usuario puede reintentar.
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsRead();
      setNotifications((current) => current.map((item) => ({ ...item, is_read: true })));
      setUnreadCount(0);
    } catch {
      // Sin cambios visibles si falla; el usuario puede reintentar.
    }
  };

  const handleDelete = async (notification: NotificationItem) => {
    try {
      await deleteNotification(notification.id);
      setNotifications((current) => current.filter((item) => item.id !== notification.id));
      if (!notification.is_read) {
        setUnreadCount((count) => Math.max(0, count - 1));
      }
    } catch {
      // La notificacion sigue visible; el usuario puede reintentar.
    }
  };

  const handleInvitation = async (
    notification: NotificationItem,
    response: "accept" | "decline",
  ) => {
    const invitationId = notification.metadata?.invitation_id;
    if (typeof invitationId !== "number") return;
    setRespondingInvitationId(invitationId);
    setInvitationError("");
    const removeFromList = () => {
      setNotifications((current) => current.filter((item) => item.id !== notification.id));
      if (!notification.is_read) {
        setUnreadCount((count) => Math.max(0, count - 1));
      }
    };
    try {
      await respondToProjectInvitation(invitationId, response);
      removeFromList();
    } catch (error) {
      // La cancelaron o borraron el proyecto. El pulso no siempre lo avisa: mira
      // el aviso más nuevo y cuántos hay sin leer, y este puede no cambiar
      // ninguno de los dos.
      if ((error as ApiError).status === 404) {
        setInvitationError(
          t("La invitación ya no está disponible.", "The invitation is no longer available."),
        );
        removeFromList();
        // Si la cancelaron ya no está en el servidor; si borraron el proyecto, sí.
        deleteNotification(notification.id).catch(() => undefined);
        return;
      }
      setInvitationError(
        error instanceof Error
          ? error.message
          : t("No se pudo responder la invitación.", "The invitation could not be answered."),
      );
    } finally {
      setRespondingInvitationId(null);
    }
  };

  return (
    <div className="notifications-wrap" ref={wrapRef}>
      <button
        className={`toolbar-icon notifications-icon ${isOpen ? "toolbar-icon-active" : ""}`}
        type="button"
        aria-label={t("Notificaciones", "Notifications")}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        onClick={() => setIsOpen((open) => !open)}
      >
        <Mail aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="notification-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>
        )}
      </button>

      {isOpen && (
        <div className="notifications-panel" role="menu" aria-label={t("Notificaciones", "Notifications")}>
          <div className="notifications-panel-header">
            <h2>{t("Notificaciones", "Notifications")}</h2>
            {unreadCount > 0 && (
              <button className="notifications-mark-all" type="button" onClick={handleMarkAllRead}>
                {t("Marcar todas como leídas", "Mark all as read")}
              </button>
            )}
          </div>

          {notifications.length === 0 && (
            <p className="notifications-empty">{t("Todavía no tenés notificaciones.", "You don't have any notifications yet.")}</p>
          )}

          {invitationError && <p className="notifications-error">{invitationError}</p>}

          {notifications.map((notification) => (
            <div
              key={notification.id}
              className={`notification-item ${!notification.is_read ? "notification-item-unread" : ""}`}
            >
              <button
                className="notification-item-main"
                type="button"
                role="menuitem"
                onClick={() => handleNotificationClick(notification)}
              >
                <span className="notification-item-message">{notification.message}</span>
                <span className="notification-item-time">{formatDateTime(notification.created_at, language)}</span>
              </button>
              <button
                className="notification-item-delete"
                type="button"
                aria-label={t("Eliminar notificación", "Delete notification")}
                title={t("Eliminar notificación", "Delete notification")}
                onClick={() => handleDelete(notification)}
              >
                <Trash2 aria-hidden="true" />
              </button>
              {notification.notification_type === "PROJECT_INVITATION" &&
                typeof notification.metadata?.invitation_id === "number" && (
                  <div className="notification-invitation-actions">
                    <button
                      type="button"
                      onClick={() => handleInvitation(notification, "decline")}
                      disabled={respondingInvitationId === notification.metadata?.invitation_id}
                    >
                      <X aria-hidden="true" /> {t("Rechazar", "Decline")}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInvitation(notification, "accept")}
                      disabled={respondingInvitationId === notification.metadata?.invitation_id}
                    >
                      <Check aria-hidden="true" /> {t("Aceptar", "Accept")}
                    </button>
                  </div>
                )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
