import { parseEnvironment, type Environment } from "@gradiated/config";
import { z } from "@hono/zod-openapi";

import { ServiceAccountClientsSchema } from "./auth/service-accounts.js";

const PortSchema = z.coerce.number().int().min(1).max(65_535);
const OptionalSecret = z.preprocess(
  (value) => (typeof value === "string" && !value.trim() ? undefined : value),
  z.string().trim().min(1).optional(),
);

// "true" or "false"; unset or empty takes the default.
const Flag = (fallback: "true" | "false") =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .enum(["true", "false"])
      .default(fallback)
      .transform((value) => value === "true"),
  );

const LEGACY_TRAINING_INTERNAL_STATIC_CHANNELS = [
  "prices",
  "billing-check",
  "usage-events",
  "integrations",
] as const;

const DEFAULT_TRAINING_INTERNAL_STATIC_CHANNELS =
  "prices,billing-check,usage-events,integrations,actions";

const ApiOnlyEnvironmentSchema = z.object({
  SLACK_BOT_TOKEN: OptionalSecret,
  PANDADOC_API_KEY: OptionalSecret,
  GITHUB_APP_SLUG: z.preprocess(
    (value) => value || undefined,
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{0,99}$/)
      .default("gradiated"),
  ),
  POSTHOG_KEY: z
    .string()
    .optional()
    .transform((value) => value || undefined),
  POSTHOG_HOST: z.url().default("https://us.i.posthog.com"),
  TRAINING_ARTIFACTS_BUCKET: z.string().min(1).optional(),
  // grad's bucket; the API reads only the release keys grad's resolve names.
  GRAD_ARTIFACTS_BUCKET: z.string().min(1).optional(),
  // grad-server's internal listener, such as http://grad-internal.training.svc:8789.
  GRAD_SERVER_URL: z.url().optional(),
  // New model uploads answer 410 and point at `grad artifacts upload`. On by
  // default since grad is the only training path; "false" is the rollback.
  MODEL_UPLOADS_CLOSED: Flag("true"),
  // JSON map from grad's base model ID to the serving base that hosts its
  // adapters: {"qwen/qwen3-8b": {"model_id", "repository", "revision"}}. Bases
  // not listed fall back to the catalog's training profiles.
  GRAD_SERVING_BASES: z.string().min(2).optional(),
  // Head-bundle backbones by grad base model ID, one variable per format, in one shape
  // (HeadBackboneSchema): {model_id, repository, revision, serving_revision?, layer?}.
  // Publishing that format stays off until its variable is set.
  // Routers: {"qwen/qwen3.5-2b": {"model_id": "gradiated/router-1", "repository":
  // "Qwen/Qwen3.5-2B", "revision": "<commit>", "layer": 12}}.
  GRAD_ROUTER_BACKBONES: z.string().min(2).optional(),
  // Decision models: {"gradiated/linden-1": {"model_id": "gradiated/linden-1", "repository":
  // "gradiated/linden-1", "revision": "<BF16 training commit>", "serving_revision":
  // "<linden runtime's commit>"}}.
  GRAD_DECISION_BACKBONES: z.string().min(2).optional(),
  // Workspace integration credentials are sealed with data keys from this KMS
  // key (ARN or alias). Locally, INTEGRATIONS_ENCRYPTION_KEY (32 random bytes
  // in base64) seals them instead. With neither, integrations answer 503.
  INTEGRATIONS_KMS_KEY_ID: OptionalSecret,
  INTEGRATIONS_ENCRYPTION_KEY: OptionalSecret,
  CONTENTS_BUCKET: z.string().min(1).optional(),
  METRICS_PORT: PortSchema.default(9_464),
  OAUTH_LEGACY_TOKEN_ISSUANCE: Flag("true"),
  MCP_RESOURCE_URL: z.url().default("https://mcp.gradiated.com/mcp"),
  // The cluster's OIDC issuer and its JWKS: services authenticate to the token
  // endpoint with projected service-account tokens (docs/AUTH_TOKENS.md §5).
  SERVICE_ACCOUNT_ISSUER: z.url().optional(),
  SERVICE_ACCOUNT_JWKS_URL: z.url().optional(),
  // {"system:serviceaccount:<ns>:<name>": "service:<client>"}
  OAUTH_SERVICE_CLIENTS: z.string().min(2).optional(),
  PROFILING_INGEST_TOKEN: z.string().min(32).optional(),
  PROFILING_HOST: z.string().min(1).default("0.0.0.0"),
  PROFILING_PORT: PortSchema.default(3_003),
  // The private listener grad calls for prices, balance checks and usage;
  // the previous token keeps working during a rotation.
  TRAINING_INTERNAL_TOKEN: z.string().min(32).optional(),
  TRAINING_INTERNAL_TOKEN_PREVIOUS: z.string().min(32).optional(),
  // grad's channels on the training listener that still take the static token
  // beside service tokens; remove one to require its service token.
  TRAINING_INTERNAL_STATIC_CHANNELS: z
    .string()
    .regex(
      /^(prices|billing-check|usage-events|integrations|actions)(,(prices|billing-check|usage-events|integrations|actions))*$|^$/,
    )
    .default(DEFAULT_TRAINING_INTERNAL_STATIC_CHANNELS),
  TRAINING_INTERNAL_HOST: z.string().min(1).default("0.0.0.0"),
  TRAINING_INTERNAL_PORT: PortSchema.default(3_005),
  GPU_CONTROL_HOST: z.string().min(1).default("0.0.0.0"),
  GPU_CONTROL_PORT: PortSchema.default(3_004),
  // Lets the playground reach MCP servers on loopback and private networks; local development only.
  MCP_PROXY_ALLOW_PRIVATE_NETWORKS: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  // The providers whose hosts reach the private GPU control listener, such as
  // runpod,aws; a status report must come from a deployment on one of them.
  GPU_CONTROL_PROVIDERS: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,99}(,[a-z][a-z0-9_-]{0,99})*$/)
    .transform((value) => value.split(","))
    .optional(),
});

