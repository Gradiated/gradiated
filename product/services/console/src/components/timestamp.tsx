import { cn } from "@/lib/utils";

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
  className,
}: {
  value: string | null | undefined;
  fallback?: string;
  now?: Date | undefined;
  className?: string;
}) => {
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
      {formatTimestamp(value, now)}
    </time>
  );
};
