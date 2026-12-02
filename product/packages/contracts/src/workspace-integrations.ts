import { z } from "@hono/zod-openapi";

import { TimestampSchema, UuidSchema } from "./common.js";

// A workspace's connections to tools that training uses (trace sources, the
// Hugging Face Hub, training loggers). The wire shape is grad's public
// `Integration` (Gradiated/grad spec/openapi.yaml), so the console uses one
// type for both. The GitHub and Slack rows in `integrations.ts` are a
// different, organization-level record.

export const WORKSPACE_INTEGRATION_PROVIDERS = [
  "langfuse",
  "langsmith",
  "braintrust",
  "posthog",
  "phoenix",
  "huggingface",
  "wandb",
  "mlflow",
] as const;
export type WorkspaceIntegrationProvider =
  (typeof WORKSPACE_INTEGRATION_PROVIDERS)[number];

export const WorkspaceIntegrationProviderSchema = z
  .enum(WORKSPACE_INTEGRATION_PROVIDERS)
  .openapi("WorkspaceIntegrationProvider");

export const WORKSPACE_INTEGRATION_STATUSES = [
  "ok",
  "failing",
  "untested",
] as const;
export const WorkspaceIntegrationStatusSchema = z
  .enum(WORKSPACE_INTEGRATION_STATUSES)
  .openapi("WorkspaceIntegrationStatus", {
    description:
      "`ok`: the last connection test passed. `failing`: it failed (`last_error` says why). `untested`: not tested since it was created or changed.",
  });
export type WorkspaceIntegrationStatus = z.infer<
  typeof WorkspaceIntegrationStatusSchema
>;

export const CREDENTIAL_FIELDS = [
  "public_key",
  "secret_key",
  "api_key",
  "personal_api_key",
  "token",
] as const;
export type CredentialField = (typeof CREDENTIAL_FIELDS)[number];
export type IntegrationCredentials = {
  [K in CredentialField]?: string | undefined;
};

export const MAX_CREDENTIAL_BYTES = 8 * 1024;
// At most this many ids of each kind in `used_by`; `count` is the total.
export const MAX_USED_BY_IDS = 100;
export const MAX_INTEGRATION_PAGE = 200;

export const IntegrationNameSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)
  .openapi({
    description:
      "Unique per workspace: lowercase letters, digits, `.`, `_` and `-`, at most 64 characters.",
    example: "langfuse-prod",
  });

// grad's own ids are `int_` and 24 hex characters; the migration keeps them.
export const IntegrationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

const utf8 = new TextEncoder();

const credential = (description: string) =>
  z
    .string()
    .min(1)
    .refine((value) => utf8.encode(value).length <= MAX_CREDENTIAL_BYTES, {
      message: `Credential values are limited to ${MAX_CREDENTIAL_BYTES} bytes.`,
    })
    .optional()
    .openapi({ description });

export const IntegrationCredentialsSchema = z
  .strictObject({
    public_key: credential("Langfuse public key (`pk-lf-...`)."),
    secret_key: credential("Langfuse secret key (`sk-lf-...`)."),
    api_key: credential(
      "LangSmith, Braintrust or W&B API key; Phoenix API key (optional).",
    ),
    personal_api_key: credential("PostHog personal API key (`phx_...`)."),
    token: credential(
      "Hugging Face access token; MLflow tracking-server bearer token (optional).",
    ),
  })
  .openapi("WorkspaceIntegrationCredentials", {
    description:
      "Write-only: stored encrypted and never returned. langfuse `public_key` + `secret_key`; langsmith, braintrust and wandb `api_key`; posthog `personal_api_key`; phoenix `api_key` (optional); huggingface `token`; mlflow `token` (optional).",
  });

export const IntegrationUsageSchema = z
  .object({
    count: z
      .number()
      .int()
      .min(0)
      .openapi({
        description: `Everything that uses the integration: sources, plus imports and runs that have not finished. At most ${MAX_USED_BY_IDS} of each kind are listed.`,
      }),
    sources: z
      .array(z.object({ id: z.string().min(1), dataset: z.string().min(1) }))
      .max(MAX_USED_BY_IDS)
      .openapi({ description: "Sources syncing through it." }),
    imports: z
      .array(z.object({ id: z.string().min(1) }))
      .max(MAX_USED_BY_IDS)
      .openapi({ description: "Queued or running Hugging Face imports." }),
    runs: z
      .array(z.object({ id: z.string().min(1), name: z.string().min(1) }))
      .max(MAX_USED_BY_IDS)
      .openapi({ description: "Queued or running runs logging through it." }),
  })
  .openapi("WorkspaceIntegrationUsage");
export type IntegrationUsage = z.infer<typeof IntegrationUsageSchema>;

const HOST_DESCRIPTION =
  "The provider's base URL (https). Defaults to its public host. Required for phoenix (your Phoenix Cloud space URL or self-hosted Phoenix) and mlflow (the tracking URI). Credentials are only ever sent to this host.";

export const WorkspaceIntegrationSchema = z
  .object({
    id: IntegrationIdSchema,
    workspace_id: UuidSchema,
    name: IntegrationNameSchema,
    provider: WorkspaceIntegrationProviderSchema,
    host: z.string().min(1).openapi({
      description: "Where its credentials go: the provider's base URL.",
    }),
    status: WorkspaceIntegrationStatusSchema,
    last_error: z.string().nullable(),
    last_checked_at: TimestampSchema.nullable(),
    used_by: IntegrationUsageSchema,
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
  })
  .openapi("WorkspaceIntegration", {
    description:
      "A workspace's connection to a provider (Langfuse, Hugging Face, W&B, ...), used by training sources, imports and loggers. Its credentials are write-only.",
  });
