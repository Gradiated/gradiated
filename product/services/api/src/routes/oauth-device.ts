import {
  OAuthDeviceDecisionResponseSchema,
  OAuthDeviceDecisionSchema,
  OAuthDeviceInfoSchema,
  OAuthDeviceQuerySchema,
  problemContent,
} from "@gradiated/contracts";
import {
  OAUTH_DEFAULT_CLI_CLIENT_ID,
  type OAuthDeviceService,
  type OrganizationService,
  type WorkspaceApiKeyService,
} from "@gradiated/control";
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";

import { consoleOnly } from "../http/audience.js";
import { ApiProblem, problems, requireUser } from "../http/problems.js";
import { serviceLog } from "../logging.js";
import type { ApiEnvironment } from "../types.js";

const getOAuthDeviceRoute = createRoute({
  ...consoleOnly,
  method: "get",
  path: "/api/v1/me/oauth-device",
  operationId: "getOAuthDevice",
  summary: "Look up a pending OAuth device authorization",
  description:
    "Returns the client display name, requested scopes, target resources, and expiry for a pending device authorization code.",
  tags: ["Session"],
  request: {
    query: OAuthDeviceQuerySchema,
  },
  responses: {
    200: {
      description: "The pending device authorization request.",
      headers: {
        "Cache-Control": {
          description: "Prevents caching of pending authorization metadata.",
          schema: { type: "string" },
        },
      },
      content: { "application/json": { schema: OAuthDeviceInfoSchema } },
    },
    401: {
      description: "No valid human session is present.",
      content: problemContent,
    },
    404: {
      description:
        "The device code was not found, expired, or already handled.",
      content: problemContent,
    },
    422: {
      description: "The request query failed validation.",
      content: problemContent,
    },
  },
});

const decideOAuthDeviceRoute = createRoute({
  ...consoleOnly,
  method: "post",
  path: "/api/v1/me/oauth-device",
  operationId: "decideOAuthDevice",
  summary: "Approve or deny a pending OAuth device authorization",
  description:
    "Approves a pending device authorization for the chosen workspace, or denies it.",
  tags: ["Session"],
  request: {
    body: {
      required: true,
      content: {
        "application/json": { schema: OAuthDeviceDecisionSchema },
      },
    },
  },
  responses: {
    200: {
      description: "The device authorization was approved or denied.",
      content: {
        "application/json": { schema: OAuthDeviceDecisionResponseSchema },
      },
    },
    401: {
      description: "No valid human session is present.",
      content: problemContent,
    },
    403: {
      description:
        "The workspace is archived or its organization is suspended.",
      content: problemContent,
    },
    404: {
      description:
        "The device code or workspace was not found, or the code has expired.",
      content: problemContent,
    },
    409: {
      description: "The device code has already been resolved.",
      content: problemContent,
    },
    422: {
      description: "The request body failed validation.",
      content: problemContent,
    },
  },
});

export const registerOAuthDeviceRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  oauthDevice: Pick<
    OAuthDeviceService,
    "lookupPendingDeviceCode" | "decideDeviceCode"
  >,
  workspaces: Pick<WorkspaceApiKeyService, "describeTrainingMember">,
  organizations: Pick<OrganizationService, "recordAction">,
): void => {
  app.openapi(getOAuthDeviceRoute, async (context) => {
    await requireUser(context);
    const { user_code } = context.req.valid("query");

    const device = await oauthDevice.lookupPendingDeviceCode(user_code);
    if (!device) {
      throw new ApiProblem(
        problems.notFound(
          "The device authorization code was not found or has expired.",
        ),
      );
    }

    context.header("Cache-Control", "no-store");
    return context.json(
      {
        client_id: device.clientId,
        client_name: device.clientName,
        scopes: device.scopes,
        resources: device.resources,
        expires_at: device.expiresAt.toISOString(),
      },
      200,
    );
  });

  app.openapi(decideOAuthDeviceRoute, async (context) => {
    const user = await requireUser(context);
    const { user_code, accept, workspace_id } = context.req.valid("json");

    if (accept) {
      if (!workspace_id) {
        throw new ApiProblem(
          problems.validation([
            {
              path: "workspace_id",
              message: "A workspace is required to approve device access.",
            },
          ]),
        );
      }

      const member = await workspaces.describeTrainingMember(
        user.id,
        workspace_id,
      );
      const result = await oauthDevice.decideDeviceCode({
        userCode: user_code,
        accept: true,
        userId: user.id,
        workspaceId: workspace_id,
      });

      if (
        result.status === "approved" &&
        result.clientId === OAUTH_DEFAULT_CLI_CLIENT_ID
      ) {
        try {
          await organizations.recordAction(member.organizationId, "cli_login");
        } catch (error) {
          serviceLog("warn", "organization_action_record_failed", {
            reason: "cli_login",
            organization_id: member.organizationId,
            error,
          });
        }
      }

      context.set("logResourceIds", { workspace_id });
      context.header("Cache-Control", "no-store");
      return context.json({ status: result.status }, 200);
    }

    const result = await oauthDevice.decideDeviceCode({
      userCode: user_code,
      accept: false,
      userId: user.id,
    });
    context.header("Cache-Control", "no-store");
    return context.json({ status: result.status }, 200);
  });
};
