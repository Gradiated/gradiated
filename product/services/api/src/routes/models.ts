import {
  CyberAccessRequestResponseSchema,
  CyberAccessRequestSchema,
  ModelListSchema,
  ExternalModelListSchema,
  problemContent,
  ProblemSchema,
  SERVICE_TIER_PRICING_POLICY,
  type Model,
} from "@gradiated/contracts";
import type {
  CatalogBillingService,
  ModelRecord,
  OrganizationService,
} from "@gradiated/control";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  catalogModel,
  isLegacyModelId,
  modelSupportedUses,
} from "@gradiated/contracts/model-catalog";
import type { createExternalModelCatalog } from "../catalog/external-models.js";

import { consoleOnly } from "../http/audience.js";
import { ApiProblem, optionalUser, problems } from "../http/problems.js";
import type { ApiEnvironment } from "../types.js";

const MODEL_CATALOG_CACHE_CONTROL =
  "public, max-age=15, s-maxage=15, stale-while-revalidate=15";

const listModelsRoute = createRoute({
  ...consoleOnly,
  method: "get",
  path: "/api/v1/models",
  operationId: "listModels",
  summary: "List models",
  description: "Lists the models you can use for inference.",
  tags: ["Models"],
  request: {
    query: z.object({
      external: z
        .enum(["true", "false"])
        .optional()
        .describe(
          "Return the supported external pricing catalog instead of hosted models. This feed retains the legacy model-property shape without type. External prices are estimates and cached in API memory for five minutes.",
        ),
    }),
  },
  responses: {
    200: {
      description: "The public catalog of supported exact models and prices.",
      headers: {
        "Cache-Control": {
          description:
            "Caches hosted models for 15 seconds with stale-while-revalidate, or external models for 60 seconds.",
          schema: { type: "string" },
        },
      },
      content: {
        "application/json": {
          schema: z.union([ModelListSchema, ExternalModelListSchema]),
        },
      },
    },
    503: {
      description: "The requested model catalog is unavailable.",
      content: { "application/problem+json": { schema: ProblemSchema } },
    },
  },
});

type ListedModelRecord = ModelRecord & {
  status: Exclude<ModelRecord["status"], "retired">;
};

const isListedModel = (record: ModelRecord): record is ListedModelRecord =>
  record.status !== "retired" && !isLegacyModelId(record.id);

const requestCyberAccessRoute = createRoute({
  ...consoleOnly,
  method: "post",
  path: "/api/v1/cyber-access-requests",
  operationId: "requestCyberAccess",
  summary: "Request cyber model access",
  description:
    "Submits a manual approval request for an approval-gated cyber model and emits a PostHog event for review.",
  tags: ["Models"],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: CyberAccessRequestSchema } },
    },
  },
  responses: {
    200: {
      description: "The access request was recorded.",
      content: {
        "application/json": { schema: CyberAccessRequestResponseSchema },
      },
    },
    401: {
      description:
        "Authentication required when specifying an organization ID.",
      content: problemContent,
    },
    404: {
      description:
        "The model does not exist or does not require approval, or the organization was not found.",
      content: problemContent,
    },
    422: {
      description: "The request body is invalid.",
      content: problemContent,
    },
    503: {
      description: "The access request could not be recorded.",
      content: problemContent,
    },
  },
});

const modelResponse = (record: ListedModelRecord): Model => ({
  id: record.id,
  name: record.name,
  status: record.status,
  properties: {
    ...record.properties,
    type: record.type,
    supported_uses: [...modelSupportedUses(record.id)],
    requires_approval: record.requiresCyberAccess,
  },
  icon: catalogModel(record.id)?.icon ?? null,
  created_at: record.createdAt.toISOString(),
  updated_at: record.updatedAt.toISOString(),
});

export const registerModelRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  catalog: Pick<CatalogBillingService, "listModels">,
  externalModels: ReturnType<typeof createExternalModelCatalog>,
  organizations?: Pick<OrganizationService, "listForUser">,
): void => {
  app.openapi(listModelsRoute, async (context) => {
    if (context.req.valid("query").external === "true") {
      const models = await externalModels();
      context.header("Cache-Control", "public, max-age=60");

      return context.json(models, 200);
    }

    const records = await catalog.listModels();

    context.header("Cache-Control", MODEL_CATALOG_CACHE_CONTROL);

    return context.json(
      {
        // This response is publicly cached, so it never carries an
        // organization's own model, even if a caller listed one.
        data: records
          .filter(
            (record): record is ListedModelRecord =>
              record.organizationId === null && isListedModel(record),
          )
          .map(modelResponse),
        next_cursor: null,
        service_tiers: [...SERVICE_TIER_PRICING_POLICY],
      },
      200,
    );
  });

  app.openapi(requestCyberAccessRoute, async (context) => {
    const input = context.req.valid("json");
    const records = await catalog.listModels();
    const target = records.find(
      (record) =>
        record.organizationId === null &&
        isListedModel(record) &&
        record.id === input.model_id &&
        record.requiresCyberAccess,
    );
    if (!target)
      throw new ApiProblem(
        problems.notFound("Approval-gated model not found."),
      );

    const user = await optionalUser(context);

    const email = input.email ?? user?.email;
    if (!email)
      throw new ApiProblem(
        problems.validation([
          { path: "email", message: "Enter your work email address." },
        ]),
      );

    let organization: { id: string; name: string } | undefined;
    if (input.organization_id) {
      if (!user) throw new ApiProblem(problems.unauthenticated);
      if (!organizations)
        throw new ApiProblem(
          problems.unavailable("Organization lookup is unavailable."),
        );

      const memberships = await organizations.listForUser(
        user.id,
        input.organization_id,
      );
      organization = memberships[0];
      if (!organization)
        throw new ApiProblem(problems.notFound("Organization not found."));
    }

    const organizationName = organization?.name ?? input.organization_name;
    const distinctId = user?.id ?? email.toLowerCase();
    // Preserve the signed-in user's verified profile email on the PostHog person
    // record while still recording any alternate contact email on the event.
    const person = user ? { email: user.email, name: user.name } : { email };

    const analytics = context.get("analytics");
    const delivered = analytics
      ? await analytics.deliver(
          distinctId,
          "cyber_access_requested",
          {
            model_id: target.id,
            ...(organization ? { organization_id: organization.id } : {}),
            ...(organizationName
              ? { organization_name: organizationName }
              : {}),
            email,
            use_case: input.use_case,
          },
          person,
        )
      : false;
    if (!delivered)
      throw new ApiProblem(
        problems.unavailable(
          "Could not record your access request. Please try again.",
        ),
      );

    return context.json({ status: "ok" as const }, 200);
  });
};
