import type { WhoamiResponse } from "@/lib/grad/types";

export interface HealthReadyStatus {
  ok: boolean;
  detail: string;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Parses `GET /v1/whoami` JSON (camelCase or snake_case) into a typed WhoamiResponse. */
export const parseWhoamiResponse = (raw: unknown): WhoamiResponse | null => {
  const obj = asRecord(raw);
  if (!obj) return null;

  const workspaceId =
    typeof obj.workspaceId === "string"
      ? obj.workspaceId
      : typeof obj.workspace_id === "string"
        ? obj.workspace_id
        : null;
  if (!workspaceId) return null;

  const workspaceName =
    typeof obj.workspaceName === "string"
      ? obj.workspaceName
      : typeof obj.workspace_name === "string"
        ? obj.workspace_name
        : null;

  const authKind =
    typeof obj.authKind === "string"
      ? obj.authKind
      : typeof obj.auth_kind === "string"
        ? obj.auth_kind
        : "unknown";

  const deploymentMode =
    typeof obj.deploymentMode === "string"
      ? obj.deploymentMode
      : typeof obj.deployment_mode === "string"
        ? obj.deployment_mode
        : "unknown";

  const rawCaps = asRecord(obj.capabilities) ?? {};
  const capabilities: WhoamiResponse["capabilities"] = {
    inferenceEvals: Boolean(
      rawCaps.inferenceEvals ?? rawCaps.inference_evals ?? false,
    ),
  };
  for (const [key, value] of Object.entries(rawCaps)) {
    if (typeof value === "boolean") {
      const camelKey = key.replace(/_([a-z])/g, (_, c: string) =>
        c.toUpperCase(),
      );
      capabilities[camelKey] = value;
    }
  }

  return {
    workspaceId,
    workspaceName,
    authKind,
    deploymentMode,
    capabilities,
  };
};

/**
 * Gracefully probes `GET /v1/whoami`.
 * Returns `null` on 404 (older servers without `/v1/whoami`) so the UI omits it cleanly.
 */
export const probeWhoami = async (
  baseURL: string,
  fetchImpl: typeof globalThis.fetch,
  signal?: AbortSignal,
): Promise<WhoamiResponse | null> => {
  const response = await fetchImpl(`${baseURL.replace(/\/+$/, "")}/v1/whoami`, {
    method: "GET",
    headers: { Accept: "application/json" },
    ...(signal ? { signal } : {}),
  });

  if (response.status === 404 || response.status === 405) return null;
  if (!response.ok) {
    throw Object.assign(new Error(`HTTP ${response.status}`), {
      status: response.status,
    });
  }

  return parseWhoamiResponse(await response.json().catch(() => null));
};

/** Probes `GET /health/ready` against the configured grad server. */
export const probeHealthReady = async (
  baseURL: string,
  fetchImpl: typeof globalThis.fetch,
  signal?: AbortSignal,
): Promise<HealthReadyStatus> => {
  try {
    const response = await fetchImpl(
      `${baseURL.replace(/\/+$/, "")}/health/ready`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        ...(signal ? { signal } : {}),
      },
    );
    if (response.ok) return { ok: true, detail: "Ready" };
    const body = asRecord(await response.json().catch(() => null));
    const detail =
      typeof body?.detail === "string" && body.detail
        ? body.detail
        : `HTTP ${response.status}`;
    return { ok: false, detail };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, detail: "Unreachable" };
  }
};

export const SECRET_NAME_PATTERN = /^[a-z0-9._-]+$/;

/** Splits comma/newline-separated allowed hosts into a deduplicated trimmed list. */
export const parseAllowedHosts = (raw: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
};