export type WorkspaceIntegration = z.infer<typeof WorkspaceIntegrationSchema>;

export const WorkspaceIntegrationListSchema = z
  .object({
    data: z.array(WorkspaceIntegrationSchema),
    next_cursor: z.string().nullable(),
  })
  .openapi("WorkspaceIntegrationList");

export const CreateWorkspaceIntegrationSchema = z
  .strictObject({
    provider: WorkspaceIntegrationProviderSchema,
    name: IntegrationNameSchema.optional().openapi({
      description:
        "Default: the provider (`langfuse`), then `langfuse-2`, `langfuse-3`, ...",
    }),
    host: z
      .string()
      .max(2048)
      .optional()
      .openapi({ description: HOST_DESCRIPTION }),
    credentials: IntegrationCredentialsSchema.optional(),
  })
  .openapi("CreateWorkspaceIntegration");
export type CreateWorkspaceIntegration = z.infer<
  typeof CreateWorkspaceIntegrationSchema
>;

export const UpdateWorkspaceIntegrationSchema = z
  .strictObject({
    host: z
      .string()
      .max(2048)
      .nullable()
      .optional()
      .openapi({
        description: `${HOST_DESCRIPTION} Null resets it to the provider's public host. Required with \`credentials\`: the host they are for (send the current host to rotate). Changing the host of an integration that holds credentials needs every credential again, in this request.`,
      }),
    credentials: IntegrationCredentialsSchema.optional(),
  })
  .openapi("UpdateWorkspaceIntegration", {
    description:
      "Changes the host or rotates credentials; the status returns to `untested`. Credential fields left out keep their value. Rotating resumes every paused source that uses the integration.",
  });
export type UpdateWorkspaceIntegration = z.infer<
  typeof UpdateWorkspaceIntegrationSchema
>;

const pageLimit = (fallback: number) =>
  z.coerce
    .number()
    .int()
    .min(1)
    .default(fallback)
    .transform((value) => Math.min(value, MAX_INTEGRATION_PAGE))
    .openapi({ type: "integer", minimum: 1, maximum: MAX_INTEGRATION_PAGE });

export const WorkspaceIntegrationListQuerySchema = z.object({
  provider: WorkspaceIntegrationProviderSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: pageLimit(50),
});

export const WorkspaceIntegrationPathSchema = z.object({
  workspace_id: UuidSchema,
  name: IntegrationNameSchema,
});

// grad's calls on the main API (Cloud contract: grad server/api/src/cloud/integrations.ts).

export const InternalIntegrationSchema = z.object({
  id: IntegrationIdSchema,
  name: IntegrationNameSchema,
  provider: WorkspaceIntegrationProviderSchema,
  host: z.string().min(1),
  allowed_hosts: z.array(z.string()),
  status: WorkspaceIntegrationStatusSchema,
  last_error: z.string().nullable(),
  last_checked_at: TimestampSchema.nullable(),
  created_at: TimestampSchema,
  updated_at: TimestampSchema,
  // Changes whenever the host or credentials do; send it back on PATCH.
  version: z.string().min(1).max(64),
});

export const InternalIntegrationListSchema = z.object({
  data: z.array(InternalIntegrationSchema),
  next_cursor: z.string().nullable(),
});

export const InternalIntegrationListQuerySchema = z.object({
  provider: WorkspaceIntegrationProviderSchema.optional(),
  name: IntegrationNameSchema.optional(),
  cursor: z.string().max(200).optional(),
  limit: pageLimit(50),
});

export const InternalWorkspacePathSchema = z.object({ ws: UuidSchema });
export const InternalIntegrationPathSchema = z.object({
  ws: UuidSchema,
  id: IntegrationIdSchema,
});

const HostSchema = z.string().min(1).max(2048);
const AllowedHostsSchema = z.array(z.string().min(1).max(300)).max(10);

export const InternalCreateIntegrationSchema = z.strictObject({
  id: IntegrationIdSchema.optional(),
  name: IntegrationNameSchema,
  provider: WorkspaceIntegrationProviderSchema,
  host: HostSchema,
  allowed_hosts: AllowedHostsSchema,
  credentials: IntegrationCredentialsSchema,
});
export type InternalCreateIntegration = z.infer<
  typeof InternalCreateIntegrationSchema
>;

export const InternalUpdateIntegrationSchema = z.strictObject({
  // The `version` of the record this change is based on: a stale write (the
  // host or credentials changed since) is refused with 409 integration_changed.
  version: z.string().min(1).max(64),
  host: HostSchema.optional(),
  // Accepted for grad's adapter; the API derives allowed hosts from `host`.
  allowed_hosts: AllowedHostsSchema.optional(),
  // The full set; it replaces the stored one.
  credentials: IntegrationCredentialsSchema.optional(),
  status: WorkspaceIntegrationStatusSchema.optional(),
  last_error: z.string().max(4000).nullable().optional(),
  last_checked_at: TimestampSchema.nullable().optional(),
});
export type InternalUpdateIntegration = z.infer<
  typeof InternalUpdateIntegrationSchema
>;

export const InternalResolveIntegrationSchema = z.strictObject({
  // What the credentials are for ("langfuse source", "connection test", ...).
  use: z.string().min(1).max(200),
});

export const InternalResolvedIntegrationSchema =
  InternalIntegrationSchema.extend({
    credentials: IntegrationCredentialsSchema,
  });

// grad's answer to GET /internal/v1/workspaces/{ws}/integrations/{id}/usage.
export const GradIntegrationUsageResponseSchema = z.object({
  used_by: IntegrationUsageSchema,
});
