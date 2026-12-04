import { randomUUID } from "node:crypto";

import { OAUTH_ACCESS_TOKEN_PREFIX } from "@gradiated/control";

// docs/AUTH_TOKENS.md §4: every access token is grada_ + an ES256 JWT of this type.
export const ACCESS_TOKEN_TYPE = "at+jwt";
export const ACCESS_TOKEN_LIFETIME_SECONDS = 10 * 60;
export const CONSOLE_CLIENT_ID = "gradiated-console";

export interface OAuthResources {
  training: string;
  inference: string;
  mcp: string;
}

export const resolveOAuthResources = (input: {
  baseUrl: string;
  mcpResource: string;
  trainingResource?: string | undefined;
  inferenceResource?: string | undefined;
}): OAuthResources => ({
  training: input.trainingResource ?? input.baseUrl,
  inference:
    input.inferenceResource ?? `${input.baseUrl.replace(/\/+$/, "")}/inference`,
  mcp: input.mcpResource,
});

export const prefixAccessToken = (jwt: string) =>
  `${OAUTH_ACCESS_TOKEN_PREFIX}${jwt}`;

export const stripAccessTokenPrefix = (token: string) =>
  token.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)
    ? token.slice(OAUTH_ACCESS_TOKEN_PREFIX.length)
    : token;

export interface AccessTokenSubject {
  userId: string;
  organizationId: string;
  workspaceId: string;
  audience: string;
  scopes: readonly string[];
  clientId: string;
}

export interface SignedAccessToken {
  token: string;
  expiresAt: Date;
}

export type SignAccessTokenJwt = (input: {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}) => Promise<string>;

// The same claims the OAuth provider puts in the access tokens it issues.
export const signAccessToken = async (
  sign: SignAccessTokenJwt,
  subject: AccessTokenSubject,
  now = new Date(),
): Promise<SignedAccessToken> => {
  const iat = Math.floor(now.getTime() / 1000);
  const exp = iat + ACCESS_TOKEN_LIFETIME_SECONDS;
  const jwt = await sign({
    header: { typ: ACCESS_TOKEN_TYPE },
    payload: {
      sub: subject.userId,
      aud: subject.audience,
      client_id: subject.clientId,
      azp: subject.clientId,
      scope: subject.scopes.join(" "),
      ws: subject.workspaceId,
      org: subject.organizationId,
      jti: randomUUID(),
      iat,
      exp,
    },
  });

  return { token: prefixAccessToken(jwt), expiresAt: new Date(exp * 1000) };
};
