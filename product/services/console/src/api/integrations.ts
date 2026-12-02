import { z } from "zod";

import { ApiError } from "@/api/client";
import type {
  CreateIntegrationRequest,
  Integration,
  IntegrationCredentials,
  IntegrationUsage,
  UpdateIntegrationRequest,
} from "@/lib/grad/types";

// On Gradiated Cloud the main API owns a workspace's integrations (they are
// workspace settings, like GitHub installations); grad reads them from there.
// Its routes speak grad's public Integration contract, snake_case on the wire.

const PRODUCT_API_URL = import.meta.env.VITE_API_URL ?? "";

const usageSchema = z.object({
  count: z.number(),
  sources: z.array(z.object({ id: z.string(), dataset: z.string() })),
  imports: z.array(z.object({ id: z.string() })),
  runs: z.array(z.object({ id: z.string(), name: z.string() })),
});

const integrationSchema = z.object({
  id: z.string(),
  workspace_id: z.string(),
  name: z.string(),
  provider: z.enum([
    "langfuse",
    "langsmith",
    "braintrust",
    "posthog",
    "phoenix",
    "huggingface",
    "wandb",
    "mlflow",
  ]),
  host: z.string(),
  status: z.enum(["ok", "failing", "untested"]),
  last_error: z.string().nullable(),
  last_checked_at: z.string().nullable(),
  used_by: usageSchema,
  created_at: z.string(),
  updated_at: z.string(),
});

const pageSchema = z.object({
  data: z.array(integrationSchema),
  next_cursor: z.string().nullable().optional(),
});

export const parseIntegration = (raw: unknown): Integration => {
  const wire = integrationSchema.parse(raw);

  return {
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
  };
};

const CREDENTIAL_WIRE: Record<keyof IntegrationCredentials, string> = {
  publicKey: "public_key",
  secretKey: "secret_key",
  apiKey: "api_key",
  personalApiKey: "personal_api_key",
  token: "token",
};

const credentialsWire = (credentials: IntegrationCredentials) =>
  Object.fromEntries(
    Object.entries(credentials)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        CREDENTIAL_WIRE[key as keyof IntegrationCredentials],
        value,
      ]),
  );

/** The main API refuses to delete an integration something uses (409 `integration_in_use`). */
export class IntegrationInUseError extends ApiError {
  readonly usedBy: IntegrationUsage;

  constructor(body: unknown, usedBy: IntegrationUsage) {
    super(409, body);
    this.name = "IntegrationInUseError";
    this.usedBy = usedBy;
  }
}

const integrationsUrl = (workspaceId: string, name?: string) =>
  `${PRODUCT_API_URL}/api/v1/workspaces/${encodeURIComponent(workspaceId)}/integrations${
    name === undefined ? "" : `/${encodeURIComponent(name)}`
  }`;

const request = async (
  url: string,
  init: { method: string; body?: unknown; signal?: AbortSignal | undefined },
): Promise<unknown> => {
  const response = await fetch(url, {
    method: init.method,
    credentials: "include",
    ...(init.body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  const body: unknown =
    response.status === 204
      ? undefined
      : await response.json().catch(() => undefined);
  if (response.ok) return body;

  const usedBy =
    response.status === 409 && typeof body === "object" && body !== null
      ? usageSchema.safeParse(Reflect.get(body, "used_by"))
      : null;
  if (usedBy?.success) throw new IntegrationInUseError(body, usedBy.data);
  throw new ApiError(response.status, body);
};

/** Every integration in the workspace, all cursor pages. */
export const listIntegrations = async (
  workspaceId: string,
  signal?: AbortSignal,
): Promise<Integration[]> => {
  const all: Integration[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const query = new URLSearchParams({ limit: "200" });
    if (cursor) query.set("cursor", cursor);
    const page = pageSchema.parse(
      await request(`${integrationsUrl(workspaceId)}?${query}`, {
        method: "GET",
        signal,
      }),
    );
    all.push(...page.data.map(parseIntegration));
    const next = page.next_cursor ?? undefined;
    if (!next || seen.has(next)) return all;
    seen.add(next);
    cursor = next;
  }
};

export const createIntegration = async (
  workspaceId: string,
  body: CreateIntegrationRequest,
): Promise<Integration> =>
  parseIntegration(
    await request(integrationsUrl(workspaceId), {
      method: "POST",
      body: {
        provider: body.provider,
        ...(body.name ? { name: body.name } : {}),
        ...(body.host ? { host: body.host } : {}),
        ...(body.credentials
          ? { credentials: credentialsWire(body.credentials) }
          : {}),
      },
    }),
  );

export const updateIntegration = async (
  workspaceId: string,
  name: string,
  body: UpdateIntegrationRequest,
): Promise<Integration> =>
  parseIntegration(
    await request(integrationsUrl(workspaceId, name), {
      method: "PATCH",
      body: {
        ...(body.host !== undefined ? { host: body.host } : {}),
        ...(body.credentials
          ? { credentials: credentialsWire(body.credentials) }
          : {}),
      },
    }),
  );

export const deleteIntegration = async (
  workspaceId: string,
  name: string,
): Promise<void> => {
  await request(integrationsUrl(workspaceId, name), { method: "DELETE" });
};

/**
 * Test connection runs in grad, where the provider adapters live: grad
 * resolves the credentials from the main API, probes the provider, and
 * stores the status back there. Returns the tested integration.
 */
export const testIntegration = async (
  grad: { baseURL: string; fetch: typeof globalThis.fetch },
  name: string,
): Promise<Integration> => {
  const response = await grad.fetch(
    `${grad.baseURL.replace(/\/+$/, "")}/v1/integrations/${encodeURIComponent(name)}/test`,
    { method: "POST", headers: { Accept: "application/json" } },
  );
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(response.status, body);

  return parseIntegration(body);
};
