import { oauthProvider } from "@better-auth/oauth-provider";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
} from "@gradiated/control";

export interface OAuthConfiguration {
  consoleUrl: string;
  mcpResource: string;
  trainingResource?: string | undefined;
}

const MCP_SCOPES = [OAUTH_WORKSPACE_SCOPE, "offline_access"];
const TRAINING_SCOPES = [OAUTH_TRAINING_SCOPE, "offline_access"];
const ALL_SCOPES = [
  OAUTH_WORKSPACE_SCOPE,
  OAUTH_TRAINING_SCOPE,
  "offline_access",
];

// No consent has this reference, so a session without a chosen workspace always reaches the consent page.
const NO_WORKSPACE = "none";

const splitScopes = (scope: unknown): string[] =>
  typeof scope === "string"
    ? scope
        .split(/\s+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
    : [];

const hasMixedScopes = (scopes: readonly string[]) =>
  scopes.includes(OAUTH_WORKSPACE_SCOPE) &&
  scopes.includes(OAUTH_TRAINING_SCOPE);

// MCP and training CLI clients register themselves and sign the user in through
// the console. The workspace chosen on the consent page becomes the consent's
// reference ID, which the access token carries; the API confines the token to
// that workspace.
export const mcpOAuthProvider = ({
  consoleUrl,
  mcpResource,
  trainingResource,
}: OAuthConfiguration): BetterAuthPlugin => {
  const hasSeparateTrainingResource =
    Boolean(trainingResource) && trainingResource !== mcpResource;
  const resources = hasSeparateTrainingResource
    ? [
        {
          identifier: mcpResource,
          name: "Gradiated MCP",
          allowedScopes: MCP_SCOPES,
        },
        {
          identifier: trainingResource!,
          name: "Gradiated Training",
          allowedScopes: TRAINING_SCOPES,
        },
      ]
    : [
        {
          identifier: mcpResource,
          name: "Gradiated MCP",
          allowedScopes: MCP_SCOPES,
        },
      ];

  const allowedResources = hasSeparateTrainingResource
    ? [mcpResource, trainingResource!]
    : [mcpResource];

  // The plugin's endpoint metadata types do not satisfy exactOptionalPropertyTypes.
  return oauthProvider({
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
    grantTypes: ["authorization_code", "refresh_token"],
    disableJwtPlugin: true,
    prefix: { opaqueAccessToken: OAUTH_ACCESS_TOKEN_PREFIX },
    accessTokenExpiresIn: 60 * 60,
    refreshTokenExpiresIn: 30 * 24 * 60 * 60,
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationRequirePKCE: true,
    clientRegistrationDefaultScopes: MCP_SCOPES,
    clientRegistrationAllowedScopes: ALL_SCOPES,
    resources,
    clientRegistrationDefaultResources: [mcpResource],
    clientRegistrationAllowedResources: allowedResources,
  }) as unknown as BetterAuthPlugin;
};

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
// and reject. Training CLI registrations also need the training resource linked
// when they request the training scope without specifying Better Auth's
// non-standard `resources` registration field.
export const nativeLoopbackRegistration = (
  trainingResource?: string,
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
                "Cannot combine mcp and training scopes in a single client registration.",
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

          if (trainingResource && scopes.includes(OAUTH_TRAINING_SCOPE)) {
            const existingResources: unknown = Reflect.get(body, "resources");
            const resourceList = Array.isArray(existingResources)
              ? existingResources.filter(
                  (entry): entry is string =>
                    typeof entry === "string" && entry.length > 0,
                )
              : [];

            if (!resourceList.includes(trainingResource)) {
              updated = {
                ...(updated ?? body),
                resources: [...resourceList, trainingResource],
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
                "Cannot combine mcp and training scopes in one authorization request.",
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
