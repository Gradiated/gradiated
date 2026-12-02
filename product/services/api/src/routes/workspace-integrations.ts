import {
  CreateWorkspaceIntegrationSchema,
  UpdateWorkspaceIntegrationSchema,
  WorkspaceIntegrationListQuerySchema,
  WorkspaceIntegrationListSchema,
  WorkspaceIntegrationPathSchema,
  WorkspaceIntegrationSchema,
  WorkspacePathSchema,
  problemContent,
  type WorkspaceIntegration,
} from "@gradiated/contracts";
import type {
  PublicIntegrationRecord,
  WorkspaceIntegrationService,
} from "@gradiated/control";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";

import { consoleOnly } from "../http/audience.js";
import { requireUser } from "../http/problems.js";
import type { ApiEnvironment } from "../types.js";

const TAG = "Workspace integrations";

const common = {
  401: { description: "Authentication is required.", content: problemContent },
  404: {
    description: "The workspace or integration was not found.",
    content: problemContent,
  },
  503: {
    description:
      "`training_unavailable`: the training service could not report what uses the integration or hear about new credentials. `integrations_unavailable`: credentials can't be encrypted.",
    content: problemContent,
  },
};

const writeDenied = {
  403: {
    description:
      "Only organization admins can change integrations, and not in archived workspaces.",
    content: problemContent,
  },
};

const integrationContent = {
  "application/json": { schema: WorkspaceIntegrationSchema },
};

const listRoute = createRoute({
  ...consoleOnly,
  method: "get",
  path: "/api/v1/workspaces/{workspace_id}/integrations",
  operationId: "listWorkspaceIntegrations",
  summary: "List integrations",
  description:
    "The workspace's integrations by name, each with what uses it (from the training service).",
  tags: [TAG],
  request: {
    params: WorkspacePathSchema,
    query: WorkspaceIntegrationListQuerySchema,
  },
  responses: {
    200: {
      description: "A page of integrations.",
      content: {
        "application/json": { schema: WorkspaceIntegrationListSchema },
      },
    },
    ...common,
  },
});

const createIntegrationRoute = createRoute({
  ...consoleOnly,
  method: "post",
  path: "/api/v1/workspaces/{workspace_id}/integrations",
  operationId: "createWorkspaceIntegration",
  summary: "Create an integration",
  description:
    "Connects a provider. Credentials are encrypted and never returned; the status is `untested` until grad's connection test runs.",
  tags: [TAG],
  request: {
    params: WorkspacePathSchema,
    body: {
      required: true,
      content: {
        "application/json": { schema: CreateWorkspaceIntegrationSchema },
      },
    },
  },
  responses: {
    201: { description: "The integration.", content: integrationContent },
    ...common,
    ...writeDenied,
    409: {
      description: "`integration_exists`: the name is taken.",
      content: problemContent,
    },
    422: {
      description:
        "`integration_host_required`, `integration_host_invalid`, `integration_credentials_invalid` or a malformed body.",
      content: problemContent,
    },
  },
});

const getRoute = createRoute({
  ...consoleOnly,
  method: "get",
  path: "/api/v1/workspaces/{workspace_id}/integrations/{name}",
  operationId: "getWorkspaceIntegration",
  summary: "Get an integration",
  tags: [TAG],
  request: { params: WorkspaceIntegrationPathSchema },
  responses: {
    200: { description: "The integration.", content: integrationContent },
    ...common,
  },
});

const updateRoute = createRoute({
  ...consoleOnly,
  method: "patch",
  path: "/api/v1/workspaces/{workspace_id}/integrations/{name}",
  operationId: "updateWorkspaceIntegration",
  summary: "Update an integration",
  description:
    "Changes the host or rotates credentials, and resets the status to `untested`. After a rotation the training service resumes the sources it paused; if it can't be told, the answer is 503 with the credentials already saved, and repeating the request is safe.",
  tags: [TAG],
  request: {
    params: WorkspaceIntegrationPathSchema,
    body: {
      required: true,
      content: {
        "application/json": { schema: UpdateWorkspaceIntegrationSchema },
      },
    },
  },
  responses: {
    200: { description: "The integration.", content: integrationContent },
    ...common,
    ...writeDenied,
    422: {
      description:
        "`integration_credentials_required` (a new host needs every credential again), `integration_host_invalid`, `integration_credentials_invalid` or a malformed body.",
      content: problemContent,
    },
  },
});

const deleteRoute = createRoute({
  ...consoleOnly,
  method: "delete",
  path: "/api/v1/workspaces/{workspace_id}/integrations/{name}",
  operationId: "deleteWorkspaceIntegration",
  summary: "Delete an integration",
  description:
    "Deletes the integration and its credentials, unless something still uses it.",
  tags: [TAG],
  request: { params: WorkspaceIntegrationPathSchema },
  responses: {
    204: { description: "The integration is deleted." },
    ...common,
    ...writeDenied,
    409: {
      description:
        "`integration_in_use`: `used_by` lists the sources, imports and runs that use it.",
      content: problemContent,
    },
  },
});

export const integrationResponse = (
  record: PublicIntegrationRecord,
): WorkspaceIntegration => ({
  id: record.id,
  workspace_id: record.workspaceId,
  name: record.name,
  provider: record.provider,
  host: record.host,
  status: record.status,
  last_error: record.lastError,
  last_checked_at: record.lastCheckedAt?.toISOString() ?? null,
  used_by: record.usedBy,
  created_at: record.createdAt.toISOString(),
  updated_at: record.updatedAt.toISOString(),
});

export const registerWorkspaceIntegrationRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  integrations: Omit<WorkspaceIntegrationService, "internal">,
) => {
  app.openapi(listRoute, async (context) => {
    const user = await requireUser(context);
    const { workspace_id } = context.req.valid("param");
    const page = await integrations.list(
      user.id,
      workspace_id,
      context.req.valid("query"),
    );

    context.set("logResourceIds", { workspace_id });
    return context.json(
      {
        data: page.data.map(integrationResponse),
        next_cursor: page.nextCursor,
      },
      200,
    );
  });

  app.openapi(createIntegrationRoute, async (context) => {
    const user = await requireUser(context);
    const { workspace_id } = context.req.valid("param");
    const created = await integrations.create(
      user.id,
      workspace_id,
      context.req.valid("json"),
    );

    context.set("logResourceIds", { workspace_id });
    return context.json(integrationResponse(created), 201);
  });

  app.openapi(getRoute, async (context) => {
    const user = await requireUser(context);
    const { workspace_id, name } = context.req.valid("param");

    context.set("logResourceIds", { workspace_id });
    return context.json(
      integrationResponse(await integrations.get(user.id, workspace_id, name)),
      200,
    );
  });

  app.openapi(updateRoute, async (context) => {
    const user = await requireUser(context);
    const { workspace_id, name } = context.req.valid("param");
    const updated = await integrations.update(
      user.id,
      workspace_id,
      name,
      context.req.valid("json"),
    );

    context.set("logResourceIds", { workspace_id });
    return context.json(integrationResponse(updated), 200);
  });

  app.openapi(deleteRoute, async (context) => {
    const user = await requireUser(context);
    const { workspace_id, name } = context.req.valid("param");
    await integrations.delete(user.id, workspace_id, name);

    context.set("logResourceIds", { workspace_id });
    return context.body(null, 204);
  });
};
