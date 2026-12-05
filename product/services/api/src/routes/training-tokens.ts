import {
  TrainingTokenSchema,
  WorkspacePathSchema,
  problemContent,
} from "@gradiated/contracts";
import {
  OAUTH_TRAINING_SCOPE,
  type WorkspaceApiKeyService,
} from "@gradiated/control";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";

import { CONSOLE_CLIENT_ID } from "../auth/access-tokens.js";
import { consoleOnly } from "../http/audience.js";
import { requireUser } from "../http/problems.js";
import type { ApiEnvironment, AuthService } from "../types.js";

const createTrainingTokenRoute = createRoute({
  method: "post",
  path: "/api/v1/workspaces/{workspace_id}/training-tokens",
  operationId: "createTrainingToken",
  summary: "Create a training token",
  description:
    "Signs a ten-minute bearer token for the signed-in member to call the training API for this workspace. The rollout default (OAUTH_LEGACY_TOKEN_ISSUANCE=true) returns a bare JWT with aud training. With the flag false, the route returns a grada_ access token for the training resource URL. Workspace credentials cannot call it.",
  tags: ["Workspaces"],
  ...consoleOnly,
  request: { params: WorkspacePathSchema },
  responses: {
    201: {
      description: "A signed training token.",
      headers: {
        "Cache-Control": {
          description: "Prevents storage of the token.",
          schema: { type: "string" },
        },
      },
      content: { "application/json": { schema: TrainingTokenSchema } },
    },
    401: {
      description: "Authentication is required.",
      content: problemContent,
    },
    403: {
      description:
        "The workspace is archived or the organization is suspended.",
      content: problemContent,
    },
    404: {
      description: "The workspace was not found.",
      content: problemContent,
    },
    503: {
      description: "The session store is unavailable.",
      content: problemContent,
    },
  },
});

export const registerTrainingTokenRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  workspaces: Pick<WorkspaceApiKeyService, "describeTrainingMember">,
  auth: Pick<
    AuthService,
    "signAccessToken" | "signLegacyTrainingToken" | "resources"
  >,
) => {
  app.openapi(createTrainingTokenRoute, async (context) => {
    const user = await requireUser(context);
    const params = context.req.valid("param");

    const member = await workspaces.describeTrainingMember(
      user.id,
      params.workspace_id,
    );
    const { token, expiresAt } = auth.signLegacyTrainingToken
      ? await auth.signLegacyTrainingToken({ userId: user.id, ...member })
      : await auth.signAccessToken({
          userId: user.id,
          organizationId: member.organizationId,
          workspaceId: member.workspaceId,
          audience: auth.resources.training,
          scopes: [OAUTH_TRAINING_SCOPE],
          clientId: CONSOLE_CLIENT_ID,
        });

    context.set("logResourceIds", { workspace_id: member.workspaceId });
    context.header("Cache-Control", "no-store");
    return context.json({ token, expires_at: expiresAt.toISOString() }, 201);
  });
};
