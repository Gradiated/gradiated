import { z } from "@hono/zod-openapi";

import { EvaluationJudgeSchema } from "./training.js";
import {
  ApiKeySecretSchema,
  NameInputSchema,
  NameSchema,
  pageFields,
  TimestampSchema,
  UuidSchema,
} from "./common.js";

export const WorkspaceSchema = z
  .object({
    id: UuidSchema,
    organization_id: UuidSchema,
    name: NameSchema,
    is_default: z.boolean(),
    trace_capture_enabled: z
      .boolean()
      .describe("Whether task-labelled requests are captured."),
    trace_retention_days: z.union([
      z.literal(30),
      z.literal(90),
      z.literal(180),
    ]),
    default_judge_model: EvaluationJudgeSchema,
    archived_at: TimestampSchema.nullable(),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
  })
  .openapi("Workspace");

export const CreateWorkspaceSchema = z
  .strictObject({
    name: NameInputSchema,
  })
  .openapi("CreateWorkspace");

export const UpdateWorkspaceSchema = WorkspaceSchema.pick({
  trace_capture_enabled: true,
  trace_retention_days: true,
  default_judge_model: true,
})
  .extend({ name: NameInputSchema })
  .partial()
  .strict()
  .refine(
    (input) => Object.keys(input).length > 0,
    "Provide at least one workspace field.",
  )
  .openapi("UpdateWorkspace");
export type UpdateWorkspace = z.infer<typeof UpdateWorkspaceSchema>;

export const WorkspaceListSchema = z
  .object(pageFields(WorkspaceSchema))
  .openapi("WorkspaceList");

export const ApiKeySchema = z
  .object({
    id: UuidSchema,
    organization_id: UuidSchema,
    workspace_id: UuidSchema,
    name: NameSchema,
    expires_at: TimestampSchema.nullable(),
    revoked_at: TimestampSchema.nullable(),
    created_by: UuidSchema.nullable(),
    created_at: TimestampSchema,
    updated_at: TimestampSchema,
  })
  .openapi("ApiKey");

export const CredentialIdentitySchema = z
  .object({
    type: z
      .enum(["api_key", "oauth_token"])
      .describe("A workspace API key or an OAuth access token."),
    id: UuidSchema.nullable().describe(
      "The API key's ID; null for an access token.",
    ),
    // Defaults keep a response from an API image before these fields readable
    // while the API and MCP roll out separately.
    client_id: z
      .string()
      .nullable()
      .default(null)
      .describe(
        "The OAuth client an access token was issued to; null for an API key.",
      ),
    expires_at: TimestampSchema.nullable()
      .default(null)
      .describe("When an access token expires; null for an API key."),
    organization_id: UuidSchema,
    workspace_id: UuidSchema.describe(
      "The only workspace the credential can act in.",
    ),
    workspace_name: z.string(),
    organization_name: z.string(),
    organization_slug: z
      .string()
      .describe(
        "Prefixes the organization's private model names: <slug>/<task> for a task's production version and <slug>/<task>/<version> for one version.",
      ),
    user: z
      .object({ id: UuidSchema, name: z.string(), email: z.string() })
      .describe("The member the credential acts as."),
  })
  .openapi("CredentialIdentity");

export type CredentialIdentity = z.infer<typeof CredentialIdentitySchema>;

export const OAuthWorkspaceSelectionSchema = z
  .strictObject({
    workspace_id: UuidSchema.describe(
      "The workspace the next OAuth consent in this session grants access to.",
    ),
  })
  .openapi("OAuthWorkspaceSelection");

export const OAuthDeviceQuerySchema = z.object({
  user_code: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .describe("The user code displayed by the device requesting access."),
});

export const OAuthDeviceInfoSchema = z
  .object({
    client_id: z.string(),
    client_name: z.string(),
    scopes: z.array(z.string()),
    resources: z.array(z.string()),
    expires_at: TimestampSchema,
  })
  .openapi("OAuthDeviceInfo");

