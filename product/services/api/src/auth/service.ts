import { APIError } from "better-auth/api";
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP, magicLink, openAPI, signJWT } from "better-auth/plugins";
import { v7 as uuidv7 } from "uuid";

import {
  betterAuthSchema,
  ControlServiceError,
  OAUTH_DEVICE_CODE_GRANT_TYPE,
  type ControlDatabase,
  type OAuthDeviceService,
} from "@gradiated/control";

import {
  staffImpersonation,
  IMPERSONATION_DURATION_MS,
} from "./impersonation.js";
import {
  DISABLED_JWT_PATHS,
  jwtPluginOptions,
  signLegacyTrainingToken,
  signServiceToken,
  trainingJwt,
  type LegacyTrainingTokenSubject,
} from "./training-tokens.js";

import { resolveOAuthResources, signAccessToken } from "./access-tokens.js";
import { createAccessTokenVerifier } from "./credentials.js";
import {
  createServiceAccountStrategy,
  type ServiceAccountConfiguration,
} from "./service-accounts.js";
import {
  ALL_SCOPES,
  gradiatedOAuthGrants,
  gradiatedOAuthProvider,
  nativeLoopbackRegistration,
  type DescribeMember,
  type OAuthConfiguration,
  type OAuthServerApi,
} from "./oauth.js";
import {
  STAFF_SESSION_RECOVERY_CODE,
  StaffSessionRecoveryRequired,
} from "./errors.js";

import type { MagicLinkSender, OtpCodeSender } from "../email/auth-messages.js";
import { ApiProblem, problems } from "../http/problems.js";
import type { AuthService } from "../types.js";

export interface AuthConfiguration {
  baseUrl: string;
  oauth: OAuthConfiguration;
  // Both are required to issue user tokens; tests of other auth flows omit them.
  oauthDevice?: OAuthDeviceService | undefined;
  describeMember?: DescribeMember | undefined;
  // Services authenticating with Kubernetes service-account tokens (§5).
  serviceAccounts?: ServiceAccountConfiguration | undefined;
  serviceAccountFetch?: typeof fetch | undefined;
  github?: { clientId: string; clientSecret: string } | undefined;
  google?: { clientId: string; clientSecret: string } | undefined;
  onUserCreated: (user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
  }) => Promise<void>;
  onSessionCreated?: (session: { id: string; userId: string }) => Promise<void>;
  secret: string;
  sendMagicLink: MagicLinkSender;
  sendOtp: OtpCodeSender;
  trustedOrigins: string[];
}

type GithubAccountApi = {
  listUserAccounts(input: {
    headers: Headers;
  }): Promise<{ id: string; providerId: string }[]>;
  getAccessToken(input: {
    headers: Headers;
    body: { accountId: string };
  }): Promise<{ accessToken?: string | undefined }>;
};

export const readGithubAccessToken = async (
  api: GithubAccountApi,
  headers: Headers,
) => {
  const accounts = await api.listUserAccounts({ headers });
  const github = accounts.filter((account) => account.providerId === "github");
  if (!github[0]) return null;

  if (github.length > 1)
    throw new ApiProblem(
      problems.conflict(
        "More than one GitHub account is linked to this user. Contact Gradiated to unlink one.",
      ),
    );

  const result = await api.getAccessToken({
    headers,
    body: { accountId: github[0].id },
  });

  return result.accessToken ?? null;
};

const DEVELOPMENT_TRUSTED_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3008",
  "http://127.0.0.1:3008",
] as const;

export const resolveAuthTrustedOrigins = (
  configuredOrigins: readonly string[],
  nodeEnvironment: string | undefined,
): string[] => [
  ...new Set([
    ...configuredOrigins,
    ...(nodeEnvironment === "production" ? [] : DEVELOPMENT_TRUSTED_ORIGINS),
  ]),
];

