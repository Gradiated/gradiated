import { randomUUID } from "node:crypto";

import { LEGACY_OAUTH_ACCESS_TOKEN_PREFIX } from "@gradiated/contracts";
import {
  extendOAuthProvider,
  oauthProvider,
  type OAuthClientAuthenticationStrategy,
  type OAuthExtensionGrantHandler,
} from "@better-auth/oauth-provider";
import type { BetterAuthPlugin } from "better-auth";
import { signJWT } from "better-auth/plugins";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
  ControlServiceError,
  OAUTH_ACCESS_TOKEN_PREFIX,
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
  CONSOLE_CLIENT_ID,
  type OAuthResources,
} from "./access-tokens.js";
import {
  AccessTokenKeysUnavailable,
  userPrincipal,
  type VerifyAccessToken,
} from "./credentials.js";
import { SERVICE_ACCOUNT_AUTH_METHOD } from "./service-accounts.js";

export interface OAuthConfiguration {
  consoleUrl: string;
  legacyTokenIssuance?: boolean | undefined;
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
// Grad requests one scope per channel. Model operations require a member exchange.
export const SERVICE_CHANNELS = {
  "billing-check": "billing:check",
  "usage-events": "billing:usage",
  prices: "billing:prices",
  integrations: "integrations:resolve",
  actions: "actions:record",
} as const;
export type ServiceChannel = keyof typeof SERVICE_CHANNELS;
export const CLIENT_CREDENTIALS_SCOPES = Object.values(SERVICE_CHANNELS);

// Service and delegated scopes (§4); never granted to a registered user client.
export const MCP_SERVICE_CLIENT_ID = "service:mcp";
export const MCP_TRAINING_SCOPE = "training:mcp";

export const SERVICE_SCOPES = [
  "models:read",
  "models:deploy",
  ...CLIENT_CREDENTIALS_SCOPES,
];
export const ALL_SCOPES = [
  ...USER_SCOPES,
  ...SERVICE_SCOPES,
  MCP_TRAINING_SCOPE,
];
export const GRAD_SERVICE_CLIENT_ID = "service:grad";
// The first-party clients whose users' tokens grad-server may exchange.
export const EXCHANGEABLE_SUBJECT_CLIENTS: ReadonlySet<string> = new Set([
  OAUTH_DEFAULT_CLI_CLIENT_ID,
  CONSOLE_CLIENT_ID,
]);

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
  legacyTokenIssuance,
  describeMember,
}: {
  consoleUrl: string;
  resources: OAuthResources;
  legacyTokenIssuance: boolean;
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
      TOKEN_EXCHANGE_GRANT_TYPE,
    ],
    disableJwtPlugin: legacyTokenIssuance,
    prefix: {
      opaqueAccessToken: LEGACY_OAUTH_ACCESS_TOKEN_PREFIX,
      ...(legacyTokenIssuance
        ? {}
        : { refreshToken: OAUTH_REFRESH_TOKEN_PREFIX }),
    },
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
    // are the only clients that hold direct training user tokens (docs/AUTH_TOKENS.md §5).
    clientRegistrationAllowedScopes: legacyTokenIssuance
      ? ALL_SCOPES
      : MCP_SCOPES,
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
        allowedScopes: [...GRAD_SCOPES, MCP_TRAINING_SCOPE],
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
    clientRegistrationAllowedResources: legacyTokenIssuance
      ? [resources.mcp, resources.training]
      : [resources.mcp],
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
      grantTypes: ["client_credentials", TOKEN_EXCHANGE_GRANT_TYPE],
      tokenEndpointAuthMethod: SERVICE_ACCOUNT_AUTH_METHOD,
      // Never models:*: those act for a member, by exchange.
      clientCredentialsScopes: CLIENT_CREDENTIALS_SCOPES,
      resources: [resources.internal],
      metadata: null,
    },
    {
      clientId: MCP_SERVICE_CLIENT_ID,
      name: "Gradiated MCP",
      scopes: [MCP_TRAINING_SCOPE],
      grantTypes: [TOKEN_EXCHANGE_GRANT_TYPE],
      tokenEndpointAuthMethod: SERVICE_ACCOUNT_AUTH_METHOD,
      clientCredentialsScopes: [],
      resources: [resources.training],
      metadata: null,
    },
  ],
});

export const TOKEN_EXCHANGE_GRANT_TYPE =
  "urn:ietf:params:oauth:grant-type:token-exchange";
const ACCESS_TOKEN_TYPE_URI = "urn:ietf:params:oauth:token-type:access_token";
// Delegated tokens live at most this long, and never past the user's token.
const DELEGATED_TOKEN_LIFETIME_SECONDS = 5 * 60;
const DELEGATED_SCOPES = new Set(["models:read", "models:deploy"]);

export interface TokenExchangeDependencies {
  resources: OAuthResources;
  verifyAccessToken: VerifyAccessToken;
  describeMember: DescribeMember;
  jwtOptions: Parameters<typeof signJWT>[1]["options"];
}

