# Auth tokens: one standard for users, services and grad

Status: design for sign-off. Nothing here is implemented yet. It replaces the
per-route credentials between the product API, grad-server and the inference
gateway with OAuth 2.0 access and refresh tokens issued by the product API.

## Decisions

| Decision | Choice |
| --- | --- |
| Issuer | The product API only, with the better-auth `jwt()` keys it already publishes at `/api/auth/jwks`. |
| Access token | `grada_` + an ES256 JWT (RFC 9068 `typ: at+jwt`), at most 10 minutes. |
| Refresh token | `gradr_` + an opaque value, rotating, revocable per grant, 30 days. |
| Machine credential | `grad_` API keys stay, unchanged. |
| Audiences | `training` (grad-server), `inference` (gateway), `api` (product public API, MCP), `cloud-internal` (product internal routes). |
| Delegation | RFC 8693 token exchange: grad-server swaps a user's access token for one with `act: {sub: "service:grad"}`. |
| Service with no user | A client-credentials grant with narrow scopes. |
| Service client authentication | `private_key_jwt` (RFC 7523) with the service's Kubernetes projected service-account token as the assertion; no stored secret. |
| Retired | `CLOUD_SERVICE_TOKEN` / `TRAINING_INTERNAL_TOKEN`, grad's gateway credential, `grado_`, hidden per-client inference keys. |

## 1. Credentials today

