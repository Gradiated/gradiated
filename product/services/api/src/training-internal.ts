import { createHash, timingSafeEqual } from "node:crypto";

import {
  BalanceCheckResultSchema,
  BalanceCheckSchema,
  PriceListQuerySchema,
  PriceListSchema,
  RecordOrganizationActionSchema,
  UsageEventBatchSchema,
  UsageEventIngestResultSchema,
  UsageEventRejectionSchema,
  problemContent,
} from "@gradiated/contracts";
import {
  UsageEventRejectedError,
  type OrganizationService,
  type PriceListRecord,
  type TrainingBillingService,
  type WorkspaceIntegrationService,
} from "@gradiated/control";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { requestId } from "hono/request-id";

import { problemResponse, problems, toApiProblem } from "./http/problems.js";
import {
  AccessTokenKeysUnavailable,
  readBearer,
  servicePrincipal,
  type VerifyAccessToken,
} from "./auth/credentials.js";
import { GRAD_SERVICE_CLIENT_ID } from "./auth/oauth.js";
import {
  isDelegatedPath,
  registerInternalDeploymentRoutes,
  type DeploymentsInternalDependencies,
} from "./deployments-internal.js";
import { registerInternalIntegrationRoutes } from "./integrations-internal.js";
import { IN_CLUSTER_TOKEN_PATH } from "./auth/in-cluster.js";
import { serviceLog } from "./logging.js";
import type { ApiEnvironment } from "./types.js";

// grad's channels on this listener, each with the service scope that admits it.
export const SERVICE_CHANNELS = {
  prices: "billing:prices",
  "billing-check": "billing:check",
  "usage-events": "billing:usage",
  integrations: "integrations:resolve",
  actions: "actions:record",
} as const;
export type ServiceChannel = keyof typeof SERVICE_CHANNELS;

const channelOf = (path: string): ServiceChannel | undefined => {
  if (path === "/api/internal/v1/billing/prices") return "prices";
  if (path === "/api/internal/v1/billing/check") return "billing-check";
  if (path === "/api/internal/v1/billing/usage-events") return "usage-events";
  if (path === "/api/internal/v1/organization-actions") return "actions";
  if (
    /^\/api\/internal\/v1\/training\/workspaces\/[^/]+\/integrations(\/|$)/.test(
      path,
    )
  )
    return "integrations";

  return undefined;
};

export interface ServiceTokenDependencies {
  verifyAccessToken: VerifyAccessToken;
  // The internal routes' audience.
  audience: string;
  // Channels that still take the static token beside service tokens.
  staticChannels: ReadonlySet<ServiceChannel>;
}

export interface TrainingInternalDependencies {
  // The current token and, during a rotation, the previous one.
  tokens: readonly string[];
  billing: TrainingBillingService;
  // Workspace integrations grad proxies and resolves on Cloud.
  integrations?: WorkspaceIntegrationService["internal"];
  // The OAuth token endpoint for in-cluster services, which authenticate with
  // their service-account token (docs/AUTH_TOKENS.md §5). It forwards to the
  // public token endpoint, marked as in-cluster.
  tokenEndpoint?: ((request: Request) => Promise<Response>) | undefined;
  // grad's service tokens beside the static token (docs/AUTH_TOKENS.md §7 step 4).
  serviceTokens?: ServiceTokenDependencies;
  // grad deploy and the handles: routes for delegated tokens (docs/AUTH_TOKENS.md §7 step 2).
  deployments?: DeploymentsInternalDependencies;
  organizations?: Pick<OrganizationService, "recordActionForWorkspace">;
}

const digest = (value: string) => createHash("sha256").update(value).digest();

// Comparing fixed-length digests hides both the token and its length.
export const createTokenCheck = (tokens: readonly string[]) => {
  const expected = tokens.map(digest);

  return (authorization: string | undefined): boolean => {
    const match = authorization?.match(/^Bearer (\S+)$/);
    if (!match?.[1]) return false;

    const supplied = digest(match[1]);

    return expected.reduce(
      (matched, candidate) => timingSafeEqual(supplied, candidate) || matched,
      false,
    );
  };
};

const unauthorized = {
  401: {
    description:
      "The static service token or grad's service access token is missing or wrong.",
    content: problemContent,
  },
  403: {
    description: "grad's service access token lacks this route's scope.",
    content: problemContent,
  },
  503: {
    description: "The signing keys for service access tokens are unavailable.",
    content: problemContent,
  },
};