export const createAuthService = (
  database: ControlDatabase,
  configuration: AuthConfiguration,
): AuthService => {
  const resources = resolveOAuthResources({
    baseUrl: configuration.baseUrl,
    ...configuration.oauth,
  });
  const jwtOptions = jwtPluginOptions(configuration.baseUrl);
  const auth = betterAuth({
    appName: "Gradiated",
    basePath: "/api/auth",
    baseURL: configuration.baseUrl,
    disabledPaths: DISABLED_JWT_PATHS,
    secret: configuration.secret,
    trustedOrigins: configuration.trustedOrigins,
    database: drizzleAdapter(database, {
      provider: "pg",
      schema: betterAuthSchema,
    }),
    user: {
      additionalFields: {
        isStaff: { type: "boolean", defaultValue: false, input: false },
      },
    },
    session: {
      additionalFields: {
        oauthWorkspaceId: { type: "string", required: false, input: false },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        /* Only linking the signed-in user starts (linkSocial), bound to their
           session by the OAuth state. Customers connect GitHub to verify app
           installations, and their GitHub email often differs from their work
           email. Sign-in still links implicitly only on a verified match. */
        allowDifferentEmails: true,
      },
    },
    socialProviders: {
      ...(configuration.github ? { github: configuration.github } : {}),
      ...(configuration.google ? { google: configuration.google } : {}),
    },
    databaseHooks: {
      ...(configuration.onSessionCreated
        ? {
            session: {
              create: {
                after: async (session) => {
                  if (!Reflect.get(session, "impersonatedBy"))
                    await configuration.onSessionCreated?.(session);
                },
              },
            },
          }
        : {}),
      user: {
        create: {
          after: configuration.onUserCreated,
        },
      },
    },
    advanced: {
      disableOriginCheck: false,
      disableCSRFCheck: false,
      database: {
        generateId: () => uuidv7(),
      },
    },
    plugins: [
      staffImpersonation(),
      magicLink({
        expiresIn: 600,
        sendMagicLink: configuration.sendMagicLink,
        storeToken: "hashed",
      }),
      emailOTP({
        expiresIn: 600,
        otpLength: 6,
        sendVerificationOTP: ({ email, otp }) =>
          configuration.sendOtp({ code: otp, email }),
        storeOTP: "hashed",
      }),
      openAPI({ disableDefaultReference: true }),
      nativeLoopbackRegistration(resources),
      gradiatedOAuthProvider({
        consoleUrl: configuration.oauth.consoleUrl,
        resources,
        legacyTokenIssuance: configuration.oauth.legacyTokenIssuance ?? false,
        describeMember:
          configuration.describeMember ??
          (async () => {
            throw new ControlServiceError(
              "forbidden",
              "Token issuance is not configured.",
            );
          }),
      }),
      gradiatedOAuthGrants({
        oauthDevice: configuration.oauthDevice,
        serviceAccounts: configuration.serviceAccounts
          ? createServiceAccountStrategy(configuration.serviceAccounts, {
              ...(configuration.serviceAccountFetch
                ? { fetchImpl: configuration.serviceAccountFetch }
                : {}),
            })
          : undefined,
        exchange: configuration.describeMember
          ? {
              resources,
              verifyAccessToken: (token, audience) =>
                verifyAccessToken(token, audience),
              describeMember: configuration.describeMember,
              jwtOptions,
            }
          : undefined,
      }),
      trainingJwt(configuration.baseUrl),
    ],
  });
  const baseAuthorizationServerMetadata = oauthProviderAuthServerMetadata(
    auth as unknown as OAuthServerApi,
    {
      headers: { "Access-Control-Allow-Origin": "*" },
    },
  );
  const deviceAuthorizationEndpoint = `${configuration.baseUrl.replace(/\/$/, "")}/api/auth/oauth2/device/code`;
  const authorizationServerMetadata = async (
    request: Request,
  ): Promise<Response> => {
    const response = await baseAuthorizationServerMetadata(request);
    if (!response.ok) return response;

    const metadata = (await response.json()) as Record<string, unknown>;
    const existingGrantTypes = Array.isArray(metadata.grant_types_supported)
      ? metadata.grant_types_supported.filter(
          (entry): entry is string => typeof entry === "string",
        )
      : [];

    const extended = {
      ...metadata,
      // Better Auth falls back to its endpoint base URL during legacy issuance.
      issuer: jwtOptions.jwt.issuer,
      device_authorization_endpoint: deviceAuthorizationEndpoint,
      grant_types_supported: [
        ...new Set([
          ...existingGrantTypes,
          "authorization_code",
          "refresh_token",
          OAUTH_DEVICE_CODE_GRANT_TYPE,
        ]),
      ],
      scopes_supported: ALL_SCOPES,
    };

    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(JSON.stringify(extended), {
      status: response.status,
      headers,
    });
  };

  const verifyAccessToken = createAccessTokenVerifier({
    issuer: configuration.baseUrl,
    jwks: async () => {
      const response = await auth.handler(
        new Request(
          `${configuration.baseUrl.replace(/\/+$/, "")}/api/auth/jwks`,
        ),
      );
      if (!response.ok)
        throw new Error(`The JWKS answered ${response.status}.`);

      return (await response.json()) as { keys?: unknown };
    },
  });

  return {
    verifyAccessToken,
    legacyTokenIssuance: configuration.oauth.legacyTokenIssuance ?? false,
    githubAccessToken: async (headers) =>
      configuration.github ? readGithubAccessToken(auth.api, headers) : null,
    handler: (request) => auth.handler(request),
    resources,
    signAccessToken: async (subject) => {
      const context = await auth.$context;

      return signAccessToken(
        (input) =>
          signJWT({ context } as never, { options: jwtOptions, ...input }),
        subject,
      );
    },
    ...(configuration.oauth.legacyTokenIssuance
      ? {
          signLegacyTrainingToken: (subject: LegacyTrainingTokenSubject) =>
            signLegacyTrainingToken(
              (input) => auth.api.signJWT(input),
              subject,
            ),
        }
      : {}),
    signServiceToken: (subject) =>
      signServiceToken((input) => auth.api.signJWT(input), subject),
    authorizationServerMetadata,
    resolveSession: async (headers) => {
      const result = await auth.api
        .getSession({ headers })
        .catch((error: unknown) => {
          if (error instanceof APIError && error.status === "UNAUTHORIZED") {
            if (error.body?.code === STAFF_SESSION_RECOVERY_CODE)
              throw new StaffSessionRecoveryRequired();

            return null;
          }

          throw error;
        });
      if (!result) return null;

      return {
        id: result.user.id,
        sessionId: result.session.id,
        name: result.user.name,
        email: result.user.email,
        emailVerified: result.user.emailVerified,
        isStaff: result.user.isStaff,
        impersonatedBy: result.session.impersonatedBy ?? null,
        impersonationExpiresAt: result.session.impersonatedBy
          ? new Date(
              Math.min(
                result.session.expiresAt.getTime(),
                result.session.createdAt.getTime() + IMPERSONATION_DURATION_MS,
              ),
            )
          : null,
        image: result.user.image ?? null,
        createdAt: result.user.createdAt,
      };
    },
  };
};
