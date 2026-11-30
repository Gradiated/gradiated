import {
  ControlServiceError,
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_DEVICE_CODE_GRANT_TYPE,
  OAUTH_DEVICE_REFRESH_TOKEN_PREFIX,
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
  type OAuthDeviceService,
  type WorkspaceApiKeyService,
} from "@gradiated/control";
import type { OpenAPIHono } from "@hono/zod-openapi";

import { TRAINING_TOKEN_LIFETIME_SECONDS } from "../auth/training-tokens.js";
import type { ApiEnvironment, AuthService } from "../types.js";

export interface OAuthTokenExchangeDependencies {
  auth: Pick<AuthService, "handler" | "signTrainingToken">;
  consoleUrl: string;
  mcpResource: string;
  trainingResource: string;
  oauthDevice: OAuthDeviceService;
  workspaces: Pick<WorkspaceApiKeyService, "describeTrainingMember">;
}

const NO_STORE_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

const oauthJson = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: NO_STORE_HEADERS });

const oauthError = (error: string, description?: string, status = 400) =>
  oauthJson(
    {
      error,
      ...(description ? { error_description: description } : {}),
    },
    status,
  );

const parseOAuthBody = (
  contentType: string | null,
  rawBody: string,
): Record<string, string | undefined> | null => {
  const normalized = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized === "application/json") {
    try {
      const parsed: unknown = JSON.parse(rawBody || "{}");
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
      )
        return null;
      const result: Record<string, string | undefined> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") result[key] = value;
        else if (value !== undefined && value !== null) return null;
      }
      return result;
    } catch {
      return null;
    }
  }

  const params = new URLSearchParams(rawBody);
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of params.entries()) {
    if (key in result) return null;
    result[key] = value;
  }
  return result;
};

const forwardToBetterAuth = (
  auth: Pick<AuthService, "handler">,
  original: Request,
  rawBody: string,
) => {
  const headers = new Headers(original.headers);
  headers.delete("content-length");
  return auth.handler(
    new Request(original.url, {
      method: original.method,
      headers,
      body: rawBody,
    }),
  );
};

