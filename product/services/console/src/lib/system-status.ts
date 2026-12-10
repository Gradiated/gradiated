import { useQuery } from "@tanstack/react-query";

/* The overall status from status.gradiated.com (a Statuspage-style page
   whose API answers browsers from any origin). */
export const STATUS_PAGE_URL = "https://status.gradiated.com/";

export type StatusLevel = "ok" | "minor" | "major" | "maintenance";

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

/* Fetched when the account menu opens, and at most once a minute. */
export const useSystemStatus = (enabled: boolean) =>
  useQuery({
    queryKey: ["system-status"],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${STATUS_PAGE_URL}api/v2/status.json`, {
        signal,
      });
      if (!response.ok) throw new Error(`Status page: ${response.status}`);
      return parseSystemStatus(await response.json()) ?? null;
    },
  });
