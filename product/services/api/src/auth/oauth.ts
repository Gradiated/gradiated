import {
  extendOAuthProvider,
  oauthProvider,
  type OAuthExtensionGrantHandler,
} from "@better-auth/oauth-provider";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
  ControlServiceError,
  OAUTH_DEFAULT_CLI_CLIENT_ID,
  OAUTH_DEFAULT_CLI_CLIENT_NAME,
  OAUTH_DEVICE_CODE_GRANT_TYPE,
  OAUTH_REFRESH_TOKEN_PREFIX,
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
  type OAuthDeviceService,
  type TrainingMemberRecord,
} from "@gradiated/control";

import {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  type OAuthResources,
} from "./access-tokens.js";

export interface OAuthConfiguration {
  consoleUrl: string;
  mcpResource: string;
  trainingResource?: string | undefined;
  inferenceResource?: string | undefined;
}

export const OAUTH_INFERENCE_SCOPE = "inference";
export const REFRESH_TOKEN_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
// A replay of a just-rotated refresh token within this window gets the same answer.
export const REFRESH_TOKEN_REUSE_INTERVAL_SECONDS = 30;

const MCP_SCOPES = [OAUTH_WORKSPACE_SCOPE, "offline_access"];
// grad logins hold training and inference; the audience a token names decides which applies.
const GRAD_SCOPES = [
  OAUTH_TRAINING_SCOPE,
  OAUTH_INFERENCE_SCOPE,
  "offline_access",
];
export const ALL_SCOPES = [
  OAUTH_WORKSPACE_SCOPE,
  OAUTH_TRAINING_SCOPE,
  OAUTH_INFERENCE_SCOPE,
  "offline_access",
];

// No consent has this reference, so a session without a chosen workspace always reaches the consent page.
const NO_WORKSPACE = "none";

export const splitScopes = (scope: unknown): string[] =>
  typeof scope === "string"
    ? scope
        .split(/\s+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];

export const hasMixedScopes = (scopes: readonly string[]) =>
  scopes.includes(OAUTH_WORKSPACE_SCOPE) &&
  (scopes.includes(OAUTH_TRAINING_SCOPE) ||
    scopes.includes(OAUTH_INFERENCE_SCOPE));

const invalidGrant = (description: string) =>
  new APIError("BAD_REQUEST", {
    error: "invalid_grant",
    error_description: description,
  });

export type DescribeMember = (
  userId: string,
  workspaceId: string,
) => Promise<TrainingMemberRecord>;

// Every user token names the workspace consented to (the grant's reference ID)
// and its organization; an inactive member gets no token.
const memberClaims =
  (describeMember: DescribeMember) =>
  async ({
    user,
    referenceId,
  }: {
    user?: { id: string } | null;
    referenceId?: string;
  }) => {
    if (!user) return {};
    if (!referenceId || referenceId === NO_WORKSPACE)
      throw invalidGrant("The grant names no workspace.");

    try {
      const member = await describeMember(user.id, referenceId);

      return { ws: member.workspaceId, org: member.organizationId };
    } catch (error) {
      if (
        error instanceof ControlServiceError &&
        (error.code === "forbidden" || error.code === "not_found")
      )
        throw invalidGrant("Workspace access is no longer active.");

      throw error;
    }
  };

