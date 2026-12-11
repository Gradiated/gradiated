import {
  InternalMemberWorkspaceSchema,
  InternalTaskPathSchema,
  InternalTaskVersionPathSchema,
  InternalWorkspacePathSchema,
  PromoteVersionSchema,
  PublishedTaskVersionSchema,
  PublishTaskVersionSchema,
  TaskSchema,
  TaskVersionSchema,
  problemContent,
} from "@gradiated/contracts";
import type {
  OrganizationService,
  TrainingService,
  WorkspaceApiKeyService,
} from "@gradiated/control";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import {
  AccessTokenKeysUnavailable,
  delegatedPrincipal,
  readBearer,
  type VerifyAccessToken,
} from "./auth/credentials.js";
import { GRAD_SERVICE_CLIENT_ID } from "./auth/oauth.js";
import { ApiProblem, problems } from "./http/problems.js";
import { serviceLog } from "./logging.js";
import { taskResponse, versionResponse } from "./routes/training.js";
import type { ApiEnvironment } from "./types.js";

// grad deploy and the SDK handles reach these through grad-server, which
// exchanges the member's token for a delegated one (docs/AUTH_TOKENS.md §5).
export interface DeploymentsInternalDependencies {
  training: Pick<
    TrainingService,
    "artifacts" | "promote" | "getTask" | "getVersion"
  >;
  workspaces: Pick<WorkspaceApiKeyService, "describeMemberWorkspace">;
  organizations?: Pick<OrganizationService, "recordActionForWorkspace">;
  verifyAccessToken: VerifyAccessToken;
  // The internal routes' audience.
  audience: string;
}

const BASE = "/api/internal/v1/training/workspaces/{ws}";
const TAG = "Training deployments";

// The static training token does not apply to these paths.
export const isDelegatedPath = (path: string) =>
  /^\/api\/internal\/v1\/training\/workspaces\/[^/]+\/(member|tasks)(\/|$)/.test(
    path,
  );

const errors = {
  401: {
    description:
      "The bearer is missing, or is not a delegated access token for the internal routes.",
    content: problemContent,
  },
  403: {
    description:
      "The token lacks the route's scope or names another workspace, or the member cannot change this workspace.",
    content: problemContent,
  },
  404: {
    description:
      "The member is not in the workspace, or the model, version or artifact does not exist.",
    content: problemContent,
  },
  409: {
    description:
      "Publish: the version name is taken or the base model differs. Promote: serving rejected the version, or it is already being tested.",
    content: problemContent,
  },
  422: {
    description:
      "The artifact cannot be published (for example format_not_servable_yet), or the request is invalid.",
    content: problemContent,
  },
  503: {
    description: "The signing keys are unavailable.",
    content: problemContent,
  },
};
const security = [{ InferenceBearer: [] }];

const memberRoute = createRoute({
  method: "get",
  path: `${BASE}/member`,
  operationId: "getTrainingMemberWorkspace",
  summary: "Describe the delegating member's workspace",
  description:
    "The workspace and organization names grad deploy and the SDK handles show. Scope models:read.",
  tags: [TAG],
  security,
  request: { params: InternalWorkspacePathSchema },
  responses: {
    200: {
      description: "The member's workspace.",
      content: {
        "application/json": { schema: InternalMemberWorkspaceSchema },
      },
    },
    ...errors,
  },
});

const taskRoute = createRoute({
  method: "get",
  path: `${BASE}/tasks/{task}`,
  operationId: "getTrainingTask",
  summary: "Get a model for a member",
  description: "getTask as the delegating member. Scope models:read.",
  tags: [TAG],
  security,
  request: { params: InternalTaskPathSchema },
  responses: {
    200: {
      description: "The model.",
      content: { "application/json": { schema: TaskSchema } },
    },
    ...errors,
  },
});

const versionRoute = createRoute({
  method: "get",
  path: `${BASE}/tasks/{task}/versions/{version_id}`,
  operationId: "getTrainingTaskVersion",
  summary: "Get a model version for a member",
  description:
    "getTaskVersion as the delegating member, with its serving contract. Scope models:read.",
  tags: [TAG],
  security,
  request: { params: InternalTaskVersionPathSchema },
  responses: {
    200: {
      description: "The version.",
      content: { "application/json": { schema: TaskVersionSchema } },
    },
    ...errors,
  },
});

const publishRoute = createRoute({
  method: "post",
  path: `${BASE}/tasks/{task}/versions`,
  operationId: "publishTrainingTaskVersion",
  summary: "Publish an artifact as a version for a member",
  description:
    "publishTaskVersion as the delegating member, with the same membership and role checks. Scope models:deploy.",
  tags: [TAG],
  security,
  request: {
    params: InternalTaskPathSchema,
    body: {
      required: true,
      content: { "application/json": { schema: PublishTaskVersionSchema } },
    },
  },
  responses: {
    200: {
      description: "The artifact's existing version.",
      content: { "application/json": { schema: PublishedTaskVersionSchema } },
    },
    201: {
      description: "The new version.",
      content: { "application/json": { schema: PublishedTaskVersionSchema } },
    },
    ...errors,
  },
});

