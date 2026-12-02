import { api, ApiError } from "@/api/client";
import type { components } from "@/api/schema";
import type {
  CreateIntegrationRequest,
  Integration,
  IntegrationCredentials,
  IntegrationUsage,
} from "@/lib/grad/types";

// On Gradiated Cloud the main API owns a workspace's integrations (they are
// workspace settings, like GitHub installations); grad reads them from there
// and runs their connection tests. The routes speak grad's Integration
// contract, snake_case on the wire.

type WireIntegration = components["schemas"]["WorkspaceIntegration"];

/**
 * grad answers tests with its own status words until 0.2.0-alpha.16
 * (`ok`, `untested`); this maps them to the one vocabulary.
 */
export const integrationStatus = (
  status: string,
): Integration["status"] =>
  status === "ok" || status === "active"
    ? "active"
    : status === "failing"
      ? "failing"
      : "pending";
type WireCredentials = components["schemas"]["WorkspaceIntegrationCredentials"];

export const fromWire = (wire: WireIntegration): Integration => ({
  id: wire.id,
  workspaceId: wire.workspace_id,
  name: wire.name,
  provider: wire.provider,
  host: wire.host,
  status: wire.status,
  lastError: wire.last_error,
  lastCheckedAt: wire.last_checked_at,
  usedBy: wire.used_by,
  createdAt: wire.created_at,
  updatedAt: wire.updated_at,
});

const credentialsWire = (
  credentials: IntegrationCredentials,
): WireCredentials => ({
  ...(credentials.publicKey !== undefined
    ? { public_key: credentials.publicKey }
    : {}),
  ...(credentials.secretKey !== undefined
    ? { secret_key: credentials.secretKey }
    : {}),
  ...(credentials.apiKey !== undefined ? { api_key: credentials.apiKey } : {}),
  ...(credentials.personalApiKey !== undefined
    ? { personal_api_key: credentials.personalApiKey }
    : {}),
  ...(credentials.token !== undefined ? { token: credentials.token } : {}),
});

/** The main API refuses to delete an integration something uses (409 `integration_in_use`). */
export class IntegrationInUseError extends ApiError {
  readonly usedBy: IntegrationUsage;

  constructor(body: unknown, usedBy: IntegrationUsage) {
    super(409, body);
    this.name = "IntegrationInUseError";
    this.usedBy = usedBy;
  }
}

const problem = (response: Response, error: unknown): ApiError => {
  const usedBy =
    response.status === 409 && typeof error === "object" && error !== null
      ? (Reflect.get(error, "used_by") as IntegrationUsage | undefined)
      : undefined;

  return usedBy
    ? new IntegrationInUseError(error, usedBy)
    : new ApiError(response.status, error);
};

const path = (workspaceId: string) => ({
  params: { path: { workspace_id: workspaceId } },
});

const named = (workspaceId: string, name: string) => ({
  params: { path: { workspace_id: workspaceId, name } },
});

/** Every integration in the workspace, all cursor pages. */
export const listIntegrations = async (
  workspaceId: string,
  signal?: AbortSignal,
): Promise<Integration[]> => {
  const all: Integration[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const { data, error, response } = await api.GET(
      "/api/v1/workspaces/{workspace_id}/integrations",
      {
        params: {
          path: { workspace_id: workspaceId },
          query: { limit: 200, ...(cursor ? { cursor } : {}) },
        },
        ...(signal ? { signal } : {}),
      },
    );
    if (!data) throw problem(response, error);
    all.push(...data.data.map(fromWire));
    const next = data.next_cursor ?? undefined;
    if (!next || seen.has(next)) return all;
    seen.add(next);
    cursor = next;
  }
};

/** One integration, or null when the workspace has none by that name. */
export const getIntegration = async (
  workspaceId: string,
  name: string,
): Promise<Integration | null> => {
  const { data, error, response } = await api.GET(
    "/api/v1/workspaces/{workspace_id}/integrations/{name}",
    named(workspaceId, name),
  );
  if (response.status === 404) return null;
  if (!data) throw problem(response, error);

  return fromWire(data);
};

export const createIntegration = async (
  workspaceId: string,
  body: CreateIntegrationRequest,
): Promise<Integration> => {
  const { data, error, response } = await api.POST(
    "/api/v1/workspaces/{workspace_id}/integrations",
    {
      ...path(workspaceId),
      body: {
        provider: body.provider,
        ...(body.name ? { name: body.name } : {}),
        ...(body.host ? { host: body.host } : {}),
        ...(body.credentials
          ? { credentials: credentialsWire(body.credentials) }
          : {}),
      },
    },
  );
  if (!data) throw problem(response, error);

  return fromWire(data);
};

/**
 * Changes the host or rotates credentials. New credentials always name the
 * host they are for, so they can't land on a host someone else moved the
 * integration to meanwhile (that is 409 `integration_changed`).
 */
export const updateIntegration = async (
  workspaceId: string,
  name: string,
  body: { host: string; credentials?: IntegrationCredentials },
): Promise<Integration> => {
  const { data, error, response } = await api.PATCH(
    "/api/v1/workspaces/{workspace_id}/integrations/{name}",
    {
      ...named(workspaceId, name),
      body: {
        host: body.host,
        ...(body.credentials
          ? { credentials: credentialsWire(body.credentials) }
          : {}),
      },
    },
  );
  if (!data) throw problem(response, error);

  return fromWire(data);
};

export const deleteIntegration = async (
  workspaceId: string,
  name: string,
): Promise<void> => {
  const { error, response } = await api.DELETE(
    "/api/v1/workspaces/{workspace_id}/integrations/{name}",
    named(workspaceId, name),
  );
  if (!response.ok) throw problem(response, error);
};