export const OAuthDeviceDecisionSchema = z
  .strictObject({
    user_code: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .describe("The user code displayed by the device requesting access."),
    accept: z.boolean(),
    workspace_id: UuidSchema.optional().describe(
      "The workspace granted to the device when accept is true.",
    ),
  })
  .refine((input) => !input.accept || input.workspace_id !== undefined, {
    path: ["workspace_id"],
    message: "A workspace is required to approve device access.",
  })
  .openapi("OAuthDeviceDecision");

export const OAuthDeviceDecisionResponseSchema = z
  .object({
    status: z.enum(["approved", "denied"]),
  })
  .openapi("OAuthDeviceDecisionResponse");

export const ApiKeyListSchema = z
  .object(pageFields(ApiKeySchema))
  .openapi("ApiKeyList");

export const CreateApiKeySchema = z
  .strictObject({
    name: NameInputSchema,
    expires_at: TimestampSchema.nullable().optional(),
  })
  .openapi("CreateApiKey");

export const CreatedApiKeySchema = z
  .object({
    api_key: ApiKeySchema,
    secret: ApiKeySecretSchema,
  })
  .openapi("CreatedApiKey");

export const PlaygroundCredentialSchema = z
  .object({
    secret: ApiKeySecretSchema,
    expires_at: TimestampSchema,
  })
  .openapi("PlaygroundCredential");

export const TrainingTokenSchema = z
  .object({
    token: z
      .string()
      .describe(
        "A ten-minute ES256 bearer token for the training API, verifiable with /api/auth/jwks. With OAUTH_LEGACY_TOKEN_ISSUANCE=true (the rollout default), it is a bare JWT with aud training, sub user:<user ID>, ws, org, and role. With the flag false, it is grada_ followed by an at+jwt whose aud is the training resource URL (BETTER_AUTH_URL). It carries the bare user ID as sub, ws, org, client_id gradiated-console, and scope training. The training API checks membership and role per request in that mode.",
      ),
    expires_at: TimestampSchema,
  })
  .openapi("TrainingToken");

export const WorkspacePathSchema = z.object({
  workspace_id: UuidSchema,
});

export const ApiKeyPathSchema = WorkspacePathSchema.extend({
  api_key_id: UuidSchema,
});

export const WorkspaceListQuerySchema = z.object({
  include_archived: z.enum(["true", "false"]).optional(),
});

export type OAuthDeviceInfo = z.infer<typeof OAuthDeviceInfoSchema>;
export type OAuthDeviceDecision = z.infer<typeof OAuthDeviceDecisionSchema>;
export type OAuthDeviceDecisionResponse = z.infer<
  typeof OAuthDeviceDecisionResponseSchema
>;
export type ApiKey = z.infer<typeof ApiKeySchema>;
export type CreatedApiKeyResponse = z.infer<typeof CreatedApiKeySchema>;
export type PlaygroundCredential = z.infer<typeof PlaygroundCredentialSchema>;
export type TrainingToken = z.infer<typeof TrainingTokenSchema>;
export type CreateWorkspace = z.infer<typeof CreateWorkspaceSchema>;
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const LEGACY_OAUTH_ACCESS_TOKEN_PREFIX = "grado_";

export const readLegacyOAuthAccessToken = (
  headers: Headers,
): string | undefined => {
  const authorization = headers.get("authorization");
  if (authorization !== null) {
    const token = /^Bearer[ \t]+(grado_[A-Za-z0-9_-]+)$/i.exec(
      authorization,
    )?.[1];
    return token?.startsWith(LEGACY_OAUTH_ACCESS_TOKEN_PREFIX)
      ? token
      : undefined;
  }

  const apiKey = headers.get("x-api-key");
  const gatewayKey = headers.get("x-gradiated-api-key");
  if (apiKey !== null && gatewayKey !== null && apiKey !== gatewayKey)
    return undefined;

  const token = apiKey ?? gatewayKey;
  return token && /^grado_[A-Za-z0-9_-]+$/.test(token) ? token : undefined;
};
