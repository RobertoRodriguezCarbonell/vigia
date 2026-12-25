/**
 * Notification channels live here. Each channel will be an adapter with the
 * same interface; the first one (webhook) arrives with state-change notifications.
 */
export type NotificationKind = "down" | "recovered" | "degraded";