const pricesRoute = createRoute({
  method: "get",
  path: "/api/internal/v1/billing/prices",
  operationId: "getTrainingPriceList",
  summary: "Get the training price list",
  description:
    "The price-list version in effect, or the named one. Versions are immutable; the ETag is the version, so If-None-Match returns 304 until it changes.",
  tags: ["Training billing"],
  request: { query: PriceListQuerySchema },
  responses: {
    200: {
      description: "The price list.",
      headers: { ETag: { schema: { type: "string" } } },
      content: { "application/json": { schema: PriceListSchema } },
    },
    304: { description: "The caller has this version." },
    ...unauthorized,
    404: { description: "No such version.", content: problemContent },
  },
});

const checkRoute = createRoute({
  method: "post",
  path: "/api/internal/v1/billing/check",
  operationId: "checkTrainingBalance",
  summary: "Check a workspace's balance",
  description:
    "Whether the workspace's organization can pay for the estimate: invoiced organizations always can, prepaid ones while the balance covers it. Suspended organizations and archived workspaces cannot.",
  tags: ["Training billing"],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: BalanceCheckSchema } },
    },
  },
  responses: {
    200: {
      description: "The decision.",
      content: { "application/json": { schema: BalanceCheckResultSchema } },
    },
    ...unauthorized,
    404: {
      description: "The workspace does not exist.",
      content: problemContent,
    },
  },
});

const usageEventsRoute = createRoute({
  method: "post",
  path: "/api/internal/v1/billing/usage-events",
  operationId: "ingestTrainingUsageEvents",
  summary: "Ingest training usage",
  description:
    "Bills up to 500 priced usage events in one transaction. Replays of an event ID are free and counted as duplicates. Nothing in a batch is billed when one event is rejected.",
  tags: ["Training billing"],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: UsageEventBatchSchema } },
    },
  },
  responses: {
    200: {
      description: "The batch was billed.",
      content: { "application/json": { schema: UsageEventIngestResultSchema } },
    },
    ...unauthorized,
    409: {
      description: "An event ID was already billed with different values.",
      content: { "application/json": { schema: UsageEventRejectionSchema } },
    },
    422: {
      description:
        "An event's price does not match its version, or its workspace is unknown.",
      content: { "application/json": { schema: UsageEventRejectionSchema } },
    },
  },
});

const recordActionRoute = createRoute({
  method: "post",
  path: "/api/internal/v1/organization-actions",
  operationId: "recordOrganizationAction",
  summary: "Record an organization action",
  description:
    "Records that a workspace's organization has completed a tracked action, preserving the first timestamp.",
  tags: ["Organization actions"],
  request: {
    body: {
      required: true,
      content: {
        "application/json": { schema: RecordOrganizationActionSchema },
      },
    },
  },
  responses: {
    204: { description: "The action was recorded." },
    ...unauthorized,
    422: {
      description: "The action payload is invalid.",
      content: problemContent,
    },
  },
});

const priceListResponse = (list: PriceListRecord) => ({
  price_version: list.id,
  product: list.product,
  effective_at: list.effectiveAt.toISOString(),
  placeholder: list.placeholder,
  skus: list.items.map((item) => ({
    sku: item.sku,
    unit: item.unit,
    price_nano_usd_per_mtok: Number(item.priceNanoUsdPerMillion),
  })),
});

const etagOf = (version: string) => `"${version}"`;