const promoteRoute = createRoute({
  method: "put",
  path: `${BASE}/tasks/{task}/production`,
  operationId: "promoteTrainingTaskVersion",
  summary: "Promote a version for a member",
  description:
    "promoteTaskVersion as the delegating member, with the same membership and role checks. Scope models:deploy. 409: serving rejected the version; 503: no capacity could test it.",
  tags: [TAG],
  security,
  request: {
    params: InternalTaskPathSchema,
    body: {
      required: true,
      content: { "application/json": { schema: PromoteVersionSchema } },
    },
  },
  responses: {
    200: {
      description: "The task with its new production version.",
      content: { "application/json": { schema: TaskSchema } },
    },
    ...errors,
  },
});

const unauthenticated = (detail: string) =>
  new ApiProblem({ ...problems.unauthenticated, detail });

export const registerInternalDeploymentRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  {
    training,
    workspaces,
    organizations,
    verifyAccessToken,
    audience,
  }: DeploymentsInternalDependencies,
) => {
  // The member grad-server acts for, from its delegated token for this workspace.
  const memberOf = async (
    context: Context<ApiEnvironment>,
    workspaceId: string,
    scope: "models:read" | "models:deploy",
  ) => {
    const bearer = readBearer(context.req.raw.headers);
    if (bearer?.kind !== "access_token")
      throw unauthenticated(
        "These routes take a delegated access token (grada_) from the token exchange.",
      );

    let claims;
    try {
      claims = await verifyAccessToken(bearer.value, audience);
    } catch (error) {
      if (error instanceof AccessTokenKeysUnavailable)
        throw new ApiProblem(
          problems.unavailable("The signing keys are unavailable."),
          error,
        );

      throw error;
    }
    const member = claims && delegatedPrincipal(claims, GRAD_SERVICE_CLIENT_ID);
    if (!member)
      throw unauthenticated(
        "The token is not a valid delegated access token for the internal routes.",
      );

    if (member.workspaceId !== workspaceId)
      throw new ApiProblem(
        problems.forbidden("The token is for another workspace."),
      );

    if (!member.scopes.includes(scope))
      throw new ApiProblem(
        problems.forbidden(`The token lacks the ${scope} scope.`),
      );

    return member.userId;
  };

  app.openapi(memberRoute, async (context) => {
    const { ws } = context.req.valid("param");
    const userId = await memberOf(context, ws, "models:read");
    const member = await workspaces.describeMemberWorkspace(userId, ws);

    return context.json(
      {
        user_id: userId,
        role: member.role,
        workspace_id: member.workspaceId,
        workspace_name: member.workspaceName,
        organization_id: member.organizationId,
        organization_name: member.organizationName,
        organization_slug: member.organizationSlug,
      },
      200,
    );
  });

  app.openapi(taskRoute, async (context) => {
    const { ws, task } = context.req.valid("param");
    const userId = await memberOf(context, ws, "models:read");

    return context.json(
      taskResponse(await training.getTask(userId, ws, task)),
      200,
    );
  });

  app.openapi(versionRoute, async (context) => {
    const { ws, task, version_id } = context.req.valid("param");
    const userId = await memberOf(context, ws, "models:read");
    const found = await training.getVersion(userId, ws, task, version_id);

    return context.json(versionResponse(found.task, found.version), 200);
  });

  app.openapi(publishRoute, async (context) => {
    const { ws, task } = context.req.valid("param");
    const userId = await memberOf(context, ws, "models:deploy");
    const body = context.req.valid("json");
    const published = await training.artifacts.publish(userId, ws, {
      artifact: body.artifact,
      task,
      ...(body.name ? { name: body.name } : {}),
    });

    return context.json(
      {
        ...versionResponse(published.task, published.version),
        qualification: published.qualification,
      },
      published.created ? 201 : 200,
    );
  });

  app.openapi(promoteRoute, async (context) => {
    const { ws, task } = context.req.valid("param");
    const userId = await memberOf(context, ws, "models:deploy");
    const promoted = await training.promote(
      userId,
      ws,
      task,
      context.req.valid("json").version_id,
    );

    if (organizations) {
      try {
        await organizations.recordActionForWorkspace(ws, "cli_deploy");
      } catch (error) {
        serviceLog("warn", "organization_action_record_failed", {
          reason: "cli_deploy",
          workspace_id: ws,
          error,
        });
      }
    }

    return context.json(taskResponse(promoted), 200);
  });
};