export type AuthEmailTransport =
  { kind: "test" } | { kind: "resend"; from: string; apiKey: string };

export type ApiConfiguration = Environment &
  z.infer<typeof ApiOnlyEnvironmentSchema> & { authEmail: AuthEmailTransport };

const authEmailTransport = (environment: Environment): AuthEmailTransport => {
  if (environment.AUTH_TEST_MODE) return { kind: "test" };

  const { AUTH_EMAIL_FROM: from, RESEND_API_KEY: apiKey } = environment;
  if (!from || !apiKey) {
    throw new Error("parseEnvironment must enforce the Resend settings.");
  }

  return { kind: "resend", from, apiKey };
};

export const parseApiEnvironment = (
  environment: NodeJS.ProcessEnv,
): ApiConfiguration => {
  const own = ApiOnlyEnvironmentSchema.parse(environment);
  if (
    environment.NODE_ENV === "production" &&
    own.MCP_PROXY_ALLOW_PRIVATE_NETWORKS
  )
    throw new Error(
      "MCP_PROXY_ALLOW_PRIVATE_NETWORKS cannot be enabled in production.",
    );

  const serviceAccountSettings = [
    own.SERVICE_ACCOUNT_ISSUER,
    own.SERVICE_ACCOUNT_JWKS_URL,
    own.OAUTH_SERVICE_CLIENTS,
  ].filter(Boolean).length;
  if (serviceAccountSettings !== 0 && serviceAccountSettings !== 3)
    throw new Error(
      "SERVICE_ACCOUNT_ISSUER, SERVICE_ACCOUNT_JWKS_URL and OAUTH_SERVICE_CLIENTS go together.",
    );

  const serviceClients = own.OAUTH_SERVICE_CLIENTS
    ? ServiceAccountClientsSchema.parse(JSON.parse(own.OAUTH_SERVICE_CLIENTS))
    : undefined;

  const staticChannels = new Set(
    own.TRAINING_INTERNAL_STATIC_CHANNELS.split(","),
  );
  const retiresStaticChannel =
    (serviceAccountSettings === 3 && !own.TRAINING_INTERNAL_TOKEN) ||
    LEGACY_TRAINING_INTERNAL_STATIC_CHANNELS.some(
      (channel) => !staticChannels.has(channel),
    );
  if (
    retiresStaticChannel &&
    (!Object.values(serviceClients ?? {}).includes("service:grad") ||
      own.OAUTH_LEGACY_TOKEN_ISSUANCE)
  ) {
    throw new Error(
      "Retiring a training static-token channel requires service:grad service-account authentication and OAUTH_LEGACY_TOKEN_ISSUANCE=false.",
    );
  }

  if (own.TRAINING_INTERNAL_TOKEN_PREVIOUS && !own.TRAINING_INTERNAL_TOKEN)
    throw new Error(
      "TRAINING_INTERNAL_TOKEN_PREVIOUS needs TRAINING_INTERNAL_TOKEN.",
    );

  if (environment.NODE_ENV === "production" && own.INTEGRATIONS_ENCRYPTION_KEY)
    throw new Error(
      "INTEGRATIONS_ENCRYPTION_KEY is for local development; production uses INTEGRATIONS_KMS_KEY_ID.",
    );

  const shared = parseEnvironment(environment);

  return { ...shared, ...own, authEmail: authEmailTransport(shared) };
};
