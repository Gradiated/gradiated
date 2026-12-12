# Auth tokens: one standard for users, services and grad

Status: design for sign-off. Nothing here is implemented yet. It replaces the
per-route credentials between the product API, grad-server and the inference
gateway with OAuth 2.0 access and refresh tokens issued by the product API.

## Decisions

| Decision | Choice |
| --- | --- |
| Issuer | The product API only: better-auth's `oauthProvider`, signing with the `jwt()` keys it already publishes at `/api/auth/jwks`. |
| Access token | `grada_` + an ES256 JWT (RFC 9068 `typ: at+jwt`), 10 minutes. |
| Refresh token | `gradr_` + an opaque value, rotating, revocable, 30 days. |
| Machine credential | `grad_` API keys stay, unchanged, everywhere. |
| Audiences | Resource URIs for training (grad-server), the product API (MCP and apps) and internal routes. Inference takes `grad_` keys only; an inference audience for the gateway is parked (open question 13). |
| Delegation | RFC 8693 token exchange: grad-server swaps a user's access token for one with `act: {sub: "service:grad"}`. |
| Service with no user | Client credentials with narrow scopes. |
| Service client authentication | The service's Kubernetes projected service-account token; no stored secret. |
| OAuth compatibility | None. Today's training JWTs, `grado_` and refresh tokens stop at cut-over; users run `grad login` again. |
| Serving | Never broken: `grad_` keys and every channel serving uses keep working; each moves only new-beside-old, one service at a time. |
| Retired | Our swap route and our refresh-token store, `grado_`, `CLOUD_SERVICE_TOKEN` / `TRAINING_INTERNAL_TOKEN`, and later the OAuth inference-key exchange (`POST /api/v1/credentials/current/inference-keys`; open question 9). The playground's hidden `grad_` key stays: it is a `grad_` key. |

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

### 1.2 Channels serving depends on

Production inference depends on these channels. None of them is an OAuth
credential, and this plan changes none of them. They are listed so every step
can check it leaves them alone. Infra paths are in Gradiated/infrastructure
under `environments/prod/us-east-1/`.

| Channel | Auth today | Breaks serving if changed |
| --- | --- | --- |
| Customers and proxy → gateway | The customer's `grad_` key ([`gateway/src/auth.rs:84`](../product/services/gateway/src/auth.rs)); no service credential between proxy and gateway | Yes: every customer |
| Runtimes, desmond and the LoRA loader on GPU hosts → API GPU control listener `:3004` (`/v1/deployment-status`, `/api/internal/v1/adapter-downloads`, `/api/internal/v1/task-versions/production`, `/api/internal/v1/runtime-bundles/{sha256}`) | **None.** The host's `127.0.0.1:3004` forwards over `tailscale nc` ([`gradiated_host/control.py`](../product/inference/host/gradiated_host/control.py)); only the tailnet ACL (`tag:gpu-inference` → `tag:gpu-control-api:3004`, `terraform/tailscale/policy.hujson`) gates it. [`gpu-control.ts`](../product/services/api/src/gpu-control.ts) adds no auth; deployment-status trusts the reported `deployment_id` | Yes: adapter and bundle loading, status that feeds gateway routing |
| Gateway, API adapter probes, worker metrics → runtimes `:8888/alloc/<deployment>/…` | **None.** Tailnet egress ProxyGroup plus ACL. The gateway's `SGLANG_API_KEY` is unset in prod and host nginx clears `Authorization` anyway; the probe ([`adapter-probe.ts:50`](../product/services/api/src/training/adapter-probe.ts)) sends no credential | Yes: all GPU serving and qualification |
| gpu-controller → host agent `/_kubelet` | Per-host bearer from `/var/run/gradiated-host-keys/<instance_id>` (`kubernetes/gpu-inference/controller.yaml`), checked by host-agent; written at enrollment, which refuses a different token for an enrolled host | Scheduling and rollouts stop; running runtimes keep serving |
| desmond control API (host loopback) | Per-host `runtime-access.token` | No (host-local) |
| Gateway, API, worker → Valkey | ElastiCache IAM per workload via EKS Pod Identity | Yes: admission, settlement, deployment status |
| Gateway, API, worker, proxy → Postgres | Static password in `DATABASE_URL` from Secrets Manager | Yes: key and catalog reads |
| Proxy → collector (capture) | Shared bearer (`PROXY_COLLECTOR_TOKEN` / `COLLECTOR_TOKEN`) | Capture only |
| Product API ← grad (`:3005`) | `TRAINING_INTERNAL_TOKEN` | No (training billing) |

Two facts for the security backlog, outside this plan: the GPU control
listener and the runtimes' `/alloc/…/internal/adapters/*` routes rely on
network isolation alone, and the `gradiated`, `tailscale-inference` and
`gpu-inference` namespaces have no NetworkPolicies, so any pod in the cluster
can reach them. Adding authentication there touches the GPU fleet and needs
Josh; it should follow the same new-beside-old rule as §7.

## 2. The standard

OAuth 2.0 with the product API as the only authorization server, issued by
better-auth's `oauthProvider` itself rather than by our own token code.

- **Access tokens** are JWTs signed ES256 with the keys of the better-auth
  `jwt()` plugin ([`trainingJwt`, `training-tokens.ts:46`](../product/services/api/src/auth/training-tokens.ts):
  ES256, 90-day rotation, 30-day grace for a rotated key), published at
  `/api/auth/jwks`. Nobody else signs access tokens. Lifetime 10 minutes
  (per-resource `accessTokenTtl`).
- **Refresh tokens** are opaque, stored hashed, rotated on every use with
  reuse detection, revocable, 30 days.
- **One token endpoint**, `/api/auth/oauth2/token`, for every client: the CLI
  (`grad login`, the device flow), MCP clients and our services.
- **The CLI and console hold direct training tokens.** Dynamic registration is
  for MCP clients. They request the MCP resource and scope to work in the
  workspace the user consents to. The hosted MCP service exchanges that access
  token privately for a delegated training token when a training tool needs it.
  Grad verifies the service delegation and the member's current workspace role.
  Each access token has one resource audience.
- **`grad_` API keys** stay the long-lived machine credential, verified exactly
  as today by every service. They are never exchanged for JWTs, and nothing in
  this plan changes how a `grad_` key is accepted.
- **No backwards compatibility for OAuth clients.** There are no external
  OAuth users yet. Today's training JWTs, `grado_` tokens and refresh tokens
  stop working at cut-over; users run `grad login` again and MCP clients
  re-authorize.

