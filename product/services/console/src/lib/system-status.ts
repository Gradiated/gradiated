import { useQuery } from "@tanstack/react-query";

import { storageGet, storageSet } from "@/lib/safe-storage";

/* The overall status from status.gradiated.com (a Statuspage-style page
   whose API answers browsers from any origin). */
export const STATUS_PAGE_URL = "https://status.gradiated.com/";
export const STATUS_CACHE_MS = 5 * 60_000;

const CACHE_KEY = "gradiated:system-status";

export type StatusLevel = "ok" | "minor" | "major" | "maintenance";

const VALID_LEVELS = new Set<StatusLevel>([
  "ok",
  "minor",
  "major",
  "maintenance",
]);

const LEVELS: Record<string, StatusLevel> = {
  none: "ok",
  minor: "minor",
  major: "major",
  critical: "major",
  maintenance: "maintenance",
};

export interface SystemStatus {
  level: StatusLevel;
  description: string;
}

interface CachedSystemStatus {
  status: SystemStatus;
  fetchedAt: number;
}

export const parseSystemStatus = (body: unknown): SystemStatus | undefined => {
  const status = (
    body as { status?: { indicator?: unknown; description?: unknown } }
  )?.status;
  const level =
    typeof status?.indicator === "string"
      ? LEVELS[status.indicator]
      : undefined;
  if (!level) return undefined;

  return {
    level,
    description:
      level === "ok"
        ? "All systems normal."
        : typeof status?.description === "string" && status.description
          ? status.description
          : "Some systems are affected.",
  };
};

export const readCachedSystemStatus = (
  now = Date.now(),
): CachedSystemStatus | undefined => {
  const raw = storageGet(CACHE_KEY);
  if (!raw) return undefined;

  try {
    const parsed = JSON.parse(raw) as {
      status?: { level?: unknown; description?: unknown };
      fetchedAt?: unknown;
    };
    const fetchedAt = parsed?.fetchedAt;
    const level = parsed?.status?.level;
    const description = parsed?.status?.description;
    if (
      typeof fetchedAt !== "number" ||
      !Number.isFinite(fetchedAt) ||
      fetchedAt > now ||
      now - fetchedAt >= STATUS_CACHE_MS ||
      typeof level !== "string" ||
      !VALID_LEVELS.has(level as StatusLevel) ||
      typeof description !== "string" ||
      !description
    )
      return undefined;

    return {
      status: { level: level as StatusLevel, description },
      fetchedAt,
    };
  } catch {
    return undefined;
  }
};

export const writeCachedSystemStatus = (
  status: SystemStatus,
  fetchedAt = Date.now(),
) => {
  storageSet(CACHE_KEY, JSON.stringify({ status, fetchedAt }));
};

/* Fetched when the account menu opens, and cached for 5 minutes across menu
   opens and page reloads. */
export const useSystemStatus = (enabled: boolean) => {
  const cached = readCachedSystemStatus();

  return useQuery({
    queryKey: ["system-status"],
    enabled,
    staleTime: STATUS_CACHE_MS,
    gcTime: STATUS_CACHE_MS,
    refetchOnWindowFocus: false,
    retry: false,
    ...(cached
      ? {
          initialData: cached.status,
          initialDataUpdatedAt: cached.fetchedAt,
        }
      : {}),
    queryFn: async ({ signal }) => {
      const response = await fetch(`${STATUS_PAGE_URL}api/v2/status.json`, {
        signal,
      });
      if (!response.ok) throw new Error(`Status page: ${response.status}`);
      const parsed = parseSystemStatus(await response.json()) ?? null;
      if (parsed) writeCachedSystemStatus(parsed);
      return parsed;
    },
  });
};