| Credential | Issued by | Verified by | Lifetime | Revocation | Used for |
| --- | --- | --- | --- | --- | --- |
| `grad_` API key | Product API, `grad_` + 32 random bytes base64url ([`api-key-secret.ts`](../product/packages/control/src/workspaces/api-key-secret.ts)) | Product API by SHA-256 digest ([`workspaces/service.ts:193`](../product/packages/control/src/workspaces/service.ts), [`store.ts:76`](../product/packages/control/src/workspaces/store.ts)); grad-server through the read-only view `auth_principals_v1` ([`0038_auth_principals_v1.sql`](../product/packages/control/migrations/0038_auth_principals_v1.sql)) with a 5 s cache; gateway and proxy from `api_keys` with a 15 s cache ([§1.1](#11-inference-path)) | Optional expiry set by the creator | Revoke in the console; the API sees it at once, grad-server within 5 s | Inference, workspace routes under `/api/v1/workspaces/{ws}` acting as the creator ([`workspace-credential.ts`](../product/services/api/src/auth/workspace-credential.ts)), MCP, all grad training routes |
| Hidden inference key | Product API: `POST /api/v1/credentials/current/inference-keys` and the playground ([`service.ts:335`](../product/packages/control/src/workspaces/service.ts)) | As `grad_` keys | 1 hour | Each call **replaces** the member's key for that OAuth client, so concurrent processes revoke each other | MCP and playground inference |
| `grado_` OAuth access token | better-auth `oauthProvider`, opaque, `prefix.opaqueAccessToken` ([`auth/oauth.ts:91`](../product/services/api/src/auth/oauth.ts)) | Product API: hashed lookup in `oauth_access_tokens` ([`store.ts:100`](../product/packages/control/src/workspaces/store.ts)). The MCP service forwards it unchanged ([`mcp/src/api-client.ts:111`](../product/services/mcp/src/api-client.ts)) | 1 hour (`accessTokenExpiresIn`) | Row revocation; refresh-token revoke | MCP clients (scope `mcp`), confined to the consented workspace |
| better-auth refresh token (auth-code flow) | better-auth `oauthProvider`, unprefixed, stored hashed | better-auth token endpoint | 30 days (`refreshTokenExpiresIn`), rotated on use | `/api/auth/oauth2/revoke`; a replay deletes every refresh token of that (client, user) | Refreshing `grado_` and training tokens |
| `gradr_` device refresh token | Product API's own device flow ([`oauth/service.ts:22`](../product/packages/control/src/oauth/service.ts)) | Product token wrapper ([`oauth-token-exchange.ts`](../product/services/api/src/routes/oauth-token-exchange.ts)) | 30 days, rotated on use with family revocation ([`oauth/store.ts:534`](../product/packages/control/src/oauth/store.ts)) | Revoke endpoint or family revocation | `grad login --device` |
| Training JWT (`grad login`) | Product API wrapper: it takes better-auth's opaque token and signs a JWT instead (`signTrainingToken`, [`training-tokens.ts:59`](../product/services/api/src/auth/training-tokens.ts)) | grad-server, locally against the JWKS ([`server/api/src/cloud/jwt.ts`](https://github.com/Gradiated/grad/blob/main/server/api/src/cloud/jwt.ts)) | 10 minutes; ES256; claims `sub=user:<id>`, `org`, `ws`, `role`, `jti`, `aud=training` | None per token; the refresh token is revocable | CLI, SDKs, console calls to grad. The product API refuses it (`bearerCredential` reads only `grad_` and `grado_`) |
| Service JWT (API → grad) | Product API, `signServiceToken` ([`training-tokens.ts:87`](../product/services/api/src/auth/training-tokens.ts)) | grad-server internal-cloud routes; `sub` must be `service:<name>`, `ws` must match the path ([`routes/internal-cloud.ts`](https://github.com/Gradiated/grad/blob/main/server/api/src/routes/internal-cloud.ts)) | 5 minutes, `aud=training`, `scopes` ⊂ `SERVICE_TOKEN_SCOPES` (`artifacts:pin`, `integrations:usage`, `integrations:rotated`, `workspaces:admin`) | None | Artifact resolve and pin for publish ([`server.ts:236`](../product/services/api/src/server.ts)), integration callbacks ([`server.ts:259`](../product/services/api/src/server.ts)) |
| `CLOUD_SERVICE_TOKEN` / `TRAINING_INTERNAL_TOKEN` | Terraform, 64 random characters (`modules/training/internal-token.tf` in Gradiated/infrastructure) | Product API private listener, port 3005, SHA-256 constant-time compare with a `_PREVIOUS` slot ([`training-internal.ts:39`](../product/services/api/src/training-internal.ts)) | Until rotated by hand | Rotate the secret and restart both sides | grad-server → product: billing check, usage events, prices, workspace integrations. Any holder can act for **every** workspace |
| grad's gateway credential + `X-Gradiated-Workspace` | Configured as `GRAD_CLOUD_GATEWAY_TOKEN` in grad-server | Nothing on `main`; the unmerged gateway branch `grad-int/inf-3-eval` ([§1.1](#11-inference-path)) | Static | Rotate by hand | Eval inference in the eval lane ([`cloud/gateway.ts`](https://github.com/Gradiated/grad/blob/main/server/api/src/cloud/gateway.ts)). **Not enabled in prod**: grad's prod values leave `cloud.gatewayUrl` empty, so `POST /v1/evals` answers 501 |
| Console session cookie | better-auth sessions (defaults, not overridden in [`auth/service.ts:130`](../product/services/api/src/auth/service.ts)) | Product API (`auth.resolveSession`, [`app.ts:172`](../product/services/api/src/app.ts)) | better-auth default (7 days, extended on use) | Sign-out, session deletion, staff impersonation end | Console and all `/api/v1` management routes |

Out of scope: grad's own worker credentials (static trainer keys, Kubernetes
TokenReview, `gradwt_` lease tokens), which never leave the training cluster.

Gaps found while taking the inventory:

- grad-server calls `GET /api/internal/v1/training/eval-versions`
  (`cloud/gateway.ts:101`) and `POST /api/internal/v1/training/traces:pull`
  (`cloud/traces.ts:31`). Neither route exists in the product API: a search of
  `product/services/api/src` finds no handler. Evals are off in prod and
  `GRAD_CLOUD_TRACES_ENABLED` defaults to false, so nothing fails today.
- grad-server's JWT verifier bounds lifetime as `exp - now` (`cloud/jwt.ts`,
  the `maxLifetime` check), so an over-long token is accepted in its last
  `maxLifetime` seconds; it also accepts EdDSA and RS256 as well as ES256.
- `bearerCredential` falls back to `x-api-key` when `Authorization` carries a
  bearer it does not recognise ([`workspace-credential.ts:19`](../product/services/api/src/auth/workspace-credential.ts)).
- grad-server trusts a training JWT's `role` for its full 10 minutes; it does
  not re-check membership per request (`principalOfClaims` in `cloud/auth.ts`).
- grad-server redacts `grad_[0-9a-f]{48}` (grad's self-hosted key shape); a
  Cloud key is `grad_` + 43 base64url characters and is only masked when it
  appears behind `Bearer` or in an `authorization`/`x-api-key` field
  (`telemetry/log.ts`).

### 1.1 Inference path

Public inference goes ALB → proxy → gateway
([`proxy/README.md`](../product/services/proxy/README.md)). On `main` both accept
only `grad_` keys:

- The gateway reads `x-gradiated-api-key`, `Authorization: Bearer` and
  `x-api-key`, requires the `grad_` shape, and refuses conflicting values
  ([`gateway/src/auth.rs:15-111`](../product/services/gateway/src/auth.rs)).
  It looks up the SHA-256 digest in Valkey (`credential:{digest}`), then in
  the `api_keys` table ([`postgres_reader.rs:96`](../product/services/gateway/src/postgres_reader.rs)),
  caching records for `GATEWAY_RECORD_CACHE_TTL_SECONDS` (default 15 s), which
  bounds how long a revoked key, suspended organization or archived workspace
  is still served ([`config.rs:283`](../product/services/gateway/src/config.rs)).
  Unknown digests are not cached.
- The result is `AuthenticatedIdentity { api_key_id, organization_id,
  workspace_id }` ([`auth.rs:19`](../product/services/gateway/src/auth.rs)).
  Admission and concurrency are per organization in Valkey
  ([`admit_generation_v1.lua`](../product/services/gateway/src/scripts/admit_generation_v1.lua));
  there are no lanes and no per-key limits on `main`. Usage events require
  `api_key_id` ([`generation.rs:445`](../product/services/gateway/src/generation.rs)).
- `/v1/systemone` (`select()`, `decide()`) takes the same path as chat
  completions ([`http.rs:121`](../product/services/gateway/src/http.rs)).
- The proxy refuses a bearer that is neither `grad_` nor a known provider key
  when relaying is on, and strips it otherwise
  ([`proxy/src/credentials.rs:108`](../product/services/proxy/src/credentials.rs),
  [`upstream.rs:393`](../product/services/proxy/src/upstream.rs)). Any new
  bearer type needs a proxy change as well as a gateway change.
- grad's eval credential has no gateway counterpart on `main`. The unmerged
  branch `grad-int/inf-3-eval` adds `GATEWAY_EVAL_SERVICE_TOKENS` (static
  tokens, SHA-256 compared), requires `X-Gradiated-Source: eval` and a UUID
  `X-Gradiated-Workspace`, checks that the workspace's organization is a
  customer and active, and admits into per-workspace eval limits with
  `api_key_id = nil`. Like grad's side, it is a static shared secret.
- Neither the gateway nor the proxy has a JWT or ECDSA crate; `aws-lc-rs` is
  already in the tree through rustls.

## 2. The standard

OAuth 2.0 with the product API as the only authorization server.

- **Access tokens** are JWTs signed ES256 by the product API with the keys of
  its better-auth `jwt()` plugin ([`trainingJwt`, `training-tokens.ts:46`](../product/services/api/src/auth/training-tokens.ts):
  ES256, 90-day rotation), published at `/api/auth/jwks`. Nobody else signs
  access tokens. Lifetime ≤ 10 minutes.
- **Refresh tokens** are opaque, stored as SHA-256 hashes, rotated on every use
  with reuse detection (a replayed refresh token revokes its family), revocable
  per grant, 30 days. The device flow's `gradr_` store
  ([`oauth/store.ts`](../product/packages/control/src/oauth/store.ts)) already
  has these properties and becomes the one refresh-token store.
- **One token endpoint**, `/api/auth/oauth2/token`, for every client: the CLI
  (`grad login`, auth code + PKCE or device flow), the SDKs, MCP clients and
  third-party OAuth apps. Each request names its audience with an RFC 8707
  `resource`, as the wrapper already does for training and MCP
  ([`oauth-token-exchange.ts`](../product/services/api/src/routes/oauth-token-exchange.ts)).
  A refresh may name a different `resource` within the grant's consent, so one
  login yields training, inference and API tokens.
- **`grad_` API keys** stay as the long-lived machine credential, verified as
  today. They are never exchanged for JWTs.

| `resource` | `aud` | Verifier | Granted to |
| --- | --- | --- | --- |
| `https://api.gradiated.com` (today's `BETTER_AUTH_URL`) | `training` | grad-server | User clients (scope `training`) |
| `https://api.gradiated.com/inference` | `inference` | Gateway (and proxy) | User clients (scope `inference`); grad-server for evals |
| `https://mcp.gradiated.com/mcp` (today's `MCP_RESOURCE_URL`) | `api` | Product API public routes | MCP and third-party apps (scope `mcp`) |
| `https://api.gradiated.com/internal` | `cloud-internal` | Product API internal routes | Services only, never user clients |

## 3. Prefixes

| Prefix | Credential | Notes |
| --- | --- | --- |
| `grad_` | API key | Unchanged. |
| `grada_` | Access token | `grada_` + the compact JWT. |
| `gradr_` | Refresh token | Already the device-flow refresh prefix; extended to every grant. |
| `grado_` | Legacy opaque MCP access token | Accepted until the last one expires (1 hour after step (e) ships), then removed. |

**Issuing and reading prefixed tokens with better-auth.** Checked against the
installed `@better-auth/oauth-provider` 1.7.7:

- **Refresh tokens: a supported option exists, but we should not use it.**
  `prefix.refreshToken` prefixes on issue and strips on refresh, introspection
  and revoke (`encodeRefreshToken`/`decodeRefreshToken` in the provider's
  `dist/introspect-*.mjs`). Three problems:
  - `gradr_` already names our device-flow refresh tokens, and the wrapper
    routes on that prefix ([`oauth-token-exchange.ts`](../product/services/api/src/routes/oauth-token-exchange.ts),
    refresh and revoke branches);
  - once set, every refresh token without the prefix is rejected, which is
    every better-auth refresh token issued so far;
  - better-auth's reuse detection (`invalidateRefreshFamily`) deletes all
    refresh tokens of a (client, user) pair, not one grant.

  **Instead, the wrapper makes our `gradr_` store the only refresh-token
  store.** On an authorization-code grant it already takes better-auth's
  opaque access token (`takeBetterAuthOpaqueToken`); it also revokes
  better-auth's refresh token and returns a `gradr_` token from our store,
  which rotates per grant family. A legacy unprefixed better-auth refresh
  token is forwarded to better-auth once more and its result is converted the
  same way, so every client moves to `gradr_` at its next refresh, within 30
  days.
- **Access tokens: no hook.** With `disableJwtPlugin: false` and a `resource`,
  the provider signs a JWT (`createJwtAccessToken`, RFC 9068 `typ`) but
  returns it raw; there is no `generateAccessToken` or JWT prefix option, and
  its validators, introspection, revoke and `/userinfo` would not strip a
  prefix. Turning the JWT plugin on also changes the default client-secret
  storage. **The wrapper adds `grada_`**: it already replaces better-auth's
  opaque token with a JWT it signs (`signTrainingToken` through
  `auth.api.signJWT`) for the training resource; it does the same for every
  resource and prefixes the result. `disableJwtPlugin` stays `true`. The
  wrapper strips `grada_` before forwarding `/oauth2/revoke`,
  `/oauth2/introspect` and `/oauth2/userinfo`, and answers revoke of an access
  token by revoking its grant's refresh family.
- **Token exchange and client credentials.** better-auth 1.7.7 has no RFC 8693
  grant; extension grants (`extendOAuthProvider`) exist but their
  `issueTokens` has no prefix or `act` support. `client_credentials` exists
  but is off (`grantTypes`, [`auth/oauth.ts:89`](../product/services/api/src/auth/oauth.ts))
  and works on better-auth's client table. Both grants are therefore
  implemented in the wrapper, like the device flow, against a small static
  registry of service clients.
- Key rotation: the `jwt()` plugin rotates every 90 days and, by default,
  keeps a rotated key in the JWKS for a 30-day grace period, longer than any
  access token lives.

**Verifiers** strip `grada_` and verify the rest as a JWT. A `gradr_` token
presented as a bearer is rejected with 401 `invalid_token` and the detail
"refresh tokens are not bearer credentials", before any lookup. A bare JWT
(today's training token) is accepted by grad-server only until step (a) has
been live for one refresh-token lifetime plus 10 minutes.

**Log redaction.** Every service masks `grad_…`, `grada_…`, `gradr_…`,
`grado_…` and bare JWTs, wherever they appear, not only behind `Bearer`:

- product API (`logging.ts`), proxy and gateway (`tracing` field filters and
  request diagnostics), grad-server (`telemetry/log.ts`, whose `grad_` pattern
  must also match the Cloud key shape), MCP service, and the SDKs' and CLI's
  debug output.
- Shared regexes: `\bgrad[aro]?_[A-Za-z0-9._-]{20,}` plus the existing JWT
  pattern.

**GitHub secret scanning.** Register `grad_`, `gradr_` and `grada_` with the
GitHub secret scanning partner program:

- an endpoint `POST /api/v1/secret-scanning/alerts` that verifies GitHub's
  signature against its published keys, revokes a matching `grad_` key or
  `gradr_` family, and records `grada_` hits (they expire within 10 minutes);
- one regex per prefix: `grad_[A-Za-z0-9_-]{43}`,
  `gradr_[A-Za-z0-9_-]{43}`, `grada_eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`.

Distinct prefixes are what make the scanning precise; that is the main reason
for them.

## 4. Claims

```json
{
  "iss": "https://api.gradiated.com",
  "aud": "training",
  "sub": "user:0198ae5a-2529-7c1a-801b-dc9d5f876a95",
  "act": { "sub": "service:grad" },
  "org": "0198ae5a-2529-7c1a-801b-dc9d5f876a93",
  "ws": "0198ae5a-2529-7c1a-801b-dc9d5f876a94",
  "scope": "models:deploy",
  "client_id": "grad-cli",
  "iat": 1764849000,
  "exp": 1764849600,
  "jti": "0198ae5a-2529-7c1a-801b-dc9d5f876a97"
}
```

| Claim | Rule |
| --- | --- |
| `iss` | `https://api.gradiated.com` (`BETTER_AUTH_URL`), exact match. |
| `aud` | One string from §2. A verifier accepts only its own. |
| `sub` | `user:<uuid>` or `service:<name>` (`[a-z][a-z0-9-]{0,62}`). |
| `act` | Present only on delegated tokens (RFC 8693 §4.1): `{"sub": "service:grad"}`. Nested `act` is refused. |
| `org`, `ws` | UUIDs. Required on user and delegated tokens; on a service token only when it acts in one workspace. |
| `scope` | Space-separated (RFC 9068). Today's values stay (`training`, `mcp`) plus `inference`, `models:deploy`, `billing:check`, `billing:usage`, `billing:prices`, `integrations:resolve`, and the existing service scopes. |
| `client_id` | The OAuth client, for audit and rate limits. |
| `iat`, `exp` | Required integers; `exp - iat` ≤ 600. |
| `jti` | UUID, for audit; not tracked for replay. |

`role` is dropped. Verifiers read the role with the membership check below, so
a demoted admin loses admin rights at the next request, not 10 minutes later.

**Validation every verifier applies**, in one shared module per language:

1. Bearer from `Authorization` first; `x-api-key` only when there is no
   `Authorization` header (the PR #202 finding).
2. Prefix: `grad_` → API key path; `grada_` → JWT path; `gradr_` → 401;
   `grado_` → legacy lookup (product API only) until step (e).
3. Header: `alg` exactly `ES256`, `typ` exactly `at+jwt`, `kid` present. The
   `typ` check keeps other JWTs signed by the same keys (ID tokens, today's
   service tokens during migration) from passing as access tokens.
4. Signature against the JWKS: fetched at start, refreshed every 10 minutes in
   the background, refetched on an unknown `kid` at most every 30 s, the last
   good set kept on failure, 503 when none was ever fetched. This is grad's
   existing verifier (`cloud/jwt.ts`) with the algorithm list cut to ES256.
5. `iss` and `aud` exact; `exp` with 60 s skew; `iat` not more than 60 s in the
   future; `exp - iat` ≤ 600 (the PR #202 finding; never `exp - now`).
6. Per request: the user is an active member of `ws`, the organization is
   active, the workspace is not archived, and the role allows the action. An
   access token cannot be revoked by itself; this check is what revokes it.
   Cache the answer at most 5 s, as grad's API-key view does.
7. On a delegated token, authorize the intersection: the user's role and the
   token's `scope`, and the route must accept `act.sub`.

## 5. How each caller gets a token

**User clients** (CLI, SDKs, MCP, third-party apps). Auth code + PKCE, or the
device flow, with `resource` and `offline_access`. The response carries a
`grada_` access token for that resource and a `gradr_` refresh token. To call
another audience, the client refreshes with that `resource`. Clients that
share a refresh token across processes (the SDKs read the CLI's config file)
must refresh under the config-file lock and re-read the file after taking it,
as the Python, TypeScript and Go SDKs already do
(`sdks/python/grad/_transport.py:226`).

**grad-server acting for a user** (deploy, identity). RFC 8693 token exchange
at the token endpoint:

```
grant_type=urn:ietf:params:oauth:grant-type:token-exchange
subject_token=<the user's grada_ token, aud=training>
subject_token_type=urn:ietf:params:oauth:token-type:access_token
resource=https://api.gradiated.com/internal
scope=models:deploy
client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
client_assertion=<grad-server's projected service-account token>
```

The product API verifies the subject token by the rules of §4, checks that
the client may request that scope for that audience, and returns a `grada_`
token with the user's `sub`, `org` and `ws`, `act: {sub: "service:grad"}`,
`aud: cloud-internal` and a lifetime no longer than the subject token's
remaining life or 5 minutes.

**A service with no user** (billing, prices, integrations, evals).
`grant_type=client_credentials` with the same client assertion, `resource`
and a scope list; for workspace-bound work, an extra `ws` parameter (the
issued token carries it). The client's registration lists the scopes and
audiences it may receive; tokens are cached until a minute before `exp`.

Both grants are new code in the token wrapper (see §3); better-auth 1.7.7 has
no RFC 8693 support.

**Service client authentication.** Each service is a confidential OAuth client
(`grad-server`, `inference`) that authenticates with `private_key_jwt`,
using its Kubernetes **projected service-account token** as the assertion:

- the pod mounts a token with `audience: https://api.gradiated.com/api/auth/oauth2/token`
  and `expirationSeconds: 3600`; the kubelet rotates it;
- the product API verifies it against the EKS cluster's OIDC issuer JWKS and
  maps `sub` (`system:serviceaccount:training:grad-server-api`) to the client;
- no secret is stored, and there is nothing to rotate by hand. Revoking a
  client is a registration change.

This replaces `CLOUD_SERVICE_TOKEN`. Fallback if a caller runs outside the
cluster: a P-256 key pair whose public half is on the client registration (two
slots for rotation) and whose private half lives in AWS Secrets Manager.

## 6. Changes per service

**Product API**

- Token endpoint wrapper ([`oauth-token-exchange.ts`](../product/services/api/src/routes/oauth-token-exchange.ts)):
  issue `grada_` for every resource, `gradr_` for every grant, add the
  `inference`, `api` and `internal` resources, token exchange and client
  credentials.
- Central middleware ([`app.ts:172`](../product/services/api/src/app.ts),
  [`workspace-credential.ts`](../product/services/api/src/auth/workspace-credential.ts)):
  after the session, accept `grada_` with `aud=api` as the member in `ws`,
  under today's `DENIED_WORKSPACE_PATHS`; fix the bearer precedence.
- Internal routes ([`training-internal.ts`](../product/services/api/src/training-internal.ts)):
  replace `createTokenCheck` with `grada_` and `aud=cloud-internal`; each route
  declares its scope and whether it takes a user (`sub=user:`, with `act`), a
  service (`sub=service:`), or either. During migration both the static token
  and the JWT are accepted.
- Service JWTs to grad (`signServiceToken`) become `grada_` tokens with
  `aud=training`, `sub=service:<name>` and `typ: at+jwt`, issued internally
  (no HTTP round trip), so one verifier on grad covers them.

**grad-server**

- `cloud/auth.ts` and `cloud/jwt.ts`: strip `grada_`, apply §4, require
  `typ: at+jwt` once the product signs it, check `exp - iat`, drop EdDSA and
  RS256.
- Membership per request: today's view `auth_principals_v1` covers API keys
  only. Add a read-only view `auth_members_v1` (user, workspace, role,
  organization and workspace state) and read it, cached 5 s, for `sub=user:`
  tokens.
- A token client for the product's token endpoint (exchange, client
  credentials, cache) replacing `CLOUD_SERVICE_TOKEN` in `cloud/billing.ts`,
  `cloud/prices.ts`, `cloud/integrations.ts`, `cloud/traces.ts` and
  `cloud/gateway.ts`.

**Inference gateway (Rust)**

- Verify `grada_` + JWT with `jsonwebtoken` on the `aws_lc_rs` backend (or
  `aws-lc-rs` directly, already in the tree). JWKS cache: a background task
  like `ValkeyIamCredentials` ([`valkey_auth.rs`](../product/services/gateway/src/valkey_auth.rs)),
  refreshing every 10 minutes, retrying every 30 s, refetching on an unknown
  `kid`, publishing through a `watch` channel and keeping the last good set.
  The JWKS comes from the product's in-cluster URL, as grad's does.
- Accept only `aud=inference` and scope `inference`. Map `ws` to the cached
  `GatewayWorkspace` and `org` to the account; run today's `authorize_access`
  (archived workspace, suspended organization). Add a cached membership read
  (`organization_members` for `sub`, same 15 s TTL) so a removed member is
  refused within the TTL.
- Identity: `AuthenticatedIdentity` gains a credential enum (API key, or user
  plus `client_id`); usage events carry `credential_kind` and `client_id`, and
  `api_key_id` becomes nullable instead of the eval branch's `nil` UUID.
- Lanes and limits: user tokens take the normal lane and the organization's
  admission, exactly like a key. A service token with `ws` and scope
  `inference:eval` takes the eval lane (replacing `GATEWAY_EVAL_SERVICE_TOKENS`
  and grad's `GRAD_CLOUD_GATEWAY_TOKEN`). Billing goes to `ws`'s organization.
- Proxy: pass `grada_` bearers through to the gateway untouched (no relay, no
  capture lookup by key); refuse `gradr_`.

**SDKs and CLI** (Rust, Python, TypeScript, Go)

- Store and send `grada_` tokens as opaque strings; never parse them, except
  to read `exp` for proactive refresh.
- Refresh per audience: keep one cached access token per `resource`; refresh
  under the config-file lock. The Rust SDK does not refresh today (only the
  CLI does); it gains the same refresh as the other SDKs.
- Route by credential: a `grad_` key goes direct, as today; a login goes to
  grad-server for deploy and identity, and to the gateway with an
  `aud=inference` token for `select()`/`decide()`.
- Treat a 401 `invalid_token` with `gradr_` detail as a programming error, not
  a reason to refresh.

## 7. Migration

Each step ships and rolls back alone. "Release" means a grad release
(CLI and SDK packages, and the grad-server image pinned in
Gradiated/infrastructure).

**(a) Prefixes and new resources at the token endpoint.**

- Product API: issue `grada_` + JWT (`typ: at+jwt`) for `training` and the new
  `inference`, `api`, `internal` resources; `gradr_` refresh tokens for the
  auth-code flow as well as the device flow.
- grad-server: strip `grada_`; still accept bare training JWTs.
- Order: grad-server first (accepts both), then the product API.
- Restarts: grad-server, then the product API. No grad client release (clients
  treat tokens as opaque).
- Rollback: redeploy the previous product API image; issued `grada_` tokens
  expire within 10 minutes and grad-server keeps accepting them. `gradr_`
  tokens issued for auth-code grants live in the device-flow store, which the
  previous image already reads, provided (a) adds no column it requires.
- Security tests: `gradr_` as bearer → 401 on every verifier; a `grada_` token
  with another `aud` → 401; `exp - iat` = 601 → 401; HS256/none/EdDSA → 401;
  `typ` missing → 401; tampered payload → 401; refresh-token replay revokes the
  family; redaction tests for every prefix.

**(b) Deploy through grad-server on delegated tokens.**

- Product API: token exchange for `grad-server`; the internal deploy routes
  (`GET /api/internal/v1/training/workspaces/{ws}/member`,
  `POST …/tasks/{task}/versions`, `PUT …/tasks/{task}/production`) accept
  `grada_` with `aud=cloud-internal`, `scope` containing `models:deploy`,
  `sub=user:` and `act.sub=service:grad`. They call the same
  `training.artifacts.publish` and `training.promote` as the public routes, so
  membership and the admin check stay in one place. (Built on a local branch
  with an acting-user header; this step swaps the header for the token's
  `sub`.)
- grad-server: `/v1/deployments/identity`, `POST /v1/deployments/models/{model}/versions`,
  `PUT /v1/deployments/models/{model}/production`, for login tokens only;
  self-hosted answers 404 `deploy_unavailable`.
- Infra: projected token volume on grad-server; `/v1/deployments` on the
  public `grad` HTTPRoute.
- Clients: `grad deploy`, `client.deploy` and the router and decision handles
  use these routes with a login; API keys stay on the direct product routes.
- Restarts: product API, grad-server. Needs a grad release.
- Rollback: the old clients still deploy with API keys; remove the routes.
- Security tests: another workspace's run, artifact or model → 404; a member
  without admin → 403; expired or tampered user token → 401 at grad-server and
  at the exchange; a delegated token replayed against a route without
  `models:deploy` → 403; a delegated token with `act.sub` other than
  `service:grad` → 403; a service token without a user → 403 on deploy routes;
  an API key → unchanged.

**(c) Inference on access tokens.**

- Gateway: accept `grada_` with `aud=inference` and scope `inference`, in the
  normal lane, billed to `ws`'s organization. Proxy: pass `grada_` through.
  Usage events gain `credential_kind` and `client_id`; the worker and
  ClickHouse schema accept a null `api_key_id`.
- SDKs: `select()`, `decide()` and chat helpers get an `inference` token by
  refresh; the hidden-inference-key exchange is no longer called.
- Restarts: worker first (reads the new event shape), then gateway and proxy.
  Needs a grad release.
- Rollback: redeploy the gateway and proxy; clients fall back to API keys (an SDK sees
  401 and reports that inference needs `GRADIATED_API_KEY`).
- Security tests: `aud=training` token at the gateway → 401; archived
  workspace or suspended organization → 403 within the cache TTL; a removed
  member's unexpired token → 401 within the cache TTL; rate limits and billing
  land on `ws`; `gradr_` → 401; a `grada_` token through the proxy with relay
  on is forwarded, never relayed to a provider.

**(d) Services off `CLOUD_SERVICE_TOKEN`.**

- Product API internal routes accept client-credentials tokens
  (`aud=cloud-internal`, `sub=service:grad`, scopes `billing:check`,
  `billing:usage`, `billing:prices`, `integrations:resolve`) as well as the
  static token.
- grad-server switches billing, prices, integrations, traces and (once
  enabled) evals to its token client. Evals use an `inference` client
  credentials token with `ws` and the eval lane, replacing
  `GRAD_CLOUD_GATEWAY_TOKEN`.
- Then: remove `TRAINING_INTERNAL_TOKEN` from the product, `CLOUD_SERVICE_TOKEN`
  from grad, and the secret from Terraform.
- Restarts: product API, grad-server (twice: enable, then retire). grad-server
  image only, no client release.
- Rollback: before retirement, flip grad back to the static token by config.
- Security tests: a client-credentials token for `inference` refused at the
  internal routes; a user token refused on service-only routes (billing);
  a service token without `ws` refused on workspace routes; the static token
  refused after retirement.

**(e) Retire `grado_`.**

- MCP clients already receive `grada_` with `aud=api` after (a); stop issuing
  `grado_`, then remove its lookup an hour later, then drop the
  `oauth_access_tokens` reads. Hidden inference keys are deleted.
- Restarts: product API, MCP service.
- Rollback: re-enable `grado_` issuance (the lookup code is removed only in a
  later release).
- Security tests: `grado_` → 401 after removal; MCP flows end to end with
  `grada_`.

## 8. Open questions

1. **Audience for the product's public API.** MCP tokens act on `/api/v1`
   through the MCP service, so a fourth audience is needed. Recommendation:
   `api`, bound to today's MCP resource, so existing MCP client registrations
   keep working.
2. **Service client authentication.** Recommendation: projected
   service-account tokens verified against the EKS OIDC JWKS (no secret);
   fall back to `private_key_jwt` with a key pair only for callers outside the
   cluster. Alternative: a client secret, which recreates the static secret we
   are retiring.
3. **Membership checks in grad-server.** Recommendation: a second read-only
   view, `auth_members_v1`, next to `auth_principals_v1`, cached 5 s. The
   alternative, trusting the token for 10 minutes, leaves a removed member
   able to train until the token expires.
4. **Refresh-token rotation under concurrency.** Several processes share one
   CLI login, and reuse detection revokes a family on a replay.
   Recommendation: keep the file-lock-and-reread rule in every SDK and accept
   the previous refresh token for 30 s after rotation (a grace window, as
   several providers do).
5. **Per-request refresh for inference.** Each audience needs its own access
   token. Recommendation: refresh per audience lazily and cache per process;
   do not issue multi-audience tokens.
6. **Who registers secret scanning.** It needs a public endpoint and GitHub's
   review. Recommendation: register `grad_` and `gradr_` with step (a), add
   `grada_` once issued in volume.
7. **The eval branch's static gateway tokens.** `grad-int/inf-3-eval` adds
   `GATEWAY_EVAL_SERVICE_TOKENS`. Recommendation: merge its lane and limits,
   but have it accept the `inference:eval` service token from step (d)
   instead of a new static secret; if evals must ship before (d), merge the
   static token behind a flag and delete it in (d).
8. **Usage events without a key.** Recommendation: a nullable `api_key_id`
   plus `credential_kind` and `client_id`, rather than the `nil` UUID, so
   usage by OAuth client is reportable.
9. **Service tokens to grad (`signServiceToken`).** Recommendation: convert
   them to `grada_` `aud=training` tokens in step (d), so grad has one
   verifier; until then grad accepts both.