const parseScopes = (scope: string | undefined): string[] => {
  if (!scope) return [];
  const seen = new Set<string>();
  const scopes: string[] = [];
  for (const part of scope.split(/\s+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    scopes.push(trimmed);
  }
  return scopes;
};

const hasMixedScopes = (scopes: readonly string[]): boolean =>
  scopes.includes(OAUTH_WORKSPACE_SCOPE) &&
  scopes.includes(OAUTH_TRAINING_SCOPE);

const isInactiveMemberError = (error: unknown): boolean =>
  error instanceof ControlServiceError &&
  (error.code === "forbidden" || error.code === "not_found");

export const registerOAuthTokenExchangeRoutes = (
  app: OpenAPIHono<ApiEnvironment>,
  {
    auth,
    consoleUrl,
    mcpResource,
    trainingResource,
    oauthDevice,
    workspaces,
  }: OAuthTokenExchangeDependencies,
): void => {
  app.on(["GET", "POST"], "/api/auth/oauth2/authorize", async (context) => {
    const queryScope = context.req.query("scope");
    if (hasMixedScopes(parseScopes(queryScope))) {
      return oauthError(
        "invalid_scope",
        "Cannot combine mcp and training scopes in one request.",
      );
    }

    if (context.req.method === "POST") {
      const rawBody = await context.req.raw.text();
      const params = parseOAuthBody(
        context.req.header("content-type") ?? null,
        rawBody,
      );
      if (params && hasMixedScopes(parseScopes(params.scope))) {
        return oauthError(
          "invalid_scope",
          "Cannot combine mcp and training scopes in one request.",
        );
      }
      return forwardToBetterAuth(auth, context.req.raw, rawBody);
    }

    return auth.handler(context.req.raw);
  });

  app.post("/api/auth/oauth2/device/code", async (context) => {
    const rawBody = await context.req.raw.text();
    const params = parseOAuthBody(
      context.req.header("content-type") ?? null,
      rawBody,
    );
    if (!params) {
      return oauthError("invalid_request", "Malformed device code request.");
    }

    const clientId = params.client_id?.trim();
    if (!clientId) {
      return oauthError("invalid_request", "client_id is required.");
    }

    const client = await oauthDevice.findPublicClient(clientId);
    if (!client) {
      return oauthError(
        "invalid_client",
        "Unknown or unauthorized public client.",
      );
    }

    const resource = params.resource?.trim() || trainingResource;
    if (resource !== trainingResource && resource !== mcpResource) {
      return oauthError("invalid_target", "Unsupported target resource.");
    }

    if (resource === mcpResource && client.isBuiltIn) {
      return oauthError(
        "invalid_target",
        "This client is not registered for the MCP resource.",
      );
    }

    if (!client.isBuiltIn && !client.resources.includes(resource)) {
      return oauthError(
        "invalid_target",
        "This client is not registered for the requested resource.",
      );
    }

    const requestedScopes = parseScopes(params.scope);
    if (hasMixedScopes(requestedScopes)) {
      return oauthError(
        "invalid_scope",
        "Cannot combine mcp and training scopes in one request.",
      );
    }

    const primaryScope =
      resource === trainingResource
        ? OAUTH_TRAINING_SCOPE
        : OAUTH_WORKSPACE_SCOPE;
    const allowedScopes = new Set([primaryScope, "offline_access"]);
    const defaultScopes = client.isBuiltIn
      ? [primaryScope, "offline_access"]
      : (client.scopes ?? []).filter((scope) => allowedScopes.has(scope));
    const scopes = requestedScopes.length > 0 ? requestedScopes : defaultScopes;

    if (
      !scopes.includes(primaryScope) ||
      !scopes.every((scope) => allowedScopes.has(scope))
    ) {
      return oauthError(
        "invalid_scope",
        `Requested scope is not allowed for resource ${resource}.`,
      );
    }

    if (
      !client.isBuiltIn &&
      (!client.scopes ||
        !scopes.every((scope) => client.scopes!.includes(scope)))
    ) {
      return oauthError(
        "invalid_scope",
        "Requested scope is not registered for this client.",
      );
    }

    const created = await oauthDevice.createDeviceAuthorization({
      clientId: client.clientId,
      clientName: client.clientName,
      scopes,
      resource,
    });

    const verificationUri = new URL("/oauth/device", consoleUrl).href;
    const completeUri = new URL("/oauth/device", consoleUrl);
    completeUri.searchParams.set("user_code", created.userCode);

    return oauthJson({
      device_code: created.deviceCode,
      user_code: created.userCode,
      verification_uri: verificationUri,
      verification_uri_complete: completeUri.href,
      expires_in: created.expiresIn,
      interval: created.interval,
    });
  });

  app.post("/api/auth/oauth2/token", async (context) => {
    const rawBody = await context.req.raw.text();
    const params = parseOAuthBody(
      context.req.header("content-type") ?? null,
      rawBody,
    );
    if (!params) {
      return oauthError("invalid_request", "Malformed token request.");
    }

    const grantType = params.grant_type?.trim();

    if (grantType === OAUTH_DEVICE_CODE_GRANT_TYPE) {
      const deviceCode = params.device_code?.trim();
      const clientId = params.client_id?.trim();
      const resource = params.resource?.trim();
      if (!deviceCode || !clientId) {
        return oauthError(
          "invalid_request",
          "device_code and client_id are required.",
        );
      }

      const poll = await oauthDevice.pollDeviceCode({
        deviceCode,
        clientId,
        ...(resource ? { resource } : {}),
      });
      if (poll.outcome !== "approved") {
        return oauthError(poll.outcome, poll.description);
      }

      if (hasMixedScopes(poll.scopes)) {
        return oauthError(
          "invalid_scope",
          "Cannot combine mcp and training scopes in one grant.",
        );
      }

      let member;
      try {
        member = await workspaces.describeTrainingMember(
          poll.userId,
          poll.workspaceId,
        );
      } catch (error) {
        if (isInactiveMemberError(error)) {
          return oauthError(
            "invalid_grant",
            "Workspace access is no longer active.",
          );
        }
        throw error;
      }

      let accessToken: string;
      let expiresIn: number;

      if (
        poll.resource === trainingResource &&
        poll.scopes.includes(OAUTH_TRAINING_SCOPE)
      ) {
        const signed = await auth.signTrainingToken({
          userId: poll.userId,
          ...member,
        });
        accessToken = signed.token;
        expiresIn = TRAINING_TOKEN_LIFETIME_SECONDS;
      } else if (
        poll.resource === mcpResource &&
        poll.scopes.includes(OAUTH_WORKSPACE_SCOPE)
      ) {
        const issued = await oauthDevice.issueDeviceMcpAccessToken({
          clientId: poll.clientId,
          userId: poll.userId,
          workspaceId: poll.workspaceId,
          scopes: poll.scopes,
          resource: poll.resource,
        });
        if (!issued) {
          return oauthError(
            "invalid_grant",
            "This client is not registered for MCP access tokens.",
          );
        }
        accessToken = issued.accessToken;
        expiresIn = issued.expiresIn;
      } else {
        return oauthError(
          "invalid_scope",
          "Granted scope does not match the target resource.",
        );
      }

      const refresh = poll.scopes.includes("offline_access")
        ? await oauthDevice.issueDeviceRefreshToken({
            clientId: poll.clientId,
            userId: poll.userId,
            workspaceId: poll.workspaceId,
            scopes: poll.scopes,
            resource: poll.resource,
          })
        : undefined;

      return oauthJson({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        ...(refresh ? { refresh_token: refresh.refreshToken } : {}),
        scope: poll.scopes.join(" "),
      });
    }

    if (
      grantType === "refresh_token" &&
      params.refresh_token?.startsWith(OAUTH_DEVICE_REFRESH_TOKEN_PREFIX)
    ) {
      const clientId = params.client_id?.trim();
      const resource = params.resource?.trim();
      if (!clientId) {
        return oauthError("invalid_request", "client_id is required.");
      }

      const requestedScopes = parseScopes(params.scope);
      if (hasMixedScopes(requestedScopes)) {
        return oauthError(
          "invalid_scope",
          "Cannot combine mcp and training scopes in one request.",
        );
      }

      const rotated = await oauthDevice.rotateDeviceRefreshToken({
        refreshToken: params.refresh_token,
        clientId,
        ...(resource ? { resource } : {}),
        ...(requestedScopes.length > 0 ? { requestedScopes } : {}),
        verifyMember: (userId, workspaceId) =>
          workspaces.describeTrainingMember(userId, workspaceId),
      });

      if (rotated.outcome !== "rotated") {
        return oauthError(rotated.outcome, rotated.description);
      }

      let accessToken: string;
      let expiresIn: number;

      if (
        rotated.resource === trainingResource &&
        rotated.scopes.includes(OAUTH_TRAINING_SCOPE)
      ) {
        const signed = await auth.signTrainingToken({
          userId: rotated.userId,
          ...rotated.member,
        });
        accessToken = signed.token;
        expiresIn = TRAINING_TOKEN_LIFETIME_SECONDS;
      } else if (
        rotated.resource === mcpResource &&
        rotated.scopes.includes(OAUTH_WORKSPACE_SCOPE)
      ) {
        const issued = await oauthDevice.issueDeviceMcpAccessToken({
          clientId: rotated.clientId,
          userId: rotated.userId,
          workspaceId: rotated.workspaceId,
          scopes: rotated.scopes,
          resource: rotated.resource,
        });
        if (!issued) {
          return oauthError(
            "invalid_grant",
            "This client is not registered for MCP access tokens.",
          );
        }
        accessToken = issued.accessToken;
        expiresIn = issued.expiresIn;
      } else {
        return oauthError(
          "invalid_scope",
          "Granted scope does not match the target resource.",
        );
      }

      return oauthJson({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        refresh_token: rotated.refreshToken,
        scope: rotated.scopes.join(" "),
      });
    }

    if (
      (grantType === "authorization_code" || grantType === "refresh_token") &&
      hasMixedScopes(parseScopes(params.scope))
    ) {
      return oauthError(
        "invalid_scope",
        "Cannot combine mcp and training scopes in one request.",
      );
    }

    const response = await forwardToBetterAuth(auth, context.req.raw, rawBody);
    if (
      response.status !== 200 ||
      (grantType !== "authorization_code" && grantType !== "refresh_token")
    ) {
      return response;
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await response.clone().json();
      if (typeof parsed !== "object" || parsed === null) return response;
      body = parsed as Record<string, unknown>;
    } catch {
      return response;
    }

    const grantedScopes = parseScopes(
      typeof body.scope === "string" ? body.scope : undefined,
    );

    if (hasMixedScopes(grantedScopes)) {
      if (
        typeof body.access_token === "string" &&
        body.access_token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
      ) {
        const consumed = await oauthDevice.takeBetterAuthOpaqueToken(
          body.access_token,
        );
        if (consumed?.refreshId && consumed.userId) {
          await oauthDevice.revokeBetterAuthRefreshToken(
            consumed.refreshId,
            consumed.clientId,
            consumed.userId,
          );
        }
      }
      return oauthError(
        "invalid_scope",
        "Cannot combine mcp and training scopes in one grant.",
      );
    }

    // MCP grants pass through Better Auth's response completely untouched.
    if (!grantedScopes.includes(OAUTH_TRAINING_SCOPE)) {
      return response;
    }

    if (
      typeof body.access_token !== "string" ||
      !body.access_token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
    ) {
      return oauthError(
        "invalid_grant",
        "Training token exchange requires an opaque access token.",
      );
    }

    const consumed = await oauthDevice.takeBetterAuthOpaqueToken(
      body.access_token,
    );
    if (!consumed || !consumed.userId || !consumed.referenceId) {
      if (consumed?.refreshId && consumed.userId) {
        await oauthDevice.revokeBetterAuthRefreshToken(
          consumed.refreshId,
          consumed.clientId,
          consumed.userId,
        );
      }
      return oauthError(
        "invalid_grant",
        "Workspace access is no longer active.",
      );
    }

    let member;
    try {
      member = await workspaces.describeTrainingMember(
        consumed.userId,
        consumed.referenceId,
      );
    } catch (error) {
      if (isInactiveMemberError(error)) {
        if (consumed.refreshId) {
          await oauthDevice.revokeBetterAuthRefreshToken(
            consumed.refreshId,
            consumed.clientId,
            consumed.userId,
          );
        }
        return oauthError(
          "invalid_grant",
          "Workspace access is no longer active.",
        );
      }
      throw error;
    }

    const { token: jwt } = await auth.signTrainingToken({
      userId: consumed.userId,
      ...member,
    });

    return oauthJson({
      access_token: jwt,
      token_type: "Bearer",
      expires_in: TRAINING_TOKEN_LIFETIME_SECONDS,
      ...(typeof body.refresh_token === "string"
        ? { refresh_token: body.refresh_token }
        : {}),
      scope:
        typeof body.scope === "string" ? body.scope : grantedScopes.join(" "),
    });
  });

  app.post("/api/auth/oauth2/revoke", async (context) => {
    const rawBody = await context.req.raw.text();
    const params = parseOAuthBody(
      context.req.header("content-type") ?? null,
      rawBody,
    );

    if (
      params &&
      typeof params.token === "string" &&
      params.token.startsWith(OAUTH_DEVICE_REFRESH_TOKEN_PREFIX)
    ) {
      const clientId = params.client_id?.trim();
      await oauthDevice.revokeDeviceRefreshToken({
        token: params.token,
        ...(clientId ? { clientId } : {}),
      });
      return oauthJson({}, 200);
    }

    return forwardToBetterAuth(auth, context.req.raw, rawBody);
  });
};
