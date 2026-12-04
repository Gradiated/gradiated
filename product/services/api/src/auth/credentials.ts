import {
  ACCESS_TOKEN_PREFIX,
  API_KEY_PREFIX,
  AuthError,
  createJwksCache,
  createVerifier,
  parseBearer,
  REFRESH_TOKEN_PREFIX,
  type Jwks,
  type Principal,
  type Verifier,
} from "@gradiated/auth";

// The product API's adapter over @gradiated/auth (docs/AUTH_TOKENS.md §6.1):
// the library parses and verifies every bearer; this module maps its results
// onto the API's types. Route policy (users, services, delegation, scopes)
// stays here and in the routes.

export { ACCESS_TOKEN_PREFIX, API_KEY_PREFIX, REFRESH_TOKEN_PREFIX };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SERVICE_SUBJECT = /^service:[a-z][a-z0-9-]{0,62}$/;

export type Bearer =
  | { kind: "api_key"; value: string }
  | { kind: "access_token"; value: string }
  | { kind: "refresh_token" }
  | { kind: "unknown" };

// An Authorization header decides, even one this API does not recognise;
// x-api-key (or x-gradiated-api-key) is read only without one. A malformed or
// conflicting header is "unknown": the caller answers 401.
export const readBearer = (headers: Headers): Bearer | undefined => {
  const bearer = parseBearer(headers);
  switch (bearer.kind) {
    case "none":
      return undefined;
    case "access":
      return {
        kind: "access_token",
        value: `${ACCESS_TOKEN_PREFIX}${bearer.secret}`,
      };
    case "api_key":
      return { kind: "api_key", value: bearer.secret };
    case "refresh":
      return { kind: "refresh_token" };
    default:
      return { kind: "unknown" };
  }
};

export interface AccessTokenClaims {
  subject: string;
  // Required: every token names the client that obtained it.
  clientId: string;
  workspaceId: string | undefined;
  organizationId: string | undefined;
  scopes: string[];
  // RFC 8693: the service a member delegated to.
  actor: { sub: string } | undefined;
  tokenId: string | undefined;
  // Seconds since the epoch.
  issuedAt: number;
  expiresAt: number;
}

export interface UserPrincipal {
  userId: string;
  workspaceId: string;
  organizationId: string;
  clientId: string;
  scopes: string[];
}

export interface ServicePrincipal {
  service: string;
  clientId: string;
  scopes: string[];
}

export interface DelegatedPrincipal extends UserPrincipal {
  actor: string;
}

export class AccessTokenKeysUnavailable extends Error {}

export type VerifyAccessToken = (
  token: string,
  audience: string,
) => Promise<AccessTokenClaims | undefined>;

const claimsOf = (principal: Principal): AccessTokenClaims => ({
  subject: principal.sub,
  clientId: principal.clientId,
  workspaceId: principal.ws ?? undefined,
  organizationId: principal.org ?? undefined,
  scopes: principal.scopes,
  actor: principal.act ?? undefined,
  tokenId: principal.jti ?? undefined,
  issuedAt: principal.iat,
  expiresAt: principal.exp,
});

// One key cache for the issuer, and one library verifier per audience.
export const createAccessTokenVerifier = (options: {
  issuer: string;
  jwks: () => Promise<{ keys?: unknown }>;
  now?: () => number;
}): VerifyAccessToken => {
  // Read the clock on every call (the library would keep the Date.now it saw
  // first, which fake test clocks replace).
  const now = options.now ?? (() => Date.now());
  const keys = createJwksCache({
    source: async () => (await options.jwks()) as Jwks,
    now,
  });
  const verifiers = new Map<string, Verifier>();

  return async (token, audience) => {
    let verifier = verifiers.get(audience);
    if (!verifier) {
      verifier = createVerifier({
        issuer: options.issuer,
        audience,
        jwks: keys,
        now,
      });
      verifiers.set(audience, verifier);
    }

    try {
      return claimsOf(await verifier.verify(token));
    } catch (error) {
      if (!(error instanceof AuthError)) throw error;
      if (error.code === "keys_unavailable")
        throw new AccessTokenKeysUnavailable("No signing keys.", {
          cause: error,
        });

      return undefined;
    }
  };
};

const userOf = (claims: AccessTokenClaims): UserPrincipal | undefined =>
  UUID.test(claims.subject) &&
  claims.workspaceId !== undefined &&
  UUID.test(claims.workspaceId) &&
  claims.organizationId !== undefined &&
  UUID.test(claims.organizationId)
    ? {
        userId: claims.subject,
        workspaceId: claims.workspaceId,
        organizationId: claims.organizationId,
        clientId: claims.clientId,
        scopes: claims.scopes,
      }
    : undefined;

// A user acting through their own client: no `act`, and the audience's scope.
export const userPrincipal = (
  claims: AccessTokenClaims,
  scope: string,
): UserPrincipal | undefined =>
  claims.actor === undefined && claims.scopes.includes(scope)
    ? userOf(claims)
    : undefined;

export const servicePrincipal = (
  claims: AccessTokenClaims,
  scope?: string,
): ServicePrincipal | undefined =>
  claims.actor === undefined &&
  SERVICE_SUBJECT.test(claims.subject) &&
  claims.workspaceId === undefined &&
  claims.organizationId === undefined &&
  (scope === undefined || claims.scopes.includes(scope))
    ? {
        service: claims.subject,
        clientId: claims.clientId,
        scopes: claims.scopes,
      }
    : undefined;

// RFC 8693: a user's token exchanged by `actor` (the verifier refuses nesting).
export const delegatedPrincipal = (
  claims: AccessTokenClaims,
  actor: string,
  scope?: string,
): DelegatedPrincipal | undefined => {
  if (
    claims.actor?.sub !== actor ||
    (scope !== undefined && !claims.scopes.includes(scope))
  )
    return undefined;

  const user = userOf(claims);

  return user && { ...user, actor };
};
