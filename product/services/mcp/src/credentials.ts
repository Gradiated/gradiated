import { CredentialIdentitySchema } from "@gradiated/contracts";
import { z } from "zod";

import type {
  ApiClient,
  Caller,
  InferenceAuthorization,
  Principal,
} from "./api-client.js";
import type { CredentialCache } from "./cache.js";
import type { McpMetrics } from "./metrics.js";

// Revoking a credential takes effect at the API on every tool call; the cache only names the workspace.
const IDENTITY_TTL_SECONDS = 300;
// An access token's member is re-checked at least this often (docs/AUTH_TOKENS.md
// §4 step 6), which also bounds reuse of the cached inference key below.
// Keyed on the token's text: MCP does not verify tokens itself, so a jti read
// from an unverified token must not select a cached identity.
const ACCESS_TOKEN_IDENTITY_TTL_SECONDS = 15;

// Bounds how long a cached key outlives a revoked OAuth token, and keeps it well before its own expiry.
const INFERENCE_KEY_TTL_SECONDS = 300;
const INFERENCE_KEY_MARGIN_MS = 60_000;

const InferenceKeySchema = z.object({
  secret: z.string(),
  expiresAt: z.number(),
});

export type Credentials = ReturnType<typeof createCredentials>;

export const createCredentials = (
  api: ApiClient,
  cache: CredentialCache,
  metrics?: McpMetrics,
) => {
  // Null when the credential is unknown; throws when the API cannot say.
  const authenticate = async (caller: Caller): Promise<Principal | null> => {
    const cached = CredentialIdentitySchema.safeParse(
      await cache.read("identity", caller.credential),
    );
    if (
      cached.success &&
      (!cached.data.expires_at ||
        Date.parse(cached.data.expires_at) > Date.now())
    ) {
      metrics?.authentication("accepted");
      return { caller, identity: cached.data };
    }

    let identity;
    try {
      identity = await api.authenticate(caller);
    } catch (error) {
      metrics?.authentication("error");
      throw error;
    }
    if (!identity) {
      metrics?.authentication("rejected");
      return null;
    }

    metrics?.authentication("accepted");
    // An access token's identity is cached no longer than the token lives.
    const ttl = identity.expires_at
      ? Math.min(
          ACCESS_TOKEN_IDENTITY_TTL_SECONDS,
          Math.floor((Date.parse(identity.expires_at) - Date.now()) / 1000),
        )
      : IDENTITY_TTL_SECONDS;
    if (ttl > 0)
      await cache.write("identity", caller.credential, identity, ttl);

    return { caller, identity };
  };

  // The gateway takes only API keys, so an OAuth connection calls models with a short-lived one.
  const inferenceAuthorization =
    ({ caller, identity }: Principal): InferenceAuthorization =>
    async (renew) => {
      if (identity.type === "api_key") return caller.credential;

      // One key per member, workspace and OAuth client: a client's overlapping
      // access tokens (refresh rollover) share it instead of rotating it away.
      const keyOwner = `${identity.user.id}:${identity.workspace_id}:${identity.client_id ?? ""}`;

      if (!renew) {
        const cached = InferenceKeySchema.safeParse(
          await cache.read("inference-key", keyOwner),
        );
        if (
          cached.success &&
          cached.data.expiresAt - Date.now() > INFERENCE_KEY_MARGIN_MS
        ) {
          metrics?.inferenceCredential("cached");
          return cached.data.secret;
        }
      }

      let key;
      try {
        key = await api.createInferenceKey(caller);
      } catch (error) {
        metrics?.inferenceCredential("failed");
        throw error;
      }

      metrics?.inferenceCredential("minted");
      await cache.write(
        "inference-key",
        keyOwner,
        key,
        Math.min(
          INFERENCE_KEY_TTL_SECONDS,
          (key.expiresAt - Date.now() - INFERENCE_KEY_MARGIN_MS) / 1000,
        ),
      );

      return key.secret;
    };

  return { authenticate, inferenceAuthorization };
};