// MCP and grad clients register themselves and sign the user in through the
// console. The workspace chosen on the consent page becomes the consent's
// reference ID, and every token issued for the grant carries it as `ws`.
export const gradiatedOAuthProvider = ({
  consoleUrl,
  resources,
  describeMember,
}: {
  consoleUrl: string;
  resources: OAuthResources;
  describeMember: DescribeMember;
}): BetterAuthPlugin =>
  // The plugin's endpoint metadata types do not satisfy exactOptionalPropertyTypes.
  oauthProvider({
    loginPage: new URL("/oauth/login", consoleUrl).href,
    consentPage: new URL("/oauth/consent", consoleUrl).href,
    postLogin: {
      page: new URL("/oauth/consent", consoleUrl).href,
      shouldRedirect: () => false,
      consentReferenceId: ({ session }) => {
        const workspaceId = Reflect.get(session ?? {}, "oauthWorkspaceId");

        return typeof workspaceId === "string" ? workspaceId : NO_WORKSPACE;
      },
    },
    scopes: ALL_SCOPES,
    grantTypes: [
      "authorization_code",
      "refresh_token",
      OAUTH_DEVICE_CODE_GRANT_TYPE,
    ],
    disableJwtPlugin: false,
    prefix: { refreshToken: OAUTH_REFRESH_TOKEN_PREFIX },
    accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
    refreshTokenExpiresIn: REFRESH_TOKEN_LIFETIME_SECONDS,
    refreshTokenReuseInterval: REFRESH_TOKEN_REUSE_INTERVAL_SECONDS,
    customAccessTokenClaims: memberClaims(describeMember),
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationRequirePKCE: true,
    clientRegistrationDefaultScopes: MCP_SCOPES,
    clientRegistrationAllowedScopes: ALL_SCOPES,
    resourceSeedMode: "overwrite",
    resources: [
      {
        identifier: resources.mcp,
        name: "Gradiated MCP",
        allowedScopes: MCP_SCOPES,
        accessTokenTtl: ACCESS_TOKEN_LIFETIME_SECONDS,
      },
      {
        identifier: resources.training,
        name: "Gradiated Training",
        allowedScopes: GRAD_SCOPES,
        accessTokenTtl: ACCESS_TOKEN_LIFETIME_SECONDS,
      },
      {
        identifier: resources.inference,
        name: "Gradiated Inference",
        allowedScopes: GRAD_SCOPES,
        accessTokenTtl: ACCESS_TOKEN_LIFETIME_SECONDS,
      },
    ],
    clientRegistrationDefaultResources: [resources.mcp],
    clientRegistrationAllowedResources: [
      resources.mcp,
      resources.training,
      resources.inference,
    ],
  }) as unknown as BetterAuthPlugin;

const oauthError = (error: string, description: string): APIError =>
  new APIError("BAD_REQUEST", { error, error_description: description });

const resourcesOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (entry): entry is string => typeof entry === "string" && entry.length > 0,
  );

// RFC 8628 on our device codes: the console approval chooses the workspace,
// which the provider's built-in device flow cannot carry, and the provider
// issues the tokens. Each token names one approved resource.
const deviceCodeGrant =
  (oauthDevice: OAuthDeviceService): OAuthExtensionGrantHandler =>
  async ({ ctx, provider }) => {
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    const deviceCode = body.device_code;
    if (typeof deviceCode !== "string" || !deviceCode)
      throw oauthError("invalid_request", "device_code is required.");

    const { client } = await provider.authenticateClient({
      requireCredentials: false,
    });
    const poll = await oauthDevice.pollDeviceCode({
      deviceCode,
      clientId: client.clientId,
    });
    if (poll.outcome !== "approved")
      throw oauthError(poll.outcome, poll.description);

    const requested = resourcesOf(body.resource);
    if (requested.length > 1)
      throw oauthError(
        "invalid_target",
        "Name one resource per token request.",
      );

    const resource =
      requested[0] ??
      (poll.resources.length === 1 ? poll.resources[0] : undefined);
    if (!resource)
      throw oauthError(
        "invalid_target",
        "This device code covers several resources; name one.",
      );

    if (!poll.resources.includes(resource))
      throw oauthError(
        "invalid_target",
        "Requested resource was not authorized by the user.",
      );

    const user = await ctx.context.internalAdapter.findUserById(poll.userId);
    if (!user) throw invalidGrant("The approving user no longer exists.");

    return provider.issueTokens({
      client,
      user,
      scopes: poll.scopes,
      resources: [resource],
      originalResources: poll.resources,
      referenceId: poll.workspaceId,
    });
  };

