import {
  InternalCreateIntegrationSchema,
  InternalIntegrationListQuerySchema,
  InternalIntegrationListSchema,
  InternalIntegrationPathSchema,
  InternalIntegrationSchema,
  InternalResolveIntegrationSchema,
  InternalResolvedIntegrationSchema,
  InternalUpdateIntegrationSchema,
  InternalWorkspacePathSchema,
  problemContent,
} from "@gradiated/contracts";
import type {
  WorkspaceIntegrationRecord,
  WorkspaceIntegrationService,
} from "@gradiated/control";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";

import { ApiProblem, problems } from "./http/problems.js";
import { serviceLog } from "./logging.js";
import type { ApiEnvironment } from "./types.js";

// grad's calls for workspace integrations on Gradiated Cloud (grad
// server/api/src/cloud/integrations.ts). grad proxies its SDK and CLI calls
// here and resolves credentials once per use; it stores none.

const BASE = "/api/internal/v1/training/workspaces/{ws}/integrations";
const TAG = "Training integrations";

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
const missing = {
  404: { description: "No such integration.", content: problemContent },
};
const recordContent = {
  "application/json": { schema: InternalIntegrationSchema },
};

const listRoute = createRoute({
  method: "get",
  path: BASE,
  operationId: "listTrainingIntegrations",
  summary: "List a workspace's integrations",
  description: "By name; `name` filters to one.",
  tags: [TAG],
  request: {
    params: InternalWorkspacePathSchema,
    query: InternalIntegrationListQuerySchema,
  },
  responses: {
    200: {
      description: "A page of integrations, without credentials.",
      content: {
        "application/json": { schema: InternalIntegrationListSchema },
      },
    },
    ...unauthorized,
  },
});

const getRoute = createRoute({
  method: "get",
  path: `${BASE}/{id}`,
  operationId: "getTrainingIntegration",
  summary: "Get an integration",
  tags: [TAG],
  request: { params: InternalIntegrationPathSchema },
  responses: {
    200: { description: "The integration.", content: recordContent },
    ...unauthorized,
    ...missing,
  },
});

const createIntegrationRoute = createRoute({
  method: "post",
  path: BASE,
  operationId: "createTrainingIntegration",
  summary: "Create an integration",
  tags: [TAG],
  request: {
    params: InternalWorkspacePathSchema,
    body: {
      required: true,
      content: {
        "application/json": { schema: InternalCreateIntegrationSchema },
      },
    },
  },
  responses: {
    201: { description: "The integration.", content: recordContent },
    ...unauthorized,
    404: {
      description: "The workspace does not exist or is archived.",
      content: problemContent,
    },
    409: {
      description: "`integration_exists`: the name or id is taken.",
      content: problemContent,
    },
  },
});

const updateRoute = createRoute({
  method: "patch",
  path: `${BASE}/{id}`,
  operationId: "updateTrainingIntegration",
  summary: "Update an integration",
  description:
    "`version` is the record's version this change is based on; when the host or credentials changed since, the answer is 409 `integration_changed` and nothing is written. `credentials` is the full set and replaces the stored one. grad resumes its own paused sources after a rotation it makes, so this does not notify it.",
  tags: [TAG],
  request: {
    params: InternalIntegrationPathSchema,
    body: {
      required: true,
      content: {
        "application/json": { schema: InternalUpdateIntegrationSchema },
      },
    },
  },
  responses: {
    200: { description: "The integration.", content: recordContent },
    ...unauthorized,
    ...missing,
    409: {
      description:
        "`integration_changed`: the host or credentials changed since `version`.",
      content: problemContent,
    },
  },
});

const deleteRoute = createRoute({
  method: "delete",
  path: `${BASE}/{id}`,
  operationId: "deleteTrainingIntegration",
  summary: "Delete an integration",
  description: "grad checks that nothing uses it first.",
  tags: [TAG],
  request: { params: InternalIntegrationPathSchema },
  responses: {
    204: { description: "Deleted." },
    ...unauthorized,
    ...missing,
  },
});

const resolveRoute = createRoute({
  method: "post",
  path: `${BASE}/{id}/resolve`,
  operationId: "resolveTrainingIntegration",
  summary: "Resolve an integration's credentials",
  description:
    "The integration and its credentials, for one use; every call is logged. grad sends them only to the integration's `host` and never stores them.",
  tags: [TAG],
  request: {
    params: InternalIntegrationPathSchema,
    body: {
      required: true,
      content: {
        "application/json": { schema: InternalResolveIntegrationSchema },
      },
    },
  },
  responses: {
    200: {
      description: "The integration with its credentials.",
      content: {
        "application/json": { schema: InternalResolvedIntegrationSchema },
      },
    },
    ...unauthorized,
    404: {
      description: "The integration was deleted.",
      content: problemContent,
    },
  },
});

const recordResponse = (record: WorkspaceIntegrationRecord) => ({
  id: record.id,
  name: record.name,
  provider: record.provider,
  host: record.host,
  status: record.status,
  last_error: record.lastError,
  last_checked_at: record.lastCheckedAt?.toISOString() ?? null,
  created_at: record.createdAt.toISOString(),
  updated_at: record.updatedAt.toISOString(),
  version: record.version,
});

const notFound = problems.notFound("The integration does not exist.");

export const registerInternalIntegrationRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  integrations: WorkspaceIntegrationService["internal"],
) => {
  app.openapi(listRoute, async (context) => {
    const { ws } = context.req.valid("param");
    const page = await integrations.list(ws, context.req.valid("query"));

    return context.json(
      { data: page.data.map(recordResponse), next_cursor: page.nextCursor },
      200,
    );
  });

  app.openapi(getRoute, async (context) => {
    const { ws, id } = context.req.valid("param");
    const record = await integrations.get(ws, id);
    if (!record) throw new ApiProblem(notFound);

    return context.json(recordResponse(record), 200);
  });

  app.openapi(createIntegrationRoute, async (context) => {
    const { ws } = context.req.valid("param");
    const record = await integrations.create(ws, context.req.valid("json"));

    return context.json(recordResponse(record), 201);
  });

  app.openapi(updateRoute, async (context) => {
    const { ws, id } = context.req.valid("param");
    const record = await integrations.update(ws, id, context.req.valid("json"));
    if (!record) throw new ApiProblem(notFound);

    return context.json(recordResponse(record), 200);
  });

  app.openapi(deleteRoute, async (context) => {
    const { ws, id } = context.req.valid("param");
    if (!(await integrations.delete(ws, id))) throw new ApiProblem(notFound);

    return context.body(null, 204);
  });

  app.openapi(resolveRoute, async (context) => {
    const { ws, id } = context.req.valid("param");
    const { use } = context.req.valid("json");
    // Every attempt is audited, including one that fails to decrypt.
    const audit = (status: number) =>
      serviceLog("info", "integration_resolved", {
        audit: true,
        request_id: context.get("requestId"),
        workspace_id: ws,
        integration_id: id,
        use,
        status,
      });
    let resolved: Awaited<ReturnType<typeof integrations.resolve>>;
    try {
      resolved = await integrations.resolve(ws, id);
    } catch (error) {
      audit(500);
      throw error;
    }
    audit(resolved ? 200 : 404);
    if (!resolved) throw new ApiProblem(notFound);

    context.header("Cache-Control", "no-store");
    return context.json(
      {
        ...recordResponse(resolved.record),
        credentials: resolved.credentials,
      },
      200,
    );
  });
};
