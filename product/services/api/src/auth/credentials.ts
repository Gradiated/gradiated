import { createPublicKey, verify, type KeyObject } from "node:crypto";

// The only module that reads or verifies a bearer. It follows docs/AUTH_TOKENS.md
// §4 and is replaced wholesale by @gradiated/auth once that package is published.

export const ACCESS_TOKEN_PREFIX = "grada_";
export const REFRESH_TOKEN_PREFIX = "gradr_";
export const API_KEY_PREFIX = "grad_";

const MAX_LIFETIME_SECONDS = 600;
const SKEW_SECONDS = 60;
const MAX_TOKEN_BYTES = 8192;
const MAX_NESTING = 32;
const KID_REFETCH_MS = 30_000;
// A key removed from the JWKS stops verifying within this long.
const JWKS_REFRESH_MS = 10 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SERVICE_SUBJECT = /^service:[a-z][a-z0-9-]{0,62}$/;
const SEGMENT = /^[A-Za-z0-9_-]*$/;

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

interface Jwk {
  kty?: unknown;
  crv?: unknown;
  kid?: unknown;
  alg?: unknown;
}

// A UTF-16 surrogate without its pair (String#isWellFormed needs ES2024).
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const wellFormedString = (value: string) => !LONE_SURROGATE.test(value);

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Canonical unpadded base64url only: Buffer accepts non-zero trailing bits.
const bytesOf = (segment: string): Buffer | undefined => {
  if (!SEGMENT.test(segment)) return undefined;

  const bytes = Buffer.from(segment, "base64url");

  return bytes.toString("base64url") === segment ? bytes : undefined;
};

// Valid UTF-8 JSON (a BOM is not JSON), no lone surrogate, no non-finite
// number, and at most 32 levels of nesting (docs/AUTH_TOKENS.md §4 step 3).
const wellFormed = (value: unknown, depth: number): boolean => {
  if (typeof value === "string") return wellFormedString(value);
  if (typeof value === "number") return Number.isFinite(value);
  if (value === null || typeof value !== "object") return true;
  if (depth > MAX_NESTING) return false;

  return Object.entries(value).every(
    ([key, item]) => wellFormedString(key) && wellFormed(item, depth + 1),
  );
};

const decode = (segment: string): Record<string, unknown> | undefined => {
  const bytes = bytesOf(segment);
  if (!bytes?.length) return undefined;

  try {
    const value: unknown = JSON.parse(utf8.decode(bytes));

    return value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      wellFormed(value, 1)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

const MAX_NUMERIC_DATE = Number.MAX_SAFE_INTEGER;

const numericDate = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_NUMERIC_DATE;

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

  // The order of checks follows docs/AUTH_TOKENS.md §4 and the shared vectors.
  return async (token, audience) => {
    if (
      !token.startsWith(ACCESS_TOKEN_PREFIX) ||
      Buffer.byteLength(token) > MAX_TOKEN_BYTES
    )
      return undefined;

    const parts = token.slice(ACCESS_TOKEN_PREFIX.length).split(".");
    if (parts.length !== 3) return undefined;

    const [rawHeader, rawPayload, rawSignature] = parts as [
      string,
      string,
      string,
    ];
    const header = decode(rawHeader);
    const claims = decode(rawPayload);
    const signature = bytesOf(rawSignature);
    if (!header || !claims || !signature || "crit" in header) return undefined;

    if (
      header.alg !== "ES256" ||
      header.typ !== "at+jwt" ||
      typeof header.kid !== "string" ||
      !header.kid
    )
      return undefined;

    const key = await keyFor(header.kid);
    if (!key) return undefined;

    let valid = false;
    try {
      valid =
        signature.length === 64 &&
        verify(
          "sha256",
          Buffer.from(`${rawHeader}.${rawPayload}`),
          { key, dsaEncoding: "ieee-p1363" },
          signature,
        );
    } catch {
      valid = false;
    }
    if (!valid) return undefined;

    const seconds = Math.floor(now() / 1000);
    const { iss, aud, sub, iat, exp, nbf, ws, org, scope, act } = claims;
    const audienceOk =
      aud === audience ||
      (Array.isArray(aud) && aud.length === 1 && aud[0] === audience);
    if (
      iss !== options.issuer ||
      !audienceOk ||
      !numericDate(iat) ||
      !numericDate(exp) ||
      ("nbf" in claims && !numericDate(nbf)) ||
      exp + SKEW_SECONDS <= seconds ||
      iat - SKEW_SECONDS > seconds ||
      (numericDate(nbf) && nbf - SKEW_SECONDS > seconds) ||
      iat >= exp ||
      exp - iat > MAX_LIFETIME_SECONDS
    )
      return undefined;

    // The subject: a member of a workspace, or a service that names none.
    const user = typeof sub === "string" && UUID.test(sub);
    const service = typeof sub === "string" && SERVICE_SUBJECT.test(sub);
    if (
      !(user || service) ||
      (user &&
        !(
          typeof ws === "string" &&
          UUID.test(ws) &&
          typeof org === "string" &&
          UUID.test(org)
        )) ||
      (service && ("ws" in claims || "org" in claims)) ||
      (scope !== undefined && typeof scope !== "string") ||
      typeof claims.client_id !== "string" ||
      !claims.client_id
    )
      return undefined;

    // `act` names the service a member delegated to; never nested, never on a
    // service's own token.
    if (
      act !== undefined &&
      (service ||
        !act ||
        typeof act !== "object" ||
        Array.isArray(act) ||
        typeof Reflect.get(act, "sub") !== "string" ||
        !SERVICE_SUBJECT.test(Reflect.get(act, "sub") as string) ||
        Reflect.has(act, "act"))
    )
      return undefined;

    return {
      subject: sub as string,
      clientId: claims.client_id,
      workspaceId: optionalString(ws),
      organizationId: optionalString(org),
      scopes: typeof scope === "string" ? scope.split(" ").filter(Boolean) : [],
      actor:
        act === undefined
          ? undefined
          : { sub: Reflect.get(act as object, "sub") as string },
      tokenId: optionalString(claims.jti),
      issuedAt: iat,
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