// grad's device-flow client: public, and linked to grad's two resources.
export const builtInOAuthClients = (resources: OAuthResources) => ({
  resources: [
    { identifier: resources.mcp, name: "Gradiated MCP" },
    { identifier: resources.training, name: "Gradiated Training" },
    { identifier: resources.inference, name: "Gradiated Inference" },
  ],
  clients: [
    {
      clientId: OAUTH_DEFAULT_CLI_CLIENT_ID,
      name: OAUTH_DEFAULT_CLI_CLIENT_NAME,
      scopes: GRAD_SCOPES,
      grantTypes: [OAUTH_DEVICE_CODE_GRANT_TYPE, "refresh_token"],
      tokenEndpointAuthMethod: "none",
      clientCredentialsScopes: [],
      resources: [resources.training, resources.inference],
      metadata: null,
    },
  ],
});

export const gradiatedOAuthGrants = (
  oauthDevice: OAuthDeviceService,
): BetterAuthPlugin => ({
  id: "gradiated-oauth-grants",
  init(ctx) {
    extendOAuthProvider(ctx, {
      grants: { [OAUTH_DEVICE_CODE_GRANT_TYPE]: deviceCodeGrant(oauthDevice) },
    });
  },
});

const isLoopback = (uri: unknown) => {
  if (typeof uri !== "string" || !URL.canParse(uri)) return false;

  const { protocol, hostname } = new URL(uri);

  return (
    protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(hostname)
  );
};

// Desktop MCP and CLI clients register loopback redirect URIs without an
// application type, which the provider would otherwise treat as a web client
// and reject. grad clients (training or inference scope) are linked to both of
// grad's resources without specifying Better Auth's non-standard `resources`
// registration field.
export const nativeLoopbackRegistration = (
  resources: Pick<OAuthResources, "training" | "inference">,
): BetterAuthPlugin => ({
  id: "native-loopback-registration",
  hooks: {
    before: [
      {
        matcher: (context) => context.path === "/oauth2/register",
        handler: createAuthMiddleware(async (context) => {
          const body: unknown = context.body;
          if (typeof body !== "object" || body === null) return;

          const scopes = splitScopes(Reflect.get(body, "scope"));
          if (hasMixedScopes(scopes)) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_scope",
              error_description:
                "Cannot combine the mcp scope with training or inference in a single client registration.",
            });
          }

          let updated: Record<string, unknown> | undefined;

          const uris: unknown = Reflect.get(body, "redirect_uris");
          if (
            !Reflect.has(body, "application_type") &&
            Array.isArray(uris) &&
            uris.length > 0 &&
            uris.every(isLoopback)
          ) {
            updated = { ...body, application_type: "native" };
          }

          if (
            scopes.includes(OAUTH_TRAINING_SCOPE) ||
            scopes.includes(OAUTH_INFERENCE_SCOPE)
          ) {
            const resourceList = resourcesOf(Reflect.get(body, "resources"));
            const missing = [resources.training, resources.inference].filter(
              (resource) => !resourceList.includes(resource),
            );

            if (missing.length > 0) {
              updated = {
                ...(updated ?? body),
                resources: [...resourceList, ...missing],
              };
            }
          }

          if (!updated) return;
          return { context: { body: updated } };
        }),
      },
      {
        matcher: (context) => context.path === "/oauth2/authorize",
        handler: createAuthMiddleware(async (context) => {
          const scope =
            typeof context.query === "object" && context.query !== null
              ? Reflect.get(context.query, "scope")
              : undefined;
          if (hasMixedScopes(splitScopes(scope))) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_scope",
              error_description:
                "Cannot combine the mcp scope with training or inference in one authorization request.",
            });
          }
        }),
      },
    ],
  },
});

export interface OAuthServerApi {
  api: { getOAuthServerConfig: (...args: never[]) => unknown };
}
