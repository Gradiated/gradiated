import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

// One shared minute clock for relative timestamps ("12m ago"), so they age
// while the page stays open. It runs only while something listens.
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;
let clockNow = Date.now();

const subscribeClock = (listener: () => void) => {
  clockListeners.add(listener);
  if (!clockTimer) {
    clockNow = Date.now();
    clockTimer = setInterval(() => {
      clockNow = Date.now();
      for (const notify of clockListeners) notify();
    }, 60_000);
  }

  return () => {
    clockListeners.delete(listener);
    if (clockListeners.size === 0 && clockTimer) {
      clearInterval(clockTimer);
      clockTimer = undefined;
    }
  };
};

const noSubscribe = () => () => {};

const RELATIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Re-renders every minute while `iso` is recent enough to show relative. */
const useRelativeNow = (iso: string | null | undefined, fixed?: Date) => {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  const live =
    !fixed && Number.isFinite(ms) && Date.now() - ms < RELATIVE_WINDOW_MS;
  const tick = useSyncExternalStore(
    live ? subscribeClock : noSubscribe,
    () => clockNow,
    () => clockNow,
  );

  return fixed ?? (live ? new Date(Math.max(tick, Date.now())) : undefined);
};

const shortSameYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

const shortOtherYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

const fullUtc = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

/**
 * Formats an ISO timestamp for calm inline display:
 * - Relative (`Just now`, `12m ago`, `3h ago`) when within the last 24 hours
 * - Concise (`Nov 26, 06:00` or `Nov 26, 2025, 06:00`) without noisy `UTC` suffix otherwise
 */
export const formatTimestamp = (
  iso: string,
  now: Date = new Date(),
): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const diffMs = now.getTime() - date.getTime();
  if (diffMs >= 0 && diffMs < 24 * 60 * 60 * 1000) {
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    return `${hours}h ago`;
  }

  return date.getUTCFullYear() === now.getUTCFullYear()
    ? shortSameYear.format(date)
    : shortOtherYear.format(date);
};

export const formatRelative = (iso: string, now: Date = new Date()): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const mins = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.max(1, Math.floor(days / 30.44));
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(days / 365.25)}y ago`;
};

/** Full UTC tooltip string showing exact ISO-8601 and readable UTC timestamp on hover. */
export const formatTimestampTooltip = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString()} (${fullUtc.format(date)} UTC)`;
};

export const Timestamp = ({
  value,
  fallback = "—",
  now,
  relative = "recent",
  className,
}: {
  value: string | null | undefined;
  fallback?: string;
  now?: Date | undefined;
  /** `recent`: relative within a day, then a date. `always`: relative at any age. */
  relative?: "recent" | "always";
  className?: string;
}) => {
  const current = useRelativeNow(value, now);

  if (!value) {
    return (
      <span className={cn("text-muted-foreground", className)}>{fallback}</span>
    );
  }

  return (
    <time
      dateTime={value}
      title={formatTimestampTooltip(value)}
      className={cn("tabular-nums whitespace-nowrap", className)}
    >
      {relative === "always"
        ? formatRelative(value, current ?? new Date())
        : formatTimestamp(value, current)}
    </time>
  );
};
