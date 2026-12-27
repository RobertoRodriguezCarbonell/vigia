import type { schema } from "@vigia/db";
import type { Notification } from "./adapter";

type Locale = schema.InstanceLocale;

/** Used until the admin picks the language of the installation. */
export const FALLBACK_LOCALE: Locale = "en";

type Texts = {
  /** One sentence per event, also used as the subject of an email. */
  headline: Record<Exclude<schema.NotificationEvent, "test">, (monitor: string) => string>;
  address: string;
  detail: string;
  when: string;
  testHeadline: string;
  testMessage: string;
  testMonitorName: string;
  /** The tag `Intl` formats dates with. */
  dateLocale: string;
};

// What Vigía says outside the web app, where next-intl does not reach: the
// worker sends these. Both languages must have every text; the type sees to it.
const texts: Record<Locale, Texts> = {
  en: {
    headline: {
      down: (monitor) => `${monitor} is down`,
      degraded: (monitor) => `${monitor} is degraded`,
      recovered: (monitor) => `${monitor} has recovered`,
    },
    address: "Address",
    detail: "Detail",
    when: "When",
    testHeadline: "Test notification",
    testMessage: "This is a test notification from Vigía. If you can read it, the channel works.",
    testMonitorName: "Test monitor",
    dateLocale: "en-US",
  },
  es: {
    headline: {
      down: (monitor) => `${monitor} ha caído`,
      degraded: (monitor) => `${monitor} está degradado`,
      recovered: (monitor) => `${monitor} se ha recuperado`,
    },
    address: "Dirección",
    detail: "Detalle",
    when: "Cuándo",
    testHeadline: "Aviso de prueba",
    testMessage: "Este es un aviso de prueba de Vigía. Si puedes leerlo, el canal funciona.",
    testMonitorName: "Monitor de prueba",
    dateLocale: "es-ES",
  },
};

/** A notification as a person reads it: one line that says it all, and the details under it. */
export function describeNotification(
  notification: Notification,
  locale: Locale,
): { headline: string; body: string } {
  const t = texts[locale];
  if (notification.event === "test") {
    return { headline: t.testHeadline, body: notification.message };
  }
  const headline = t.headline[notification.event](notification.monitor.name);
  const when = new Intl.DateTimeFormat(t.dateLocale, {
    dateStyle: "long",
    timeStyle: "long",
    timeZone: "UTC",
  }).format(new Date(notification.occurredAt));
  const body = [
    `${headline}.`,
    "",
    `${t.address}: ${notification.monitor.url}`,
    `${t.detail}: ${notification.message}`,
    `${t.when}: ${when}`,
  ].join("\n");
  return { headline, body };
}

/** What a chat message is made of, for each platform to lay out its own way. */
export type NotificationParts = {
  /** What sets the colour or the sign of the message. */
  tone: schema.NotificationEvent;
  /** One line that says it all. */
  headline: string;
  /** What the check said, or the text of a test. */
  message: string;
  /** Where the monitor points and when it happened. None for a test. */
  details: { label: string; value: string }[];
};

/** A notification in pieces, in the language of the installation. */
export function notificationParts(notification: Notification, locale: Locale): NotificationParts {
  const t = texts[locale];
  if (notification.event === "test") {
    return { tone: "test", headline: t.testHeadline, message: notification.message, details: [] };
  }
  const when = new Intl.DateTimeFormat(t.dateLocale, {
    dateStyle: "long",
    timeStyle: "long",
    timeZone: "UTC",
  }).format(new Date(notification.occurredAt));
  return {
    tone: notification.event,
    headline: t.headline[notification.event](notification.monitor.name),
    message: notification.message,
    details: [
      { label: t.address, value: notification.monitor.url },
      { label: t.when, value: when },
    ],
  };
}

/** What a channel is sent when the user asks it to prove it works. The monitor is made up. */
export function testNotification(locale: Locale, now: Date): Notification {
  const t = texts[locale];
  return {
    event: "test",
    monitor: {
      id: "00000000-0000-0000-0000-000000000000",
      name: t.testMonitorName,
      type: "http",
      url: "https://example.com/",
    },
    status: "up",
    previousStatus: "up",
    message: t.testMessage,
    occurredAt: now.toISOString(),
  };
}
