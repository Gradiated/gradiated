import { createPublicKey, verify, type KeyObject } from "node:crypto";

// The only module that reads or verifies a bearer. It follows docs/AUTH_TOKENS.md
// §4 and is replaced wholesale by @gradiated/auth once that package is published.

export const ACCESS_TOKEN_PREFIX = "grada_";
export const REFRESH_TOKEN_PREFIX = "gradr_";
export const API_KEY_PREFIX = "grad_";

const MAX_LIFETIME_SECONDS = 600;
const SKEW_SECONDS = 60;
const KID_REFETCH_MS = 30_000;
// A key removed from the JWKS stops verifying within this long.
const JWKS_REFRESH_MS = 10 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SERVICE_SUBJECT = /^service:[a-z][a-z0-9-]{0,62}$/;
const SEGMENT = /^[A-Za-z0-9_-]+$/;

export type Bearer =
  | { kind: "api_key"; value: string }
  | { kind: "access_token"; value: string }
  | { kind: "refresh_token" }
  | { kind: "unknown" };

const classify = (value: string): Bearer => {
  if (value.startsWith(REFRESH_TOKEN_PREFIX)) return { kind: "refresh_token" };
  if (value.startsWith(ACCESS_TOKEN_PREFIX))
    return { kind: "access_token", value };
  if (value.startsWith(API_KEY_PREFIX)) return { kind: "api_key", value };

  return { kind: "unknown" };
};

// An Authorization header decides, even one this API does not recognise;
// x-api-key is read only without one.
export const readBearer = (headers: Headers): Bearer | undefined => {
  const authorization = headers.get("authorization");
  if (authorization !== null) {
    const match = authorization.match(/^Bearer\s+(\S+)$/i);

    return match?.[1] ? classify(match[1]) : { kind: "unknown" };
  }

  const apiKey = headers.get("x-api-key")?.trim();

  return apiKey ? classify(apiKey) : undefined;
};

export interface AccessTokenClaims {
  subject: string;
  clientId: string | undefined;
  workspaceId: string | undefined;
  organizationId: string | undefined;
  scopes: string[];
  actor: unknown;
  tokenId: string | undefined;
  // Seconds since the epoch.
  expiresAt: number;
}

export interface UserPrincipal {
  userId: string;
  workspaceId: string;
  organizationId: string;
  clientId: string | undefined;
  scopes: string[];
}

export interface ServicePrincipal {
  service: string;
  clientId: string | undefined;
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

interface Jwk {
  kty?: unknown;
  crv?: unknown;
  kid?: unknown;
  alg?: unknown;
}

const decode = (segment: string): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(
      Buffer.from(segment, "base64url").toString("utf8"),
    );

    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value);

const optionalString = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;

const keysOf = (jwks: { keys?: unknown }) => {
  const keys = new Map<string, KeyObject>();
  for (const jwk of Array.isArray(jwks.keys) ? (jwks.keys as Jwk[]) : []) {
    if (
      typeof jwk.kid !== "string" ||
      jwk.kty !== "EC" ||
      jwk.crv !== "P-256" ||
      (jwk.alg !== undefined && jwk.alg !== "ES256")
    )
      continue;

    try {
      keys.set(jwk.kid, createPublicKey({ key: jwk as never, format: "jwk" }));
    } catch {
      continue;
    }
  }

  return keys;
};

export const createAccessTokenVerifier = (options: {
  issuer: string;
  jwks: () => Promise<{ keys?: unknown }>;
  now?: () => number;
}): VerifyAccessToken => {
  const now = options.now ?? (() => Date.now());
  let keys: Map<string, KeyObject> | undefined;
  let fetchedAt = -Infinity;
  let attemptedAt = -Infinity;
  let inFlight: Promise<void> | undefined;

  const refresh = () => {
    attemptedAt = now();
    inFlight ??= options
      .jwks()
      .then((jwks) => {
        keys = keysOf(jwks);
        fetchedAt = now();
      })
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  };

  const keyFor = async (kid: string) => {
    // After a failed fetch, retry at most every 30 s whatever callers send.
    const due = now() - fetchedAt >= JWKS_REFRESH_MS || !keys?.has(kid);
    if (!keys || (due && now() - attemptedAt >= KID_REFETCH_MS)) {
      try {
        await refresh();
      } catch (error) {
        if (!keys)
          throw new AccessTokenKeysUnavailable("No signing keys.", {
            cause: error,
          });
      }
    }

    return keys?.get(kid);
  };

  return async (token, audience) => {
    if (!token.startsWith(ACCESS_TOKEN_PREFIX)) return undefined;

    const parts = token.slice(ACCESS_TOKEN_PREFIX.length).split(".");
    if (parts.length !== 3 || !parts.every((part) => SEGMENT.test(part)))
      return undefined;

    const [rawHeader, rawPayload, rawSignature] = parts as [
      string,
      string,
      string,
    ];
    const header = decode(rawHeader);
    if (
      header?.alg !== "ES256" ||
      header.typ !== "at+jwt" ||
      typeof header.kid !== "string"
    )
      return undefined;

    const key = await keyFor(header.kid);
    if (!key) return undefined;

    let valid = false;
    try {
      valid = verify(
        "sha256",
        Buffer.from(`${rawHeader}.${rawPayload}`),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(rawSignature, "base64url"),
      );
    } catch {
      valid = false;
    }
    if (!valid) return undefined;

    const claims = decode(rawPayload);
    if (!claims) return undefined;

    const seconds = Math.floor(now() / 1000);
    const { iss, aud, sub, iat, exp } = claims;
    const audienceOk =
      aud === audience ||
      (Array.isArray(aud) && aud.length === 1 && aud[0] === audience);
    if (
      iss !== options.issuer ||
      !audienceOk ||
      typeof sub !== "string" ||
      !sub ||
      !integer(iat) ||
      !integer(exp) ||
      exp <= iat ||
      exp - iat > MAX_LIFETIME_SECONDS ||
      iat > seconds + SKEW_SECONDS ||
      exp + SKEW_SECONDS <= seconds
    )
      return undefined;

    return {
      subject: sub,
      clientId: optionalString(claims.client_id),
      workspaceId: optionalString(claims.ws),
      organizationId: optionalString(claims.org),
      scopes:
        typeof claims.scope === "string"
          ? claims.scope.split(" ").filter(Boolean)
          : [],
      actor: claims.act,
      tokenId: optionalString(claims.jti),
      expiresAt: exp,
    };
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

// RFC 8693: a user's token exchanged by `actor`; nested delegation is refused.
export const delegatedPrincipal = (
  claims: AccessTokenClaims,
  actor: string,
  scope?: string,
): DelegatedPrincipal | undefined => {
  const act = claims.actor;
  if (
    !act ||
    typeof act !== "object" ||
    Array.isArray(act) ||
    Reflect.get(act, "sub") !== actor ||
    Reflect.has(act, "act") ||
    (scope !== undefined && !claims.scopes.includes(scope))
  )
    return undefined;

  const user = userOf(claims);

  return user && { ...user, actor };
};