export const createTrainingInternalApp = ({
  tokens,
  billing,
  integrations,
  tokenEndpoint,
  deployments,
  serviceTokens,
  organizations,
}: TrainingInternalDependencies) => {
  const authorized = createTokenCheck(tokens);
  const app = new OpenAPIHono<ApiEnvironment>({
    defaultHook: (result, context) => {
      if (result.success) return;

      return problemResponse(
        context,
        problems.validation(
          result.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        ),
      );
    },
  });

  app.use("*", requestId());
  app.get("/health/live", (context) => context.text("ok\n"));
  if (tokenEndpoint)
    app.post(
      IN_CLUSTER_TOKEN_PATH,
      bodyLimit({
        maxSize: 64 * 1024,
        onError: (context) =>
          problemResponse(context, problems.payloadTooLarge),
      }),
      (context) => tokenEndpoint(context.req.raw),
    );
  app.use("/api/internal/*", async (context, next) => {
    // Delegated routes authenticate the member's exchanged token themselves.
    if (deployments && isDelegatedPath(context.req.path)) return next();

    const channel = channelOf(context.req.path);
    const staticAllowed =
      !serviceTokens || !channel || serviceTokens.staticChannels.has(channel);
    // The static token is compared first, whatever it looks like.
    if (staticAllowed && authorized(context.req.header("authorization"))) {
      if (channel)
        serviceLog("info", "training_internal_credential", {
          route: channel,
          reason: "static_token",
        });
      return next();
    }

    const bearer = readBearer(context.req.raw.headers);
    if (serviceTokens && channel && bearer?.kind === "access_token") {
      let claims;
      try {
        claims = await serviceTokens.verifyAccessToken(
          bearer.value,
          serviceTokens.audience,
        );
      } catch (error) {
        if (!(error instanceof AccessTokenKeysUnavailable)) throw error;

        return problemResponse(
          context,
          problems.unavailable("The signing keys are unavailable."),
        );
      }
      const service = claims && servicePrincipal(claims);
      if (service?.service !== GRAD_SERVICE_CLIENT_ID)
        return problemResponse(context, problems.unauthenticated);

      if (!service.scopes.includes(SERVICE_CHANNELS[channel]))
        return problemResponse(
          context,
          problems.forbidden(
            `This route needs the ${SERVICE_CHANNELS[channel]} scope.`,
          ),
        );

      serviceLog("info", "training_internal_credential", {
        route: channel,
        reason: "service_token",
      });
      return next();
    }

    if (!staticAllowed)
      return problemResponse(context, {
        ...problems.unauthenticated,
        detail: "This route takes a service access token.",
      });

    return problemResponse(context, problems.unauthenticated);
  });
  app.use(
    "/api/internal/*",
    bodyLimit({
      maxSize: 2 * 1024 * 1024,
      onError: (context) => problemResponse(context, problems.payloadTooLarge),
    }),
  );

  app.openapi(pricesRoute, async (context) => {
    const query = context.req.valid("query");
    const list = await billing.priceList({
      product: query.product,
      priceVersion: query.price_version,
    });

    const etag = etagOf(list.id);
    context.header("ETag", etag);
    context.header("Cache-Control", "no-cache");
    if (context.req.header("if-none-match") === etag)
      return context.body(null, 304);

    return context.json(priceListResponse(list), 200);
  });

  app.openapi(checkRoute, async (context) =>
    context.json(await billing.checkBalance(context.req.valid("json")), 200),
  );

  app.openapi(usageEventsRoute, async (context) => {
    try {
      const events = context.req.valid("json").events;
      const result = await billing.ingestUsageEvents(events);

      if (organizations) {
        const trainedWorkspaces = [
          ...new Set(
            events
              .filter((event) => event.sku.startsWith("train:"))
              .map((event) => event.workspace_id),
          ),
        ];

        await Promise.all(
          trainedWorkspaces.map((workspaceId) =>
            organizations
              .recordActionForWorkspace(workspaceId, "cli_train")
              .catch((error: unknown) => {
                serviceLog("warn", "organization_action_record_failed", {
                  reason: "cli_train",
                  workspace_id: workspaceId,
                  error,
                });
              }),
          ),
        );
      }

      return context.json(result, 200);
    } catch (error) {
      if (!(error instanceof UsageEventRejectedError)) throw error;

      serviceLog("error", "training_usage_rejected", { reason: error.code });
      return context.json(
        { code: error.code, event_id: error.eventId, message: error.message },
        error.code === "event_conflict" ? 409 : 422,
      );
    }
  });

  if (organizations) {
    app.openapi(recordActionRoute, async (context) => {
      const { workspace_id, action } = context.req.valid("json");
      await organizations.recordActionForWorkspace(workspace_id, action);

      return context.body(null, 204);
    });
  }

  if (integrations) registerInternalIntegrationRoutes(app, integrations);
  if (deployments) registerInternalDeploymentRoutes(app, deployments);

  app.onError((error, context) => {
    const problem = toApiProblem(error);
    if (!problem || problem.problem.status >= 500)
      serviceLog("error", "training_internal_failed", {
        error: problem?.cause ?? error,
        route: context.req.routePath,
      });

    return problemResponse(context, problem?.problem ?? problems.internal);
  });

  return app;
};
