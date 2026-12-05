import { createPublicKey, verify, type KeyObject } from "node:crypto";

import type { OAuthClientAuthenticationStrategy } from "@better-auth/oauth-provider";
import { APIError } from "better-auth/api";
import { z } from "@hono/zod-openapi";

import { isInCluster } from "./in-cluster.js";

// docs/AUTH_TOKENS.md §5: a service authenticates to the token endpoint with its
// Kubernetes projected service-account token, verified against the cluster's
// OIDC issuer. The kubelet rotates the token; it is reused until then, so no
// single-use jti is enforced. Audience, issuer, lifetime and the pod binding
// bound it instead, and it is accepted only on requests from the in-cluster
// listener: a leaked token cannot mint service tokens from the internet.
export const SERVICE_ACCOUNT_AUTH_METHOD = "kubernetes_service_account";
export const SERVICE_ACCOUNT_ASSERTION_TYPE =
  "urn:gradiated:params:oauth:client-assertion-type:kubernetes-service-account";

const MAX_LIFETIME_SECONDS = 3600;
const SKEW_SECONDS = 60;
const JWKS_REFRESH_MS = 10 * 60_000;
const KID_REFETCH_MS = 30_000;
const SEGMENT = /^[A-Za-z0-9_-]+$/;

// Namespaces are DNS labels; service-account names are DNS subdomains.
const DNS_LABEL = "[a-z0-9](?:[-a-z0-9]{0,61}[a-z0-9])?";
const DNS_SUBDOMAIN = `${DNS_LABEL}(?:\\.${DNS_LABEL})*`;

export const ServiceAccountClientsSchema = z.record(
  z
    .string()
    .regex(new RegExp(`^system:serviceaccount:${DNS_LABEL}:${DNS_SUBDOMAIN}$`))
    .refine((subject) => (subject.split(":").at(-1)?.length ?? 0) <= 253),
  z.string().regex(/^service:[a-z][a-z0-9-]{0,62}$/),
);

export interface ServiceAccountConfiguration {
  issuer: string;
  jwksUrl: string;
  // Service-account subject → OAuth client ID.
  clients: Record<string, string>;
}

const invalidClient = (description: string) =>
  new APIError("UNAUTHORIZED", {
    error: "invalid_client",
    error_description: description,
  });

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

const rsaKeys = (jwks: unknown) => {
  const keys = new Map<string, KeyObject>();
  const entries = (jwks as { keys?: unknown } | null)?.keys;
  for (const jwk of Array.isArray(entries) ? entries : []) {
    if (!jwk || typeof jwk !== "object") continue;

    const kid: unknown = Reflect.get(jwk, "kid");
    if (typeof kid !== "string" || Reflect.get(jwk, "kty") !== "RSA") continue;

    try {
      keys.set(kid, createPublicKey({ key: jwk as never, format: "jwk" }));
    } catch {
      continue;
    }
  }

  return keys;
};

export const createServiceAccountStrategy = (
  configuration: ServiceAccountConfiguration,
  options: { fetchImpl?: typeof fetch; now?: () => number } = {},
): OAuthClientAuthenticationStrategy => {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  let keys: Map<string, KeyObject> | undefined;
  let fetchedAt = -Infinity;
  let attemptedAt = -Infinity;
  let inFlight: Promise<void> | undefined;

  const refresh = () => {
    attemptedAt = now();
    inFlight ??= fetchFn(configuration.jwksUrl, {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`The cluster JWKS answered ${response.status}.`);

        const received = rsaKeys(await response.json());
        if (!received.size)
          throw new Error("The cluster JWKS has no usable RSA keys.");

        keys = received;
        fetchedAt = now();
      })
      .finally(() => {
        inFlight = undefined;
      });

    return inFlight;
  };

  const keyFor = async (kid: string) => {
    // After a failed fetch, retry at most every 30 s whatever callers send.
    const due = !keys || now() - fetchedAt >= JWKS_REFRESH_MS || !keys.has(kid);
    if (due && inFlight) await inFlight.catch(() => undefined);
    else if (due && now() - attemptedAt >= KID_REFETCH_MS)
      await refresh().catch(() => undefined);
    if (!keys)
      throw new APIError("SERVICE_UNAVAILABLE", {
        error: "temporarily_unavailable",
        error_description: "The cluster's signing keys are unavailable.",
      });

    return keys.get(kid);
  };

  return {
    assertionTypes: [SERVICE_ACCOUNT_ASSERTION_TYPE],
    authenticate: async ({ ctx, assertion, clientId, expectedAudience }) => {
      if (!isInCluster(ctx?.request?.headers ?? ctx?.headers))
        throw invalidClient(
          "A service-account assertion is accepted only inside the cluster.",
        );

      const parts = assertion.split(".");
      if (parts.length !== 3 || !parts.every((part) => SEGMENT.test(part)))
        throw invalidClient("The service-account token is malformed.");

      const [rawHeader, rawPayload, rawSignature] = parts as [
        string,
        string,
        string,
      ];
      const header = decode(rawHeader);
      if (header?.alg !== "RS256" || typeof header.kid !== "string")
        throw invalidClient(
          "The service-account token must be RS256 with a kid.",
        );

      const key = await keyFor(header.kid);
      let valid = false;
      try {
        valid =
          key !== undefined &&
          verify(
            "RSA-SHA256",
            Buffer.from(`${rawHeader}.${rawPayload}`),
            key,
            Buffer.from(rawSignature, "base64url"),
          );
      } catch {
        valid = false;
      }
      if (!valid)
        throw invalidClient(
          "The service-account token's signature is invalid.",
        );

      const claims = decode(rawPayload) ?? {};
      const seconds = Math.floor(now() / 1000);
      const { iss, aud, sub, exp, iat, nbf } = claims;
      const audiences = Array.isArray(aud) ? aud : [aud];
      if (
        iss !== configuration.issuer ||
        !expectedAudience ||
        !audiences.includes(expectedAudience) ||
        typeof exp !== "number" ||
        typeof iat !== "number" ||
        typeof nbf !== "number" ||
        nbf > seconds + SKEW_SECONDS ||
        exp <= iat ||
        exp - iat > MAX_LIFETIME_SECONDS ||
        exp + SKEW_SECONDS <= seconds ||
        iat > seconds + SKEW_SECONDS
      )
        throw invalidClient(
          "The service-account token is expired, too long-lived, or for another issuer or audience.",
        );

      const mapped =
        typeof sub === "string" ? configuration.clients[sub] : undefined;
      if (!mapped)
        throw invalidClient("This service account is not an OAuth client.");

      // A projected token is bound to its pod; a legacy secret-based token
      // (no exp, no pod) never gets here, and neither does one for another pod's account.
      const bound = claims["kubernetes.io"] as
        | {
            namespace?: unknown;
            pod?: { name?: unknown };
            serviceaccount?: { name?: unknown };
          }
        | undefined;
      if (
        typeof bound?.pod?.name !== "string" ||
        !bound.pod.name ||
        sub !==
          `system:serviceaccount:${String(bound.namespace)}:${String(bound.serviceaccount?.name)}`
      )
        throw invalidClient("The service-account token is not bound to a pod.");

      if (clientId && clientId !== mapped)
        throw invalidClient("client_id does not match the service account.");

      return { clientId: mapped };
    },
  };
};
