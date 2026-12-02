const dateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

const time = new Intl.DateTimeFormat("en-US", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const formatDateTime = (iso: string) =>
  `${dateTime.format(new Date(iso))} UTC`;

export const formatTime = (iso: string) => time.format(new Date(iso));

export const formatCount = (value: number) => value.toLocaleString("en-US");

export const formatTokens = (value: number) => compact.format(value);

export const formatSci = (value: number) => {
  if (!Number.isFinite(value)) return "—";
  if (value === 0) return "0";

  const [mantissa = "0", exponent = "0"] = value.toExponential(3).split("e");

  return `${Number(mantissa)}e${Number(exponent)}`;
};

export const formatCost = (usd: number) =>
  usd > 0 && usd < 0.01
    ? "<$0.01"
    : usd.toLocaleString("en-US", { style: "currency", currency: "USD" });

export const formatBytes = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }

  return `${unit === 0 ? value : value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
};

export const formatDuration = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return rest ? `${hours} h ${rest} min` : `${hours} h`;
};

export const shortId = (id: string) =>
  id.replace(/^([a-z]+_)?(.{8}).*$/, "$1$2");

export const formatScore = (value: number) => value.toFixed(3);

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const pad2 = (value: number) => String(value).padStart(2, "0");

/**
 * Formats common 5-field cron expressions into calm human-readable schedules
 * (e.g. `0 *\/6 * * *` -> `"Every 6 hours"`, `*\/30 * * * *` -> `"Every 30 min"`,
 * `0 0 * * *` -> `"Daily at 00:00"`), falling back to the raw expression if complex.
 */
export const formatCronSchedule = (
  expr: string,
): { label: string; raw: string } => {
  const raw = expr.trim();
  const parts = raw.split(/\s+/);
  if (parts.length !== 5) return { label: raw, raw };

  const [min, hour, dom, mon, dow] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];

  if (dom === "*" && mon === "*") {
    if (dow === "*") {
      if (min === "*" && hour === "*") return { label: "Every minute", raw };

      const stepMin = /^\*\/(\d+)$/.exec(min);
      if (stepMin && hour === "*") {
        const n = Number(stepMin[1]);
        if (n === 1) return { label: "Every minute", raw };
        if (n > 1 && n < 60) return { label: `Every ${n} min`, raw };
      }

      if (min === "0" && hour === "*") return { label: "Every hour", raw };

      const stepHour = /^\*\/(\d+)$/.exec(hour);
      if (min === "0" && stepHour) {
        const n = Number(stepHour[1]);
        if (n === 1) return { label: "Every hour", raw };
        if (n > 1 && n <= 24) return { label: `Every ${n} hours`, raw };
      }

      if (/^\d+$/.test(min) && hour === "*") {
        const m = Number(min);
        if (m >= 0 && m < 60) {
          return { label: `Hourly at :${pad2(m)}`, raw };
        }
      }

      if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
        const m = Number(min);
        const h = Number(hour);
        if (m >= 0 && m < 60 && h >= 0 && h < 24) {
          return { label: `Daily at ${pad2(h)}:${pad2(m)}`, raw };
        }
      }
    }

    if (/^\d+$/.test(min) && /^\d+$/.test(hour)) {
      const m = Number(min);
      const h = Number(hour);
      if (m >= 0 && m < 60 && h >= 0 && h < 24) {
        const timeText = `${pad2(h)}:${pad2(m)}`;
        if (dow === "1-5") {
          return { label: `Weekdays at ${timeText}`, raw };
        }
        if (/^[0-7]$/.test(dow)) {
          const dayName = WEEKDAYS[Number(dow) % 7];
          return { label: `Weekly on ${dayName} at ${timeText}`, raw };
        }
      }
    }
  }

  return { label: raw, raw };
};
