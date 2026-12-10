import { useCallback, useSyncExternalStore } from "react";
import { storageGet, storageSet } from "@/lib/safe-storage";

/* Notifications pushed into the console. There is no feed yet: this is the
   one place a source plugs in (an API query, a websocket, a release
   announcement), and the header's bell shows whatever it returns. */
export interface ConsoleNotification {
  id: string;
  title: string;
  body?: string;
  /* An in-console path or an outside URL to open. */
  href?: string;
  createdAt: string;
}

const NOTIFICATIONS: readonly ConsoleNotification[] = [];

/* Read state is kept per browser, by notification id. */
const READ_KEY = "gradiated:notifications-read";
const listeners = new Set<() => void>();

const readIds = (): string => storageGet(READ_KEY) ?? "[]";

/* Stored read ids, or none if the stored value is damaged. */
const parseIds = (raw: string): string[] => {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
};

export const useNotifications = () => {
  const raw = useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    readIds,
    () => "[]",
  );
  const read = new Set<string>(parseIds(raw));
  const notifications = NOTIFICATIONS;

  const markAllRead = useCallback(() => {
    storageSet(READ_KEY, JSON.stringify(notifications.map((n) => n.id)));
    listeners.forEach((listener) => listener());
  }, [notifications]);

  return {
    notifications,
    isUnread: (id: string) => !read.has(id),
    unread: notifications.filter((n) => !read.has(n.id)).length,
    markAllRead,
  };
};