// Exchange a member's token for one of the service's delegated capabilities.
// Sign it here to cap its expiry at the subject token's.
const tokenExchangeGrant =
  (exchange: TokenExchangeDependencies): OAuthExtensionGrantHandler =>
  async ({ ctx, provider }) => {
    const body = (ctx.body ?? {}) as Record<string, unknown>;
    const scopes = splitScopes(body.scope);
    const resources = resourcesOf(body.resource);
    if (
      typeof body.subject_token !== "string" ||
      !body.subject_token ||
      body.subject_token_type !== ACCESS_TOKEN_TYPE_URI
    )
      throw oauthError(
        "invalid_request",
        "subject_token and an access_token subject_token_type are required.",
      );

    const resource = resources.length === 1 ? resources[0] : undefined;
    const training = resource === exchange.resources.training;
    if (!training && resource !== exchange.resources.internal)
      throw oauthError(
        "invalid_target",
        "Choose the internal routes or training resource.",
      );

    if (training) {
      // A training grant for the first-party MCP server is a separate capability.
      if (scopes.some((scope) => DELEGATED_SCOPES.has(scope)))
        throw oauthError(
          "invalid_target",
          "Deployment scopes are only for internal routes.",
        );
      if (scopes.length !== 1 || scopes[0] !== MCP_TRAINING_SCOPE)
        throw oauthError(
          "invalid_scope",
          `Request ${MCP_TRAINING_SCOPE} for training calls.`,
        );
    } else if (
      scopes.length === 0 ||
      !scopes.every((scope) => DELEGATED_SCOPES.has(scope))
    ) {
      throw oauthError(
        "invalid_scope",
        "Request models:read and/or models:deploy.",
      );
    }

    const { client } = await provider.authenticateClient({ scopes });
    const allowedClient = training
      ? MCP_SERVICE_CLIENT_ID
      : GRAD_SERVICE_CLIENT_ID;
    if (
      client.clientId !== allowedClient ||
      !client.grantTypes?.includes(TOKEN_EXCHANGE_GRANT_TYPE)
    )
      throw oauthError(
        "unauthorized_client",
        "This client may not exchange tokens for this resource.",
      );

    const subjectToken = body.subject_token.startsWith(
      OAUTH_ACCESS_TOKEN_PREFIX,
    )
      ? body.subject_token
      : `${OAUTH_ACCESS_TOKEN_PREFIX}${body.subject_token}`;
    let claims;
    try {
      claims = await exchange.verifyAccessToken(
        subjectToken,
        training ? exchange.resources.mcp : exchange.resources.training,
      );
    } catch (error) {
      if (error instanceof AccessTokenKeysUnavailable)
        throw new APIError("SERVICE_UNAVAILABLE", {
          error: "temporarily_unavailable",
          error_description: "The signing keys are unavailable.",
        });

      throw error;
    }
    const user =
      claims &&
      userPrincipal(
        claims,
        training ? OAUTH_WORKSPACE_SCOPE : OAUTH_TRAINING_SCOPE,
      );
    if (!claims || !user)
      throw invalidGrant(
        "The subject token is not a valid member access token for this exchange.",
      );
    if (!training && !EXCHANGEABLE_SUBJECT_CLIENTS.has(user.clientId))
      throw invalidGrant(
        "Only a token from grad's login or the console can be exchanged for internal routes.",
      );

    const member = await memberClaims(exchange.describeMember)({
      user: { id: user.userId },
      referenceId: user.workspaceId,
    });
    if (member.org !== user.organizationId)
      throw invalidGrant(
        "The workspace no longer belongs to the token's organization.",
      );
    const iat = Math.floor(Date.now() / 1000);
    const exp = Math.min(
      claims.expiresAt,
      iat + DELEGATED_TOKEN_LIFETIME_SECONDS,
    );
    if (exp <= iat) throw invalidGrant("The subject token has expired.");

    const scope = [...new Set(scopes)].join(" ");
    const jwt = await signJWT(ctx, {
      options: exchange.jwtOptions,
      header: { typ: "at+jwt" },
      payload: {
        sub: user.userId,
        aud: resource,
        client_id: client.clientId,
        azp: client.clientId,
        scope,
        act: { sub: client.clientId },
        ...member,
        jti: randomUUID(),
        iat,
        exp,
      },
    });

    return {
      access_token: jwt,
      issued_token_type: ACCESS_TOKEN_TYPE_URI,
      token_type: "Bearer",
      expires_in: exp - iat,
      expires_at: exp,
      refresh_token: undefined,
      scope,
      id_token: undefined,
    };
  };

export const gradiatedOAuthGrants = (input: {
  oauthDevice?: OAuthDeviceService | undefined;
  serviceAccounts?: OAuthClientAuthenticationStrategy | undefined;
  exchange?: TokenExchangeDependencies | undefined;
}): BetterAuthPlugin => ({
  id: "gradiated-oauth-grants",
  init(ctx) {
    extendOAuthProvider(ctx, {
      grants: {
        ...(input.oauthDevice
          ? {
              [OAUTH_DEVICE_CODE_GRANT_TYPE]: deviceCodeGrant(
                input.oauthDevice,
              ),
            }
          : {}),
        ...(input.exchange
          ? { [TOKEN_EXCHANGE_GRANT_TYPE]: tokenExchangeGrant(input.exchange) }
          : {}),
      },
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
            scopes.includes(MCP_TRAINING_SCOPE) ||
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
