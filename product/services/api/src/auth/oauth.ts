import {
  extendOAuthProvider,
  oauthProvider,
  type OAuthClientAuthenticationStrategy,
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
import { SERVICE_ACCOUNT_AUTH_METHOD } from "./service-accounts.js";

export interface OAuthConfiguration {
  consoleUrl: string;
  mcpResource: string;
  trainingResource?: string | undefined;
}

export const REFRESH_TOKEN_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
// A replay of a just-rotated refresh token within this window gets the same answer.
export const REFRESH_TOKEN_REUSE_INTERVAL_SECONDS = 30;

const MCP_SCOPES = [OAUTH_WORKSPACE_SCOPE, "offline_access"];
// grad logins hold training. Inference takes grad_ API keys only (docs/AUTH_TOKENS.md §8).
const GRAD_SCOPES = [OAUTH_TRAINING_SCOPE, "offline_access"];
export const USER_SCOPES = [
  OAUTH_WORKSPACE_SCOPE,
  OAUTH_TRAINING_SCOPE,
  "offline_access",
];
// The scopes a service asks for with its own identity (client credentials),
// one per channel (docs/AUTH_TOKENS.md §5).
export const CLIENT_CREDENTIALS_SCOPES = [
  "billing:prices",
  "billing:check",
  "billing:usage",
  "integrations:resolve",
];
// Service and delegated scopes (§4); never granted to a registered user client.
export const SERVICE_SCOPES = [
  "models:read",
  "models:deploy",
  "billing:check",
  "billing:usage",
  "billing:prices",
  "integrations:resolve",
];
export const ALL_SCOPES = [...USER_SCOPES, ...SERVICE_SCOPES];
export const GRAD_SERVICE_CLIENT_ID = "service:grad";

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
  scopes.includes(OAUTH_TRAINING_SCOPE);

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
      "client_credentials",
      OAUTH_DEVICE_CODE_GRANT_TYPE,
    ],
    disableJwtPlugin: false,
    prefix: { refreshToken: OAUTH_REFRESH_TOKEN_PREFIX },
    accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
    m2mAccessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
    refreshTokenExpiresIn: REFRESH_TOKEN_LIFETIME_SECONDS,
    refreshTokenReuseInterval: REFRESH_TOKEN_REUSE_INTERVAL_SECONDS,
    customAccessTokenClaims: memberClaims(describeMember),
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationRequirePKCE: true,
    clientRegistrationDefaultScopes: MCP_SCOPES,
    // Dynamic registration is for MCP clients only: grad's CLI and the console
    // are the only clients that hold training tokens (docs/AUTH_TOKENS.md §5).
    clientRegistrationAllowedScopes: MCP_SCOPES,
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
        identifier: resources.internal,
        name: "Gradiated internal routes",
        allowedScopes: SERVICE_SCOPES,
        accessTokenTtl: ACCESS_TOKEN_LIFETIME_SECONDS,
      },
    ],
    clientRegistrationDefaultResources: [resources.mcp],
    clientRegistrationAllowedResources: [resources.mcp],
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
export const deviceCodeGrant =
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
      resources: resourcesOf(body.resource),
    });
    if (poll.outcome !== "approved")
      throw oauthError(poll.outcome, poll.description);

    let user;
    try {
      user = await ctx.context.internalAdapter.findUserById(poll.userId);
    } catch (error) {
      await oauthDevice.releaseDeviceCode({ codeId: poll.codeId });
      throw error;
    }
    if (!user) throw invalidGrant("The approving user no longer exists.");

    // A transient failure (database, signing keys) must not burn the code:
    // the next poll redeems it.
    try {
      return await provider.issueTokens({
        client,
        user,
        scopes: poll.scopes,
        resources: [poll.resource],
        originalResources: poll.resources,
        referenceId: poll.workspaceId,
      });
    } catch (error) {
      await oauthDevice.releaseDeviceCode({ codeId: poll.codeId });
      throw error;
    }
  };

// grad's device-flow client: public, and linked to grad's training resource.
export const builtInOAuthClients = (resources: OAuthResources) => ({
  resources: [
    { identifier: resources.mcp, name: "Gradiated MCP" },
    { identifier: resources.training, name: "Gradiated Training" },
    { identifier: resources.internal, name: "Gradiated internal routes" },
  ],
  clients: [
    {
      clientId: OAUTH_DEFAULT_CLI_CLIENT_ID,
      name: OAUTH_DEFAULT_CLI_CLIENT_NAME,
      scopes: GRAD_SCOPES,
      grantTypes: [OAUTH_DEVICE_CODE_GRANT_TYPE, "refresh_token"],
      tokenEndpointAuthMethod: "none",
      clientCredentialsScopes: [],
      resources: [resources.training],
      metadata: null,
    },
    {
      clientId: GRAD_SERVICE_CLIENT_ID,
      name: "grad-server",
      scopes: SERVICE_SCOPES,
      grantTypes: ["client_credentials"],
      tokenEndpointAuthMethod: SERVICE_ACCOUNT_AUTH_METHOD,
      // Never models:*: those act for a member, by exchange.
      clientCredentialsScopes: CLIENT_CREDENTIALS_SCOPES,
      resources: [resources.internal],
      metadata: null,
    },
  ],
});

export const gradiatedOAuthGrants = (input: {
  oauthDevice?: OAuthDeviceService | undefined;
  serviceAccounts?: OAuthClientAuthenticationStrategy | undefined;
}): BetterAuthPlugin => ({
  id: "gradiated-oauth-grants",
  init(ctx) {
    extendOAuthProvider(ctx, {
      grants: input.oauthDevice
        ? { [OAUTH_DEVICE_CODE_GRANT_TYPE]: deviceCodeGrant(input.oauthDevice) }
        : {},
      clientAuthentication: input.serviceAccounts
        ? { [SERVICE_ACCOUNT_AUTH_METHOD]: input.serviceAccounts }
        : {},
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
// and reject. grad clients (training scope) are linked to grad's training
// resource without specifying Better Auth's non-standard `resources`
// registration field.
export const nativeLoopbackRegistration = (
  resources: Pick<OAuthResources, "training">,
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
          if (
            scopes.includes(OAUTH_TRAINING_SCOPE) ||
            resourcesOf(Reflect.get(body, "resources")).includes(
              resources.training,
            )
          ) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_scope",
              error_description:
                "Registered clients are for MCP; only grad's CLI and the console hold training tokens.",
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
                "Cannot combine the mcp scope with training in one authorization request.",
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