| `resource` | `aud` | Verifier | Granted to |
| --- | --- | --- | --- |
| `https://api.gradiated.com` (today's `BETTER_AUTH_URL`) | `https://api.gradiated.com` | grad-server | `grad-cli` and the console (scope `training`), hosted MCP by delegation (scope `training:mcp`) |
| `https://mcp.gradiated.com/mcp` (today's `MCP_RESOURCE_URL`) | same | Product API public routes | MCP clients, registered dynamically (scope `mcp`) |
| `https://api.gradiated.com/internal` | same | Product API internal routes | Service clients only |

The provider writes the `resource` URI into `aud` (`toAudienceClaim`), so
audiences are these URIs rather than short names; this document calls them
training, API and internal. Inference takes `grad_` API keys only: no client,
SDK or service gets an inference-audience token, and the gateway verifies no
JWT. That work is parked with the gateway's token stack (open question 13).

## 3. Prefixes and how better-auth issues them

| Prefix | Credential |
| --- | --- |
| `grad_` | API key. Unchanged. |
| `grada_` | Access token: `grada_` + the compact JWT. |
| `gradr_` | Refresh token. |
| `grado_` | Removed at cut-over. |

**Version.** `better-auth` and `@better-auth/oauth-provider` move from 1.7.7
to **1.7.26** (published 2026-11-18; the repo's `minimumReleaseAge` is 7
days), the first PR of the implementation. 1.7.10 or later is required: under
1.7.7 a refresh token from the device grant keeps only the polled resource,
so refreshing for another resource fails with `invalid_target`, and a
tampered, unknown-`kid`, wrong-`iss` or `alg: none` JWT sent to `/userinfo`,
introspection or revocation answers 500 instead of an invalid-token error.
The facts below were checked against 1.7.7 and re-checked against 1.7.26
(`createUserTokens`, `resolveResourceGrantIssuance` in `dist/authorize-*.mjs`).

- **JWT access tokens: native.** With `disableJwtPlugin: false` and a
  `resource`, the provider signs the access token with the `jwt()` plugin
  (`createJwtAccessToken` in `dist/introspect-*.mjs`): header `typ: at+jwt`,
  claims `sub`, `aud`, `client_id`, `azp`, `scope`, `sid`, `iss`, `iat`,
  `exp`, `jti`. Per-resource `accessTokenTtl` sets 10 minutes.
  `customAccessTokenClaims({ user, referenceId, scopes, resources, metadata })`
  adds our claims: `ws` (the consent's `referenceId`, today's workspace
  choice), `org`, and `act` for delegated tokens. It cannot change `sub`,
  which the provider sets after custom claims: `sub` is the user's ID, or the
  `client_id` for a client-credentials token.
- **`gradr_` refresh tokens: native.** `prefix.refreshToken: "gradr_"` prefixes
  on issue and strips on refresh, introspection and revoke
  (`encodeRefreshToken`/`decodeRefreshToken`). Storage is hashed. Two things
  this requires:
  - `gradr_` is today the prefix of our own device-flow refresh store
    ([`oauth/service.ts:22`](../product/packages/control/src/oauth/service.ts)),
    which the wrapper routes on. That store is deleted, so every refresh
    token comes from the provider.
  - Existing unprefixed refresh tokens stop working. That is the cut-over.
  - Reuse detection (`invalidateRefreshFamily`) revokes every refresh token of
    that (client, user). `refreshTokenReuseInterval` sets a grace window in
    which a replay gets the same response instead.
  - Do not use an async `formatRefreshToken.encrypt`: the provider does not
    await it.
- **`grada_` on access tokens: no hook.** There is no access-token generator
  or prefix option for JWTs (`prefix` covers only `opaqueAccessToken`,
  `refreshToken` and `clientSecret`). `customTokenResponseFields` cannot
  override `access_token` (standard fields are written after custom ones).
  The `jwt()` plugin's custom `jwt.sign` requires `jwks.remoteUrl`, so it
  cannot be used with our local keys. The provider's own introspect, revoke
  and `/userinfo` verify the raw JWT and would not strip a prefix.
- **Device flow: our device codes, the provider's tokens.** The provider's
  built-in RFC 8628 flow (`oauthDeviceAuthorization()`) cannot bind a
  workspace: `/device/approve` takes only `userCode`, and its device grant
  calls `issueTokens` without a `referenceId` (still so in 1.7.26), so its
  tokens and every refresh of them would carry no `ws`. We keep our device
  codes and approval (`/api/auth/oauth2/device/code`,
  `PUT /api/v1/me/oauth-device` with the chosen workspace) and register the
  `urn:ietf:params:oauth:grant-type:device_code` grant ourselves through
  `extendOAuthProvider`. Its handler redeems an approved code and calls
  `issueTokens({ client, user, scopes, resources, originalResources,
  referenceId: workspaceId })`, so the access and refresh tokens are the
  provider's, the refresh token keeps the workspace and every approved
  resource, and nothing else of ours issues tokens.
- **Token exchange: an extension grant that signs its own token.** There is
  no RFC 8693 grant. `extendOAuthProvider` registers a grant handler by URI;
  the handler authenticates the client and validates the subject token.
  `issueTokens` cannot be used: its expiry comes only from the fixed
  per-resource `accessTokenTtl` and `scopeExpirations`, and per-issuance
  `accessTokenClaims` cannot override the reserved `exp`. So the handler signs
  with the `jwt()` plugin's `signJWT` (same keys, header `typ: at+jwt`, and
  the same claims as a provider token, plus `act`), with
  `exp = min(subject.exp, now + 300)`. It issues no refresh token.
- **Client credentials: native**, today disabled by `grantTypes`
  ([`auth/oauth.ts:89`](../product/services/api/src/auth/oauth.ts)). Service
  clients are rows in the provider's client table.
- **Service client authentication: native extension point.** The provider
  supports `private_key_jwt` and lets an extension register a
  `clientAuthentication` strategy for another assertion type; that is where a
  Kubernetes service-account token is verified (§5).

**So the swap route goes.** `oauth-token-exchange.ts` today consumes
better-auth's opaque token and signs a JWT itself, and keeps its own `gradr_`
refresh store. Both are replaced by provider issuance; only device codes and
their approval stay ours. What
remains is a small filter on four endpoints: on `/oauth2/token` it rewrites
`access_token` to `grada_` + the JWT; on `/oauth2/introspect` and
`/oauth2/revoke` it strips `grada_` from the incoming token and passes
`gradr_` through. The filter replaces a bare JWT with an unknown token before
calling the provider, so introspection reports `active: false`.
`/oauth2/userinfo` takes
only a `grada_` bearer (401 `invalid_token` otherwise) and strips the prefix.
The provider then validates the JWT itself (its JWT plugin is on). Revocation is
per refresh token: the provider refuses to revoke a JWT access token
(`unsupported_token_type`), so clients revoke the `gradr_` token, which also
ends the grant. The access token expires within ten minutes. Protected
workspace routes check current membership (§4), including when a token has
time left. The provider's UserInfo and introspection responses do not establish
workspace access. Before exposing workspace claims from them as current
authorization, enforce the same membership check and return `invalid_token` or
`active: false` for inactive members. If the `grada_` prefix is dropped
(open question 1), no filter remains.

**Verifiers** strip `grada_` and verify the rest. A `gradr_` token presented as
a bearer gets 401 `invalid_token` ("refresh tokens are not bearer
credentials") before any lookup. A bare JWT or a `grado_` token gets 401.

**Log redaction.** Every service masks `grad_…`, `grada_…`, `gradr_…` and bare
JWTs wherever they appear, not only behind `Bearer`: product API
(`logging.ts`), proxy and gateway (`tracing` field filters and request
diagnostics), grad-server (`telemetry/log.ts`, whose `grad_` pattern must also
match the Cloud key shape), MCP service, and the SDKs' and CLI's debug output.
Patterns, implemented once in the shared libraries (§6.1):

- `grada_`, `gradr_` and `grado_` match anywhere, with no word boundary,
  followed by at least 20 characters from `[A-Za-z0-9._-]`;
- The redaction requirement for `grad_` covers 48 lowercase hex characters
  for self-hosted keys and every 43-character base64url Cloud key, including
  keys containing only lowercase letters, digits, underscores, and hyphens.
  The shared-library heuristics must be checked against these key shapes before
  relying on them for credential logging;
- a bare JWT matches from `eyJ` anywhere;
- the tests cover a match at every position, and overlapping matches mask
  their union.

**GitHub secret scanning.** Register `grad_` and `gradr_` with the secret
scanning partner program, and `grada_` once issued in volume:

- an endpoint `POST /api/v1/secret-scanning/alerts` that verifies GitHub's
  signature against its published keys, revokes a matching `grad_` key or
  `gradr_` token, and records `grada_` hits (they expire within 10 minutes);
- regexes `grad_[A-Za-z0-9_-]{43}`, `gradr_[A-Za-z0-9_-]{32,}`,
  `grada_eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+`.

## 4. Claims

```json
{
  "iss": "https://api.gradiated.com",
  "aud": "https://api.gradiated.com/internal",
  "sub": "0198ae5a-2529-7c1a-801b-dc9d5f876a95",
  "client_id": "service:grad",
  "act": { "sub": "service:grad" },
  "org": "0198ae5a-2529-7c1a-801b-dc9d5f876a93",
  "ws": "0198ae5a-2529-7c1a-801b-dc9d5f876a94",
  "scope": "models:deploy",
  "iat": 1764849000,
  "exp": 1764849600,
  "jti": "Xk2…"
}
```

| Claim | Rule |
| --- | --- |
| `iss` | `https://api.gradiated.com` (`BETTER_AUTH_URL`), exact match. |
| `aud` | One resource URI from §2. A verifier accepts only its own. |
| `sub` | A user's UUID, or for a client-credentials token the service client's ID. Service client IDs are `service:<name>` (`service:grad`, `service:inference`), so `sub` alone tells them apart. |
| `client_id`, `azp` | The OAuth client that obtained the token. `client_id` is required and non-empty: every verifier (both libraries and the gateway) refuses a token without it. |
| `act` | Only on delegated tokens (RFC 8693 §4.1): `{"sub": "service:grad"}`. Nested `act` is refused. |
| `org`, `ws` | UUIDs. Required on user and delegated tokens. Service tokens carry none; a service names the workspace per request (as `X-Gradiated-Workspace` does today) and its scope says it may. |
| `scope` | Space-separated: `training`, `mcp`, `training:mcp`, `models:deploy`, `models:read`, `billing:check`, `billing:usage`, `billing:prices`, `integrations:resolve`, `actions:record`. The product-to-grad channel migration adds `artifacts:resolve` and `integrations:callback` for issuer-signed `service:api` tokens with the training audience. `traces:pull` comes with the route that accepts it. `inference` and `inference:eval` come with the gateway (open question 13). |
| `iat`, `exp` | Required; `exp - iat` ≤ 600. |
| `jti`, `sid` | Audit only; not tracked for replay. |

No `role`: verifiers read the role with the membership check, so a demoted
admin loses admin rights at the next request, not 10 minutes later.

**Validation every verifier applies**, in one shared module per language:

1. Bearer from `Authorization` first; `x-api-key` only when there is no
   `Authorization` header (the PR #202 finding).
2. Prefix: `grad_` → the API key path, unchanged; `grada_` → the JWT path;
   `gradr_` → 401; anything else → 401.
3. Header: `alg` exactly `ES256`, `typ` exactly `at+jwt`, `kid` present. The
   `typ` check keeps other JWTs signed by the same keys (ID tokens) from
   passing as access tokens.
4. Signature against the JWKS: fetched at start, refreshed every 10 minutes
   and on an unknown `kid`, at most once every 30 s. Concurrent requests share
   one fetch. A successful refresh stops accepting a removed key. During a
   refresh failure the verifier retains its last good set, so key removal
   has no ten-minute guarantee during a JWKS outage. The verifier returns
   503 if it has no usable set. Emergency rotation needs a bounded stale-cache
   policy or a way to invalidate the verifier caches. Because of the fetch
   throttle, a new signing key is **published
   before it signs**: a rotation adds the next key to the JWKS, and the
   issuer starts signing with it only 20 minutes later (two refresh
   intervals), so every verifier already holds it. The `jwt()` plugin's
   `rotationInterval` signs with a new key the moment it creates it, so it
   is replaced by a staged rotation (open question 11); the old key stays
   published through its grace period.
5. `iss` and `aud` exact; `exp` with 60 s skew; `iat` not more than 60 s in the
   future; `exp - iat` ≤ 600, never `exp - now` (the PR #202 finding).
6. Per request: the user is an active member of `ws`, the organization is
   active, the workspace is not archived, and the role allows the action. An
   access token cannot be revoked by itself (the provider refuses to revoke a
   JWT access token); this check is what revokes it. Cache the answer at
   most 15 s, the gateway's existing record TTL, in every verifier; the
   security tests assert that bound.
7. On a delegated token, authorize the intersection: the user's role and the
   token's `scope`, and the route must accept `act.sub`.

## 5. How each caller gets a token

**User clients.** grad's CLI uses the device flow
(`POST /api/auth/oauth2/device/code`, then the token endpoint with the
device-code grant) as the built-in client `grad-cli`: resource
`https://api.gradiated.com`, scope `training offline_access`, and refreshes
for that resource. MCP clients register dynamically (MCP scopes and the MCP
resource only) and use auth code + PKCE. Only `grad-cli` and the console hold
direct training tokens. Registration and direct grants reject the training
scope or resource for other user clients. The hosted MCP service has a
separate delegated grant. A client names one `resource` per
audience it needs (RFC 8707 allows repeating it). Every token request (code,
refresh) names exactly one `resource` when the client is registered for
several, so `aud` is always one value; a client registered for one resource
(an MCP client) may omit it and the API fills it in, also on `/authorize`. A
device-code poll may omit it when the code covers one resource. The response
carries a `grada_` access token for that resource and a `gradr_` refresh token
bound to all approved resources. For another audience, the client refreshes
with that `resource`; a resource not approved at login answers
`invalid_target`. The discovery metadata's `issuer` is
`https://api.gradiated.com`, equal to the tokens' `iss`; the MCP service
advertises that issuer as its authorization server.

**The console** calls grad with access tokens the API signs from the session
(`POST /api/v1/workspaces/{ws}/training-tokens`): the same claims as an OAuth
token for the training audience, with `client_id: gradiated-console`.
Processes that share the CLI's refresh token refresh under the config lock
and re-read the file after taking it. The lock is the directory
`<config>.lock.d`, the same for every client (CLI and all four SDKs); the
protocol (creation, stale-lock recovery, what is re-read) is in Gradiated/grad
`spec/fixtures/auth/README.md`. `refreshTokenReuseInterval` covers the rest.

**grad-server acting for a user** (deploy, identity). RFC 8693 token exchange:

```
grant_type=urn:ietf:params:oauth:grant-type:token-exchange
subject_token=<the user's access token, aud=training, with or without grada_>
subject_token_type=urn:ietf:params:oauth:token-type:access_token
resource=https://api.gradiated.com/internal
scope=models:deploy
client_id=service:grad
client_assertion_type=urn:gradiated:params:oauth:client-assertion-type:kubernetes-service-account
client_assertion=<grad-server's projected service-account token>
```

The grant handler verifies the subject token by §4, checks that its
`client_id` is a first-party client (`grad-cli` or `gradiated-console`), checks
that `service:grad` may request `models:deploy` for the internal audience, and
issues a token with
the user's `sub`, `org` and `ws`, `act: {sub: "service:grad"}` and
`exp = min(subject.exp, now + 300)`: a delegated token never outlives the
user's token. No refresh token is issued. `models:deploy` does not imply
`models:read`; grad asks for both to deploy. A token a third-party client
obtained (an app registered dynamically with the `training` scope) is refused
with `invalid_grant`: deploy power reaches grad-server only through grad's
own login and the console.

**MCP acting for a user** (training tools). The hosted server exchanges the
member's MCP-audience access token, with the `mcp` scope, at the same private
token endpoint. It authenticates as `service:mcp` using the projected token
for `system:serviceaccount:gradiated:mcp`. The client can exchange only for
the training audience and `training:mcp` scope. The issuer rechecks
membership and keeps the subject, organization and workspace from the user's
grant. It caps expiry at five minutes and at the subject token's expiry.

Grad requires both the `service:mcp` client and its matching actor claim.
It intersects the current workspace role with dataset read/write, run
read/write and artifact read permissions. The hosted server keeps the
delegated token internally and the client continues to use its original
MCP connection for all tool calls.

**A service with no user** (billing, prices, integrations, traces, evals).
`grant_type=client_credentials` with the same client authentication,
`resource` and exactly one channel's scope. A request with no scope, several,
or one the resource refuses is `invalid_scope`, so no token carries more than
one channel and nothing is dropped silently. The client
registration lists the scopes and resources it may receive; `service:grad`
may receive only these, never `models:*`, which act for a member and come
only by exchange:

| grad channel | `resource` | `scope` |
| --- | --- | --- |
| Prices | internal | `billing:prices` |
| Billing check | internal | `billing:check` |
| Usage events | internal | `billing:usage` |
| Integrations (list, changes, resolve) | internal | `integrations:resolve` |
| Organization actions | internal | `actions:record` |

Tokens are cached until a minute before `exp`, per resource and scope.
Traces (`traces:pull`, one workspace's gateway rows with no member acting)
join this table when a route on the internal listener accepts them; until
then grad's traces channel keeps the static token. Evals at the gateway
(`inference:eval`) are parked (open question 13).

**Service client authentication.** Each service is a confidential client
(`service:grad`, `service:inference`, …) authenticated by its Kubernetes
**projected service-account token**:

- the pod mounts a token with
  `audience: https://api.gradiated.com/api/auth/oauth2/token` and
  `expirationSeconds: 3600`; the kubelet rotates it;
- an extension `clientAuthentication` strategy verifies it against the EKS
  cluster's OIDC issuer JWKS and maps `sub`
  (`system:serviceaccount:training:grad-server`) to the client;
- no secret is stored and nothing is rotated by hand; disabling the client
  row revokes it;
- it is accepted **only inside the cluster**: the product API's internal
  listener serves the token endpoint at
  `http://api.<namespace>.svc:<TRAINING_INTERNAL_PORT>/api/auth/oauth2/token`
  (grad's `GRAD_CLOUD_TOKEN_URL`) and forwards to the public one, marking the
  request with a per-process nonce; the strategy refuses the assertion on any
  request without that mark, before fetching keys, so a leaked token cannot
  mint service tokens from the internet. The internal listener starts when
  either the static training token or service accounts are configured;
- it must be bound to a pod: the `kubernetes.io` claim names the pod, and its
  namespace and service account must equal `sub`. TokenReview is not used: it
  would put the Kubernetes API on every token request and only refuses a
  token once its pod is gone, which the in-cluster rule, the pod binding and
  the one-hour lifetime already cover;
- the strategy binds the token endpoint audience (computed from
  `BETTER_AUTH_URL`, so the projected token's audience stays the public token
  URL), the issuer and a lifetime of at most one hour. It does
  not enforce a single-use `jti`, as the provider suggests for extension
  assertions: the kubelet reuses one token until it rotates it, so single use
  would allow one token request an hour. Configured by
  `SERVICE_ACCOUNT_ISSUER`, `SERVICE_ACCOUNT_JWKS_URL` and
  `OAUTH_SERVICE_CLIENTS` (account → client; names are DNS subdomains).

This replaces `CLOUD_SERVICE_TOKEN`. A caller outside the cluster uses
`private_key_jwt` with a P-256 key pair: the public half on the client row
(two keys during a rotation), the private half in AWS Secrets Manager.

## 6. Changes per service

**Product API**

- Auth configuration ([`auth/oauth.ts`](../product/services/api/src/auth/oauth.ts)):
  better-auth 1.7.26; `disableJwtPlugin: false`; `prefix.refreshToken:
  "gradr_"`; resources for training, MCP and internal with
  `accessTokenTtl: 600`; `customAccessTokenClaims` for `ws` and `org`;
  `grantTypes` adds `client_credentials`; one extension with the device-code
  grant, the token-exchange grant and the service-account client
  authentication; `refreshTokenReuseInterval: 30`.
- Delete the swap route and our refresh store
  ([`oauth-token-exchange.ts`](../product/services/api/src/routes/oauth-token-exchange.ts),
  the refresh half of [`oauth/`](../product/packages/control/src/oauth)),
  keeping our device codes and approval and the `grada_` filter of §3.
- Central middleware ([`app.ts:172`](../product/services/api/src/app.ts),
  [`workspace-credential.ts`](../product/services/api/src/auth/workspace-credential.ts)):
  after the session, accept `grada_` with the API audience as the member in
  `ws`, under today's `DENIED_WORKSPACE_PATHS`; the `grad_` path is untouched;
  fix the bearer precedence.
- Internal listener ([`training-internal.ts`](../product/services/api/src/training-internal.ts)):
  accept `grada_` with the internal audience **alongside** `createTokenCheck`,
  per route; each route declares its scope and whether it takes a user (with
  `act`), a service, or either. The listener starts when the static token or
  service accounts are configured, so removing the static token does not take
  the service tokens down with it. It also serves the in-cluster token
  endpoint (§5). The static token is removed in a later step.
- The product API migrates its outbound `signServiceToken` calls to
  issuer-signed `grada_` tokens with `sub: service:api`, the training audience,
  and the channel scopes in step 4. These calls use the product signing keys
  and do not call the OAuth token endpoint.

**grad-server**

- `cloud/auth.ts` and `cloud/jwt.ts`: strip `grada_`, apply §4 (bare-UUID
  `sub`, `typ: at+jwt`, `exp - iat`, ES256 only).
- Membership per request: `auth_principals_v1` covers API keys only. Add a
  read-only view `auth_members_v1(user_id uuid, workspace_id uuid,
  organization_id uuid, organization_slug text, workspace_name text,
  role text, status text)`, one row per membership, where `status` is
  `active` only while the membership and organization are active and the
  workspace is not archived, else `suspended`; no row means not a member.
  grad-server reads it for user tokens, cached at most 15 s (§4).
- A token client (exchange, client credentials, cache) used next to
  `CLOUD_SERVICE_TOKEN` in `cloud/billing.ts`, `cloud/prices.ts`,
  `cloud/integrations.ts`, `cloud/traces.ts` and `cloud/gateway.ts`, one at a
  time.

**Inference gateway (Rust): parked** (open question 13). Inference takes
`grad_` keys only; when token inference resumes, the gateway work is this, and
needs Josh in the loop:

- Verify `grada_` with `jsonwebtoken` on the `aws_lc_rs` backend (or
  `aws-lc-rs` directly, already in the tree). JWKS cache as a background task
  like `ValkeyIamCredentials` ([`valkey_auth.rs`](../product/services/gateway/src/valkey_auth.rs)):
  refresh every 10 minutes, retry every 30 s, refetch on an unknown `kid`,
  keep the last good set. JWKS from the product's in-cluster URL, as grad's.
- The `grad_` path in `auth.rs` stays byte-for-byte; the JWT path is a new
  branch taken only for a `grada_` bearer, behind a config flag that defaults
  off.
- Accept only the inference audience. Map `ws` to the cached
  `GatewayWorkspace` and `org` to the account, run today's `authorize_access`,
  and add a cached membership read (`organization_members`, same 15 s TTL).
- Identity: `AuthenticatedIdentity` gains a credential enum (API key, or user
  plus `client_id`). Usage events from token callers carry
  `credential_kind` (`user_token` when `sub` is a user, delegated or not;
  `service_token` when `sub` is `service:<name>`), the token's `client_id`
  (required on token events) and `api_key_id: null`. Events from API-key
  callers are unchanged; a missing `credential_kind` with an `api_key_id`
  reads as `api_key`.
- Lanes: user tokens take the normal lane and the organization's admission,
  as a key does. A service token with `inference:eval` and
  `X-Gradiated-Workspace` takes the eval lane.
- Proxy: forward a `grada_` bearer to the gateway untouched (no relay); refuse
  `gradr_`. The `grad_` handling is unchanged.

**SDKs and CLI** (Rust, Python, TypeScript, Go)

- Send `grada_` tokens as opaque strings; parse only `exp`, for proactive
  refresh. Keep one access token per `resource`.
- The Rust SDK does not refresh today (only the CLI does); it gains the same
  refresh as the others.
- Route by credential: a `grad_` key goes direct, as today; a login goes to
  grad-server for deploy and identity. Inference (`select()`/`decide()`)
  always takes a `grad_` key.

### 6.1 Libraries

Auth logic lives in one library per language; services and clients import it
and do not parse or verify tokens themselves.

| Library | Home | Provides | Imported by |
| --- | --- | --- | --- |
| `@gradiated/auth` (TypeScript) | Gradiated/grad | `parseBearer` (the precedence and prefix rules of §4), a JWKS verifier returning a typed `Principal`, token acquisition (refresh, exchange, client credentials), log redaction patterns | Product API (central middleware, internal routes, credential routes), MCP service, grad-server, the TypeScript SDK |
| `gradiated-auth` (Rust) | Gradiated/grad | The same parser and verifier, an async JWKS cache the host drives, redaction | Gateway, proxy, CLI, Rust SDK |
| Python and Go | Gradiated/grad, in their SDKs | Token storage, refresh and acquisition (clients never verify tokens) | Python and Go SDKs |
| Shared vectors | `spec/fixtures/auth/` in Gradiated/grad | Signed tokens and the expected verdict of every §4 case per route kind (user, service, delegated), with their JWKS and a fixed `now` | Every library's tests, and the product API's issuance tests: every token it issues must pass the vectors' checks |

**Distribution.** Internal consumers pin the libraries by git commit; nothing
is published to a registry for them:

- `@gradiated/auth` is vendored: `product/vendor/gradiated-auth-<grad
  commit>.tgz` is the `pnpm pack` of grad's `auth/typescript` at that commit
  (it commits its built `dist/`), and the API and MCP depend on it with
  `file:../../vendor/…`. The lockfile pins its integrity and the Docker build
  copies `vendor/`, so installs need neither GitHub nor a build step. (A pnpm
  git dependency with `&path:` installs the whole repository from a clean
  store: pnpm 10.34.5 drops the path from the lockfile.) Re-pin with
  `gradctl deps gradiated-auth -- --commit <grad commit>`, then `pnpm
  install`; CI packs the pinned commit again and requires the same files,
  modes and contents (the gzip bytes vary with Node's zlib; the lockfile pins
  the vendored file's integrity).
  Pin commits on grad `main`.
- `gradiated-auth` (verify-only, `publish = false`) is a Cargo git dependency
  with `rev = "<full commit>"` and `features = ["http"]`; `cargo build
  --locked` fetches it without a token.
- A bump is a one-line change of the commit, reviewed like any dependency.

Client code (token storage, refresh, the config lock) ships inside the
published SDKs and the CLI, which customers install from their registries as
today; they never depend on these packages directly.

Issuance stays in the product API (better-auth's provider, the `grada_`
filter, the device-code and exchange grants, client credentials and the
service-account strategy); it is the only code that signs access tokens.

## 7. Rollout

**Constraint: inference never breaks.** `grad_` keys stay accepted, unchanged,
by the gateway, proxy and product API at every step: every production customer
(PostHog's Jeeves and JevK5, Bild and others) uses them. Every channel in
§1.2 keeps working at every step. A channel moves only by adding the new token
**alongside** the old one, verifying it in production, then removing the old
one, one service at a time. Steps marked **[Josh]** touch the gateway, proxy or
GPU fleet and need Josh in the loop.

"Release" means a grad release (CLI and SDK packages, and the grad-server
image pinned in Gradiated/infrastructure).

**Merge and deploy order** (Gradiated/gradiated PRs unless named; from the
stack's security review, adjusted for its fixes):

1. Any time: #204 (better-auth 1.7.26) and infrastructure #62
   (the `grad_auth_reader` grant). Activate the projected service account in
   item 7.
2. #207 (`auth_members_v1`, the nullable `api_key_id` and the credential
   columns), deployed; confirm the view and the ClickHouse columns (checked on
   26.6, prod's version).
3. Infrastructure #63 (the dead-letter and stall alerts), then #216 (the
   worker dead-letters only malformed entries and stalls on schema
   rejections). Every worker replica must accept the new usage fields before
   any gateway emits them; never roll the worker back past that point.
4. Publish the compatible grad CLI release and deploy grad-server before
   #208. Keep `GRAD_CLOUD_LEGACY_USER_JWTS=true` through the product cutover.
   The grad auth stack and CLI ship together in `0.2.0-alpha.23` (grad #91).
5. Deploy #208 with its default `OAUTH_LEGACY_TOKEN_ISSUANCE=true`. The API
   and MCP accept both access-token formats while the API continues legacy
   issuance. Migration 0050 preserves the old device-code column and the
   OAuth token rows. Confirm the API canary is at 100% and every MCP replica
   is ready before setting `OAUTH_LEGACY_TOKEN_ISSUANCE=false` on the API.
   The new issuer uses `grada_` and `gradr_`, and either version can redeem
   a refresh token while the flag rolls. Run step 1b
   (`GRAD_CLOUD_LEGACY_USER_JWTS=false`) at least 10 minutes after the last
   legacy issuer has drained.
6. The contract of 0050, in two releases, each after the previous one's
   canary: first a code-only PR (#217) that stops writing and reading
   `oauth_device_codes.resource` (the column stays in the database), then the
   migration that drops the column and `oauth_device_refresh_tokens`. A drop
   in the same release would break the previous image during that release's
   own canary.
7. Product #215 includes #211 and #214. Deploy the service issuer and its
   protected routes with static credentials still enabled. After JWT issuance
   and the product deployment are healthy, apply infrastructure #61 to enable
   `service:grad` on the private token endpoint.
8. Verify delegated deployment through grad-server, then apply infrastructure
   #60 for the public `/v1/deployments` route. The grad-server support is in
   `alpha.23`.
9. Move the grad-to-product channels one at a time (step 4). Keep each
   channel's static credential until its service-token traffic works in
   production.

**Step 1: cut OAuth clients over.** Product API and grad-server only; no
serving component changes.

- Product API: better-auth 1.7.26 (its own PR first), the provider
  configuration of §6, the `grada_` filter, the swap route and our refresh
  store deleted, the central middleware accepting `grada_` with the API
  audience.
- grad-server: verify `grada_` (§4) **and**, during the cut-over only, today's
  bare training JWTs (`aud: training`, `sub: user:<id>`), so the console's and
  the CLI's current tokens keep working until the product API ships
  (`GRAD_CLOUD_LEGACY_USER_JWTS`, default true; bare JWTs must be ES256 with
  `exp - iat` ≤ 600). Step 1b sets it to false, a one-line config change; the
  code goes in a later release. Its internal listener (product → grad:
  artifact resolve, integration callbacks) keeps accepting today's service
  JWTs until step 4 (`GRAD_CLOUD_LEGACY_SERVICE_JWTS`).
- MCP service: its bearer pattern `/^grado?_\S+$/`
  ([`mcp/src/app.ts:22`](../product/services/mcp/src/app.ts)) accepts `grad_`
  and `grado_`; it changes to `grad_` and `grada_`, and the bearer is still
  forwarded to the product API unchanged.
- Clients: a grad release whose `grad login` asks for the training resource
  (`training offline_access`, client `grad-cli`) and stores `grada_`/`gradr_`.
- Order: follow items 4 and 5 above. Keep legacy console training JWTs
  enabled on grad-server until the issuance flip is fully deployed and the
  last bare training JWT has expired.
- Restarts: grad-server for the upgrade and step 1b, product API for the
  compatibility release and the issuance flip, and MCP for compatibility.
- Rollback: set `OAUTH_LEGACY_TOKEN_ISSUANCE=true` and keep the compatible
  API and MCP images. Old and new clients can redeem existing refresh
  tokens during the roll. Migration 0050 adds `oauth_device_codes.resources`
  and makes `resource` nullable. New codes still write `resource`; the
  old refresh store and column go later in two releases (item 6).
- Release notes: the one `grad_` behaviour that changes is
  `Authorization: Bearer <anything not grad_>` together with
  `x-api-key: grad_…` on workspace routes, which was accepted with the key and
  now answers 401: an `Authorization` header always decides (§4 step 1).
  A `grad_` key in either header alone works as before.
- Canary: prove an opaque MCP token works against the compatibility
  release before the issuance flip. After the flip reaches 100%, run the
  staff checks: `grad login`, `grad whoami`, an MCP tool call, and a refresh
  after 11 minutes. Confirm a `grad_` key still trains and infers.
- Security tests: `gradr_` as bearer → 401 everywhere; another audience → 401;
  `exp - iat` = 601 → 401; HS256, none, EdDSA → 401; missing `typ` → 401;
  tampered payload → 401; a tampered, unknown-`kid`, wrong-`iss` or
  `alg: none` token at `/oauth2/userinfo`, `/oauth2/introspect` and
  `/oauth2/revoke` → an invalid-token answer (401, or `active: false` for
  introspection), never 500; device and auth-code refresh for every approved
  resource, and `invalid_target` for one not approved; refresh replay within
  30 s gets the same response, outside it revokes the (client, user) tokens;
  a removed member's unexpired token → 401/403 within the cache TTL;
  redaction tests for every prefix.

**Step 2: deploy through grad-server on delegated tokens.**

- Product API: the token-exchange grant and the `service:grad` client; the
  internal routes under `/api/internal/v1/training/workspaces/{ws}` accept
  only delegated tokens (`act.sub = service:grad`, `ws` equal to the path):
  - scope `models:read`: `GET …/member` (`user_id`, `role`, `workspace_id`,
    `workspace_name`, `organization_id`, `organization_name`,
    `organization_slug`), `GET …/tasks/{task}` and
    `GET …/tasks/{task}/versions/{version_id}` (the public routes' bodies,
    which the router and decision handles read);
  - scope `models:deploy`: `POST …/tasks/{task}/versions` and
    `PUT …/tasks/{task}/production` (the public routes' bodies and statuses).

  They are new, so nothing runs beside them; they call the same service
  functions as the public routes (`training.getTask`, `training.getVersion`,
  `training.artifacts.publish`, `training.promote`), so membership and the
  admin check stay in one place.
- grad-server: the projected token volume, and `GET /v1/deployments/identity`,
  `GET /v1/deployments/models/{model}`,
  `GET /v1/deployments/models/{model}/versions/{version}`,
  `POST /v1/deployments/models/{model}/versions`,
  `PUT /v1/deployments/models/{model}/production` for logins; a `grad_` key
  there gets 403 `api_key_deploys_direct`; self-hosted answers 404
  `deploy_unavailable`.
- Infra: `/v1/deployments` on the public `grad` HTTPRoute.
- Clients: a grad release; `grad deploy` and the handles use these routes with
  a login and the direct product routes with a `grad_` key, as today.
- Restarts: product API, grad-server.
- Rollback: remove the routes; `grad_`-key deploys are untouched throughout.
- Canary: a staff deploy with a login to a test model; a `grad_`-key deploy.
- Security tests: another workspace's run, artifact or model → 404; a member
  without admin → 403; an expired or tampered user token → 401 at grad-server
  and at the exchange; a delegated token without `models:deploy` → 403 on
  publish and promote; `models:read` alone reads but cannot publish; a
  delegated token whose `ws` differs from the path → 403; `act`
  other than `service:grad` → 403; a client-credentials token with no user →
  403; the exchange refused for a client other than `service:grad`; an
  exchange 60 s before the subject token expires yields `exp` equal to the
  subject's; an expired subject token → `invalid_grant`.

**Step 3: inference on access tokens. Parked** (open question 13): SDKs
and clients use `grad_` keys for inference, and the gateway's token stack
(#210, #212, #213) waits. When it resumes, the plan is:

- Order, each verified in prod before the next:
  1. worker and usage schema accept `credential_kind`, `client_id` and a null
     `api_key_id` (additive; old events unchanged);
  2. gateway with the JWT branch, flag off: a no-op deploy, canary one replica,
     compare error rates and latency for `grad_` traffic;
  3. flag on in the gateway: `grada_` with the inference audience accepted,
     `grad_` unchanged;
  4. proxy forwards `grada_` bearers;
  5. a grad release in which `select()`/`decide()` use an inference token with
     a login.
- Rollback: turn the gateway flag off (no redeploy); revert the proxy. A
  client then sees 401 and reports that inference needs `GRADIATED_API_KEY`.
- Canary: staff login calling chat, `/v1/systemone` router and decision models
  through the public endpoint; billing lands on the workspace; PostHog and
  Bild `grad_` traffic shows no change in 4xx/5xx or latency.
- Security tests: a training-audience token at the gateway → 401; archived
  workspace or suspended organization → 403 within the TTL; removed member →
  401 within the TTL; `gradr_` → 401; through the proxy with relay on, a
  `grada_` request is forwarded, never relayed to a provider.

**Step 4. Move Grad service calls to OAuth**

Use the existing private token endpoint and the projected Kubernetes account
for `service:grad`. The [channel map](../product/services/api/src/auth/oauth.ts)
defines both the client's allowed scopes and the listener's required scope.
Member actions keep their delegated identity.

- Migrate prices, billing checks, usage events, integrations and organization
  actions separately. The integrations scope covers reads, writes and one-use
  credential resolution. Enable OAuth on every caller for one channel while
  the API still accepts the static token on that channel.
- Verify successful calls from each caller replica through a token renewal.
  Across all API replicas, aggregate `training_internal_credential` by route
  and reason. Require fresh `service_token` calls and no `static_token` calls
  for that channel. These events count accepted credentials only. Check
  callers for failures as well. For prices, verify `grad_price_list_age_seconds`
  resets every five minutes on each Grad replica for at least 20 minutes
  without refresh warnings. Cached prices can hide a failed refresh.
- Only then remove that channel from `TRAINING_INTERNAL_STATIC_CHANNELS`
  through reviewed Git. Its default is
  `prices,billing-check,usage-events,integrations,actions`. Confirm the API
  canary passes and repeat the checks after rollout. On regression restore
  the previous channel list through reviewed Git.
- Migrate traces separately once the listener supports `traces:pull`.
  Keep the shared secret while any trace or evaluation client needs it or
  Grad still requires it to start in cloud mode. An empty channel list only
  covers the five channels above.
- Once those dependencies are gone and all callers have used OAuth for a
  week, remove the static path and its rollout settings. Remove
  `CLOUD_SERVICE_TOKEN` from Grad, then
  `TRAINING_INTERNAL_TOKEN` and its rotation slot from the product, then
  the Terraform secret. Keep the listener on service tokens alone.
- **Product → grad** (artifact resolve and integration callbacks, today
  `signServiceToken` JWTs that grad's internal listener accepts while
  `GRAD_CLOUD_LEGACY_SERVICE_JWTS` is true):
  1. grad-server accepts a `grada_` service token on those routes beside the
     legacy JWT: training audience, `sub` `service:api`, scope
     `artifacts:resolve` or `integrations:callback`. The product API, being
     the issuer, signs it itself (`signAccessToken`, 300 s, cached); no token
     endpoint call.
  2. The product API sends the `grada_` token behind a per-channel setting,
     one channel at a time; canary each in prod (grad's internal request
     logs by credential kind).
  3. When both run on tokens for a week: `GRAD_CLOUD_LEGACY_SERVICE_JWTS=false`
     on grad-server, then remove `signServiceToken` and the setting from the
     product, then the legacy path from grad-server.
  - Rollback: flip the channel's setting back; grad still accepts the legacy
    JWT until its step 3.
- Restarts: grad-server and product API per channel. No client release.
- For Grad calls to the product, restore server acceptance before reverting
  a caller to static authentication. The OAuth client never falls back
  automatically.
- Security tests: a training-audience token refused on internal routes; a
  user token refused on service-only routes; the static token refused after
  removal.

**Step 5: evals and serving's internal channels. [Josh]**

- Evals through the gateway are parked with step 3 (open question 13). When
  the eval lane ships, it accepts an `inference:eval` service token instead of
  `GATEWAY_EVAL_SERVICE_TOKENS`; grad's `GRAD_CLOUD_GATEWAY_TOKEN` is never
  introduced.
- The serving channels of §1.2 stay as they are; this plan does not require
  moving any of them. Each one that moves follows the same rule:
  new credential alongside the old, one host or replica first, then the fleet,
  then removal, with Josh approving each fleet change.

## 8. Open questions

1. **Keep the `grada_` prefix on access tokens?** better-auth cannot add it, so
   it costs a small filter on three endpoints. It buys secret-scanning
   precision and one-glance routing in verifiers. Recommendation: keep it; the
   filter is about 30 lines and replaces a 600-line swap route.
2. **Bare-UUID `sub` for users.** The provider sets `sub` after custom claims,
   so `user:<uuid>` is not possible without the swap route. Recommendation:
   accept a bare UUID for users and `service:<name>` client IDs for services.
3. **Service client authentication.** Recommendation: projected
   service-account tokens through an extension `clientAuthentication`
   strategy (no secret); `private_key_jwt` only outside the cluster.
4. **Membership checks in grad-server.** Recommendation: a second read-only
   view, `auth_members_v1`, cached at most 15 s, rather than trusting a token
   for 10 minutes.
5. **Refresh reuse across processes.** better-auth revokes all of a (client,
   user)'s refresh tokens on a replay. Recommendation:
   `refreshTokenReuseInterval: 30` plus the existing config-file lock.
6. **Usage events without a key.** Recommendation: a nullable `api_key_id`
   plus `credential_kind` and `client_id`, not a nil UUID.
7. **The eval branch's static gateway tokens** (`grad-int/inf-3-eval`).
   Recommendation: merge its lane and limits with the `inference:eval`
   service token instead; if evals must ship first, keep the static token
   behind a flag and remove it in step 5.
8. **Authenticate the GPU control listener and runtime internals?** They rely
   on the tailnet ACL alone, with no NetworkPolicies in-cluster.
   Recommendation: not in this plan. First add NetworkPolicies (no credential,
   lowest risk), then, if wanted, a host-scoped token beside the network
   check, one host first. Both need Josh.
9. **MCP inference for OAuth callers.** The MCP service turns an OAuth
   caller's token into a hidden `grad_` inference key
   (`POST /api/v1/credentials/current/inference-keys`), because the gateway
   takes only keys. Recommendation: keep that exchange, accepting `grada_` API
   tokens, through step 3, with the derived key expiring no later than the
   token and cached per member, workspace and OAuth client
   (`credentials/current` returns the token's `client_id` and `expires_at`);
   then define a separate exchange policy for `service:mcp`. That policy
   must authorize the MCP caller's client and subject token, the inference
   audience and scope, and `act.sub: service:mcp` at the gateway. The current
   `service:grad` deploy exchange does not authorize this flow. Retire the
   hidden key exchange after the MCP-specific grant and verifier are live.
10. **Product API service tokens to grad (`signServiceToken`).**
   Recommendation: convert them to `grada_` service tokens the API signs
   itself (`service:api`), in step 4, after grad accepts both (the product →
   grad sequence there).
11. **Rotating the signing key without an outage.** Verifiers refetch the
   JWKS for an unknown `kid` at most every 30 s (§4 step 4), so a key must be
   published before it signs. The `jwt()` plugin's `rotationInterval` creates
   a key and signs with it at once, and its newest-key choice cannot be
   delayed. Recommendation: a staged rotation in the product API: a
   `gradctl` command or job stores the next key pair (encrypted, as the
   plugin does) in a staging table that `/api/auth/jwks` publishes; after
   20 minutes it moves the key into the plugin's table, which makes it the
   signing key; the previous key stays published for its 30-day grace. It
   must land before the current key's expiry: the `jwt()` plugin's key was
   created on 2026-11-27, so the plugin rotates it on its next use after
   about **2027-02-25**. Until then, a rotation can refuse tokens with the new
   `kid` for up to 30 s on a verifier that fetched just before it.
12. **Who may reach the API's private listener (port 3005).** The `gradiated`
   namespace has no NetworkPolicy, so pods in other namespaces can reach
   `api-training-internal:3005`, where the static-token routes and the
   in-cluster token endpoint live. A service token still needs a valid
   grad-server projected token. Recommendation: an ingress policy that admits
   only grad-server in `training` to port 3005, as part of the in-cluster
   network-policy work Josh is scoping separately.
13. **Inference on access tokens (parked).** Josh's decision: SDKs accept only
   `grad_` API keys for inference, and the gateway's token stack (#210, #212,
   #213) is parked, with evals through the gateway. The product API issues no
   inference-audience token, no `inference` or `inference:eval` scope, and
   `service:grad` gets neither. They return together with the gateway work:
   §6's gateway section and §7 step 3 describe it, and the worker already
   accepts token usage events (#207).
