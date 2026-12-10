# Data model

- status: current implementation authority
- date: 2026-08-15
- architecture: [ARCHITECTURE.md](ARCHITECTURE.md)

This is the canonical seed data model for the exact-model product. Database
migrations, runtime schemas and API contracts must preserve the authorities,
invariants and boundaries defined here. A migration may add implementation
details such as indexes and constraint names, but it must not introduce a new
domain model or change an accepted invariant without first updating this
document.

The model deliberately excludes the old routing, fleet, trace, recommendation,
research and third-party-provider concepts.

## Accepted launch decisions

- OpenRouter is an internal `distribution_channel` organization with its own
  workspace and API key. It does not need separate channel credential, catalog,
  balance or usage tables.
- PostgreSQL owns the global hosted-model catalog, pricing, availability and
  durable model-deployment registry. Git owns the infrastructure declarations
  that create the corresponding SGLang workloads, not a second routing record.
- Prompts and responses are kept only when a workspace enables trace capture,
  as generation contents in regional S3 batches with 180-day default retention. No
  database table holds them. See [TRACES_PLAN.md](TRACES_PLAN.md).
- Organization membership is the human authorization boundary. Workspaces are
  policy and cost-attribution boundaries available to all active members.
- Prepaid and invoiced organizations share the same account, lease,
  finalization, and settlement records. Billing mode changes admission:
  prepaid balance limits serving, while invoiced balance is accounting-only at
  launch. All internal monetary values use integer nano-USD.

## Global conventions

- Application IDs are UUIDv7. Public model IDs are stable bounded lowercase
  text identifiers. The gateway converts request model IDs to ASCII lowercase
  before resolving catalog aliases. Aliases are lowercase names unique across
  models and cannot shadow a non-retired model ID. An alias may replace a retired
  model ID; routing, responses and accounting use the canonical ID.
- PostgreSQL timestamps are `timestamptz` in UTC; ClickHouse timestamps are `DateTime64` in UTC.
- Every internal monetary value and unit price is an integer nano-USD. Money field names omit the unit suffix: use `balance`, `amount`, `balance_after`, `charge`, `unit_price` and `cost` rather than unit-suffixed alternatives.
- Monetary storage uses signed `bigint`/`Int64` unless explicitly constrained nonnegative. Floating-point arithmetic is forbidden; calculations use checked integer intermediates before conversion to the stored range.
- Enums are constrained `text`, not PostgreSQL enum types.
- API keys contain 256 random bits and are stored only as SHA-256 `bytea` digests; raw secrets are shown once and never persisted.
- Mutable PostgreSQL records have `updated_at`; immutable PostgreSQL and ClickHouse records do not.
- No generic `metadata`, arbitrary tags or universal soft-delete fields. `organizations.metadata` is the one exception: a closed, versioned Zod document with no arbitrary keys.
- JSON is allowed only where a versioned Zod schema defines a closed shape.
- Every tenant query includes `organization_id` and, where applicable, `workspace_id`.
- The TypeScript application owns PostgreSQL and queries ClickHouse for product analytics. Rust consumes serving projections and emits versioned generation events; it does not contain product repositories.
- Valkey is the only synchronous internal state dependency for every inference request, including OpenRouter and direct API keys. PostgreSQL and ClickHouse are never queried on the inference path.

# PostgreSQL models

## Authentication

The first four tables are generated and owned by Better Auth. We map its logical camel-case fields to snake-case PostgreSQL columns and pin the generated schema in migrations.

### 1. `users`

| Field            | Type        | Null | Rules                                         |
| ---------------- | ----------- | ---- | --------------------------------------------- |
| `id`             | uuid        | no   | Primary key                                   |
| `name`           | text        | no   | Bounded display name                          |
| `email`          | text        | no   | Normalized; unique case-insensitively         |
| `email_verified` | boolean     | no   | Default false                                 |
| `is_staff`       | boolean     | no   | Default false; controlled staff portal access |
| `image_url`      | text        | yes  | Profile image URL                             |
| `created_at`     | timestamptz | no   | Creation time                                 |
| `updated_at`     | timestamptz | no   | Last mutation time                            |

Verified `is_staff` users can administer all customer organizations without membership rows. Other users require active organization membership to access its workspaces. Staff status is not writable through public authentication or profile APIs. Impersonation uses the target user’s memberships and records its staff actor separately.

### 2. `sessions`

| Field                     | Type        | Null | Rules                                                    |
| ------------------------- | ----------- | ---- | -------------------------------------------------------- |
| `id`                      | uuid        | no   | Primary key                                              |
| `user_id`                 | uuid        | no   | FK `users.id`                                            |
| `token`                   | text        | no   | Unique; Better Auth-managed                              |
| `expires_at`              | timestamptz | no   | Session expiry                                           |
| `impersonated_by`         | uuid        | yes  | Staff actor; FK `users.id`, cascade on deletion          |
| `impersonator_session_id` | uuid        | yes  | Original staff session; revalidated during impersonation |
| `ip_address`              | inet        | yes  | Better Auth-managed                                      |
| `user_agent`              | text        | yes  | Bounded                                                  |
| `created_at`              | timestamptz | no   | Creation time                                            |
| `updated_at`              | timestamptz | no   | Last mutation time                                       |

### 3. `accounts`

| Field                      | Type        | Null | Rules                     |
| -------------------------- | ----------- | ---- | ------------------------- |
| `id`                       | uuid        | no   | Primary key               |
| `user_id`                  | uuid        | no   | FK `users.id`             |
| `account_id`               | text        | no   | Provider account ID       |
| `provider_id`              | text        | no   | Initially `credential`    |
| `access_token`             | text        | yes  | OAuth only                |
| `refresh_token`            | text        | yes  | OAuth only                |
| `id_token`                 | text        | yes  | OAuth only                |
| `access_token_expires_at`  | timestamptz | yes  | OAuth only                |
| `refresh_token_expires_at` | timestamptz | yes  | OAuth only                |
| `scope`                    | text        | yes  | OAuth only                |
| `password`                 | text        | yes  | Better Auth password hash |
| `created_at`               | timestamptz | no   | Creation time             |
| `updated_at`               | timestamptz | no   | Last mutation time        |

Email/password is the launch path, so the OAuth fields are initially null.

### 4. `verifications`

| Field        | Type        | Null | Rules                                  |
| ------------ | ----------- | ---- | -------------------------------------- |
| `id`         | uuid        | no   | Primary key                            |
| `identifier` | text        | no   | Email/purpose identity                 |
| `value`      | text        | no   | Better Auth-managed verification value |
| `expires_at` | timestamptz | no   | Expiry                                 |
| `created_at` | timestamptz | no   | Creation time                          |
| `updated_at` | timestamptz | no   | Last mutation time                     |

### 4a. `jwks`

Signing keys of Better Auth's JWT plugin. After the issuance switch in docs/AUTH_TOKENS.md, the plugin signs the OAuth provider's and the console's training tokens (`POST /api/v1/workspaces/{workspace_id}/training-tokens`: `grada_` + an ES256 `at+jwt`, `aud` = the training resource URL, ten minutes, `sub` = the user ID, `ws`, `org`, `client_id: gradiated-console`, `scope: training`; no `role`, which grad reads per request) and the product's service tokens for grad's internal listener (five minutes, `sub = service:<name>`, `ws`, `scopes`). The plugin creates the first key on first use and a new one every 90 days; `GET /api/auth/jwks` publishes the public keys, including retired ones for 30 days.

During the token rollout, the product API and MCP continue to accept live opaque OAuth access tokens through `oauth_access_tokens`. With `OAUTH_LEGACY_TOKEN_ISSUANCE=true` (the rollout default), console training tokens are ten-minute bare ES256 JWTs with `aud: training`, `sub: user:<user ID>`, `ws`, `org`, and `role`. Set it to `false` after both services are fully deployed. Older access tokens keep their original expiry and are subject to workspace membership checks.

| Field         | Type        | Null | Rules                                            |
| ------------- | ----------- | ---- | ------------------------------------------------ |
| `id`          | uuid        | no   | Primary key; the JWT `kid`                       |
| `public_key`  | text        | no   | Public JWK                                       |
| `private_key` | text        | no   | Private JWK, encrypted with `BETTER_AUTH_SECRET` |
| `alg`         | text        | yes  | `ES256`                                          |
| `crv`         | text        | yes  | Curve, when the algorithm names one              |
| `created_at`  | timestamptz | no   | Creation time                                    |
| `expires_at`  | timestamptz | yes  | When the key stops signing                       |

## Organizations and workspaces

### 5. `organizations`

Direct customers and distribution channels such as OpenRouter use the same organization boundary.

| Field              | Type        | Null | Rules                                       |
| ------------------ | ----------- | ---- | ------------------------------------------- |
| `id`               | uuid        | no   | Primary key                                 |
| `kind`             | text        | no   | `customer`, `distribution_channel`          |
| `name`             | text        | no   | Bounded display name                        |
| `slug`             | text        | no   | Unique; `^[a-z0-9][a-z0-9-]{0,37}[a-z0-9]$` |
| `status`           | text        | no   | `active`, `suspended`                       |
| `auto_join_domain` | text        | yes  | Lowercase email domain; unique when present |
| `onboarded_at`     | timestamptz | yes  | When the owner finished first-run setup     |
| `metadata`         | jsonb       | no   | Closed versioned document; see below        |
| `created_at`       | timestamptz | no   | Creation time                               |
| `updated_at`       | timestamptz | no   | Last mutation time                          |

OpenRouter is an internal `distribution_channel` organization and is not visible in the customer organization chooser.

The organization `slug` prefixes its private model names, as in `acme/support-triage`. An organization created during signup starts with a random 16-character slug, and its owner chooses the real one during onboarding; one created from the console asks for its slug up front. In both cases the console suggests a slugified form of the organization name and the owner can edit it; a slug held by another organization is refused so they can pick again. Admins can change it in settings until the organization has its first model (a private model or its own hosted model), after which it is fixed so model names never stop resolving. Fixed platform names (`gradiated`, `openai`, `anthropic`, `api`, ...) and the author segment of every hosted catalog id (`google`, `qwen`, ...) are reserved, so a private name never shadows a catalog id. Migration 0030 gives existing organizations a slug from their name, with `-2`, `-3`, ... on collisions and an `-org` suffix for reserved or too-short names.

A new user's signup organization has a null `onboarded_at`, and the console asks its owner to name it before continuing. An owner or admin may set `auto_join_domain` only to the domain of their own verified email, and only when that domain is not a free or disposable email provider. When a user signs up with a verified email at a claimed domain of an active customer organization, they join it as a `member` and no personal organization is created. One organization may claim a domain.

`metadata` defaults to `{"schema_version": 1}` and is parsed with `OrganizationMetadataSchema` from `@gradiated/contracts` on every read and write; unknown keys are rejected. Its only key is `training_onboarding`, the post-training onboarding record:

| Key                                         | Type     | Rules                                                  |
| ------------------------------------------- | -------- | ------------------------------------------------------ |
| `training_onboarding.nda.document_id`       | text     | PandaDoc document that PandaDoc confirmed as completed |
| `training_onboarding.nda.template_version`  | text     | NDA template version it was signed against             |
| `training_onboarding.nda.signed_at`         | ISO time | PandaDoc completion time                               |
| `training_onboarding.submitted_at`          | ISO time | Set once when an admin starts the project              |
| `training_onboarding.submitted_by`          | uuid     | The admin who submitted                                |
| `training_onboarding.submission_claimed_at` | ISO time | A submission in flight; expires after two minutes      |
| `training_onboarding.contact_channel`       | text     | `slack`, `email`                                       |

The organizations store merges changes into `metadata.training_onboarding` only. The NDA is recorded when the API reads a completed, organization-bound PandaDoc document, and replaced only for a new template version. A submission is recorded at most once. Onboarding notes are delivered to Slack or the Gradiated team email at submission and are not stored. `onboarded_at` is unrelated: it still means the owner finished first-run console setup.

### 6. `organization_members`

Primary key: `(organization_id, user_id)`.

| Field             | Type        | Null | Rules                 |
| ----------------- | ----------- | ---- | --------------------- |
| `organization_id` | uuid        | no   | FK `organizations.id` |
| `user_id`         | uuid        | no   | FK `users.id`         |
| `role`            | text        | no   | `admin`, `member`     |
| `status`          | text        | no   | `active`, `suspended` |
| `created_at`      | timestamptz | no   | Creation time         |
| `updated_at`      | timestamptz | no   | Last mutation time    |

Admins manage members, invitations, workspaces, organization settings, training and billing. Members use the console, see billing, and create API keys; they can revoke only the keys they created. Whoever creates an organization becomes its admin, and people who join through domain auto-join or an invitation get the invited role (the console offers admin by default). Admins cannot change or remove their own membership, so every customer organization keeps at least one admin. Removing a member deletes the row. Distribution-channel organizations do not require human members.

### 7. `invitations`

| Field             | Type        | Null | Rules                                 |
| ----------------- | ----------- | ---- | ------------------------------------- |
| `id`              | uuid        | no   | Primary key                           |
| `organization_id` | uuid        | no   | FK `organizations.id`                 |
| `email`           | text        | no   | Normalized lowercase                  |
| `role`            | text        | no   | `admin`, `member`                     |
| `token_digest`    | bytea       | no   | Unique; raw token never stored        |
| `expires_at`      | timestamptz | no   | Seven days after issue or resend      |
| `accepted_at`     | timestamptz | yes  | Mutually exclusive with `revoked_at`  |
| `revoked_at`      | timestamptz | yes  | Mutually exclusive with `accepted_at` |
| `created_by`      | uuid        | no   | FK `users.id`                         |
| `created_at`      | timestamptz | no   | Creation time                         |
| `updated_at`      | timestamptz | no   | Last mutation time                    |

An invitation is pending until it is accepted or revoked; expiry is derived from `expires_at`. There is at most one pending invitation per organization and normalized email, so inviting the same address again or resending replaces its token and expiry instead of adding a row. Accepting requires a signed-in user whose verified email matches and inserts the membership in the same transaction. A user who signs up with a verified email that has pending invitations joins those organizations instead of receiving a personal organization.

### 7a. `integrations`

One table for every connection to an external provider:

- **Installs** (`github`, `slack`) are organization-wide (`workspace_id` null). No credentials are stored: Slack uses Gradiated's bot token from configuration and GitHub App tokens are minted on demand.
- **Training integrations** (`langfuse`, `langsmith`, `braintrust`, `posthog`, `huggingface`, `wandb`, `mlflow`) belong to one workspace and hold a name, an https host and sealed credentials. grad uses them as trace sources, for Hugging Face imports and as training loggers, and references them by `id` from its own database.

| Field                     | Type        | Null | Rules                                                                                |
| ------------------------- | ----------- | ---- | ------------------------------------------------------------------------------------ |
| `id`                      | uuid        | no   | Primary key                                                                          |
| `organization_id`         | uuid        | no   | FK `organizations.id`                                                                |
| `workspace_id`            | uuid        | yes  | Training only; with `organization_id`, FK `workspaces(organization_id, id)`, cascade |
| `provider`                | text        | no   | `github`, `slack`, or a training provider                                            |
| `name`                    | text        | yes  | Training only; slug, unique per workspace                                            |
| `host`                    | text        | yes  | Training only; the https base URL, the only place its credentials go                 |
| `external_id`             | text        | yes  | Installs only: GitHub installation ID or Slack channel ID                            |
| `credentials_key_id`      | text        | yes  | Training only: `kms:<key>` or `local:<digest>`                                       |
| `credentials_nonce`       | bytea       | yes  | Training only: AES-256-GCM nonce                                                     |
| `credentials_ciphertext`  | bytea       | yes  | Training only: the credentials JSON, sealed with the ids as additional data          |
| `credentials_wrapped_key` | bytea       | yes  | Training only: the value's data key wrapped by KMS (null for a local key)            |
| `settings`                | jsonb       | no   | Installs: closed versioned per-provider Zod document; `{}` for training              |
| `status`                  | text        | no   | `pending`, `active`, `failing`, `revoked`                                            |
| `last_error`              | text        | yes  | Why the last test or sync failed                                                     |
| `last_checked_at`         | timestamptz | yes  | When the connection was last tested                                                  |
| `created_by`              | uuid        | yes  | FK `users.id`; null when created through grad (SDK, CLI, API key)                    |
| `created_at`              | timestamptz | no   | Creation time                                                                        |
| `updated_at`              | timestamptz | no   | Last mutation time                                                                   |

**Status.** `pending`: created or installed, not verified yet. `active`: it works. `failing`: the last test or sync failed. `revoked`: removed or uninstalled (installs only).

**Shapes.** CHECK constraints keep each kind honest:

- An install has `external_id` and no `workspace_id`.
- A training integration has `workspace_id`, `name`, `host` and credentials, and no `external_id`.

The GitHub/Slack store filters to their providers, and the training store to the training providers, so neither ever reads the other's rows.

**Installs.** `(provider, external_id)` is unique among unrevoked rows, so one installation or channel belongs to one organization. An organization has at most one unrevoked Slack row; it may have several GitHub rows. Slack `settings` hold `channel_name`, `invited_email` and `invited_at`; GitHub `settings` hold `account_login` and `repository_selection`. Both carry `schema_version: 1`.

The stored Slack row, not the channel purpose, is the proof that a channel belongs to an organization:

- It is inserted as `pending` as soon as Slack creates the channel, before its purpose is set.
- It becomes `active` once Slack confirms an invitation.
- It is revoked when Slack reports the channel archived or missing.

Each organization may send one Slack invitation per 10 minutes, claimed atomically through `invited_at`. A GitHub row is upserted as `active` when the submission rechecks the installation with GitHub.

**Training integrations.**

- Each seal uses a fresh KMS data key, with the workspace and integration ids as encryption context.
- Credentials are returned only to grad's `resolve`, and every resolve is logged.
- Writers send back a `version`, computed from the host and credentials nonce and never stored, so a stale write is refused.
- Archiving a workspace deletes its training integrations, and deleting it cascades; installs are untouched.

### 8. `workspaces`

| Field                   | Type        | Null | Rules                                                   |
| ----------------------- | ----------- | ---- | ------------------------------------------------------- |
| `id`                    | uuid        | no   | Primary key                                             |
| `organization_id`       | uuid        | no   | FK `organizations.id`                                   |
| `name`                  | text        | no   | Unique per organization, case-insensitively             |
| `is_default`            | boolean     | no   | Exactly one default workspace per organization          |
| `archived_at`           | timestamptz | yes  | Null while usable; archived workspaces cannot serve API |
| `trace_capture_enabled` | boolean     | no   | Content capture; defaults to true                       |
| `trace_retention_days`  | smallint    | no   | 30, 90 or 180; defaults to 180                          |
| `created_at`            | timestamptz | no   | Creation time                                           |
| `updated_at`            | timestamptz | no   | Last mutation time                                      |

In addition to the primary key, `workspaces` has a unique `(organization_id, id)` constraint. `api_keys(organization_id, workspace_id)` references that composite key, so PostgreSQL enforces that an API key and its workspace belong to the same organization rather than relying only on application checks.

A workspace is a policy and cost-attribution boundary, not an authorization boundary. Active organization members can access every workspace in their organization. Each organization is created with one default workspace; the product can hide workspace selection while only that workspace exists.

Workspaces group API keys, usage and captured generation content. Every unarchived workspace can access every active hosted model, with no workspace spend, rate or concurrency limits. Future model allowlists and per-model limits belong in a workspace-model policy table rather than on API keys.

Content capture is enabled by default for new workspaces with 180-day retention. Organization owners and admins can disable capture or choose a different retention period. Existing workspace settings are preserved. Retention changes apply only to new captures. Content reads enforce the retention recorded on each generation; S3 lifecycle expires batches by their retention tags. Archiving disables capture and blocks reads immediately. The worker deletes archived or deleted workspace content asynchronously, including late collector writes. See [TRACES_PLAN.md](TRACES_PLAN.md) for the storage and capture contract.

### 9. `api_keys`

Used by direct customers and OpenRouter.

| Field             | Type        | Null | Rules                                                                     |
| ----------------- | ----------- | ---- | ------------------------------------------------------------------------- |
| `id`              | uuid        | no   | Primary key                                                               |
| `organization_id` | uuid        | no   | FK `organizations.id`                                                     |
| `workspace_id`    | uuid        | no   | With `organization_id`, composite FK to `workspaces(organization_id, id)` |
| `name`            | text        | no   | Bounded display name                                                      |
| `digest`          | bytea       | no   | Unique SHA-256 digest of the canonical raw key                            |
| `expires_at`      | timestamptz | yes  | Optional expiry                                                           |
| `revoked_at`      | timestamptz | yes  | Irreversible manual revocation                                            |
| `hidden`          | boolean     | no   | Default false; true for playground credentials, which are not listed      |
| `scopes`          | text[]      | yes  | Null or empty grants the creator's role in full; a list narrows it        |
| `created_by`      | uuid        | yes  | FK `users.id`; null for system-created channels                           |
| `created_at`      | timestamptz | no   | Creation time                                                             |
| `updated_at`      | timestamptz | no   | Last mutation time                                                        |

The raw format is `grad_<32 random bytes encoded as base64url>`. Authentication computes SHA-256 over that complete canonical string and looks up the unique digest. High-entropy keys do not need a pepper or pepper rotation. Do not store the raw key, a display prefix, last four characters or `last_used_at`; the key name and creation time identify it in the product, and last use is derived from usage. A key is valid only when `revoked_at IS NULL` and `expires_at` is either null or in the future. Rotation creates a new key and sets `revoked_at` on the old one. Hidden keys are unique per member, workspace and name (`api_keys_hidden_owner_name_unique` on `(workspace_id, created_by, name) WHERE hidden`). The console playground upserts one named Playground, and each MCP OAuth client one named `MCP <client ID>`, so clients never rotate each other's key; each request rotates the key's digest and resets a one-hour expiry. It bills and logs like any other workspace key.

`scopes` narrows a key below its creator's role for the training platform; the console does not set it yet, so every key is null.

### 9a. `auth_principals_v1` (view)

The training platform (grad) authenticates `grad_` keys by reading this view with the login role `grad_auth_reader`, which has `SELECT` on the view and nothing else. The view is `security_barrier`, owned by the product migrations, and only gains columns; a breaking change ships `auth_principals_v2` next to it.

| Column         | Type        | Rules                                                               |
| -------------- | ----------- | ------------------------------------------------------------------- |
| `key_hash`     | bytea       | `api_keys.digest`; the lookup key                                   |
| `api_key_id`   | uuid        |                                                                     |
| `workspace_id` | uuid        |                                                                     |
| `org_id`       | uuid        |                                                                     |
| `org_slug`     | text        | The model namespace prefix                                          |
| `user_id`      | uuid        | The key's creator                                                   |
| `actor`        | text        | `key:<api_key_id>`                                                  |
| `role`         | text        | `admin` or `member`: the creator's role; verified staff are `admin` |
| `status`       | text        | `active` or `suspended`; grad accepts only `active`                 |
| `scopes`       | text[]      | `api_keys.scopes`                                                   |
| `expires_at`   | timestamptz | Null for no expiry                                                  |

Revoked, expired and hidden keys, and keys of non-customer organizations, have no row. `status` is `active` only while the organization is active, the workspace is not archived and the creator is an active member or verified staff, the same rules as the API's access checks. A removed member's keys therefore keep serving inference but stop working for training.

### 9b. `auth_members_v1` (view)

grad checks a user token's membership per request by reading this view with `grad_auth_reader`, under the same rules as `auth_principals_v1` (`security_barrier`, `SELECT` only, columns only added; a breaking change ships `auth_members_v2`).

| Column              | Type | Rules                                                                  |
| ------------------- | ---- | ---------------------------------------------------------------------- |
| `user_id`           | uuid | The lookup key, with `workspace_id`                                    |
| `workspace_id`      | uuid |                                                                        |
| `organization_id`   | uuid |                                                                        |
| `organization_slug` | text | The model namespace prefix                                             |
| `workspace_name`    | text |                                                                        |
| `role`              | text | `admin` or `member`: the membership's role; verified staff are `admin` |
| `status`            | text | `active` or `suspended`; grad accepts only `active`                    |

There is one row per member of a customer organization and workspace of that organization, and, as in the API's access checks, one for verified staff in every customer workspace. No row means not a member: a removed member has none. `status` is `active` only while the organization is active, the workspace is not archived and the membership is active or the user is verified staff.

## Model catalog

### 10. `models`

Global hosted-model catalog. The primary key is the immutable human-readable model identifier used in direct requests and returned to OpenRouter, for example `google/gemma-4-31b-it`. A row with no `organization_id` is a public catalog model; a row with one is that organization's own full custom model (see [Organization-owned models](#organization-owned-models)).

| Field                 | Type        | Null | Rules                                                                                  |
| --------------------- | ----------- | ---- | -------------------------------------------------------------------------------------- |
| `id`                  | text        | no   | Primary key; lowercase immutable model ID                                              |
| `name`                | text        | no   | Bounded customer-facing name                                                           |
| `status`              | text        | no   | `available`, `unavailable`, `retired`                                                  |
| `properties`          | jsonb       | no   | Closed Zod `ModelProperties` document                                                  |
| `aliases`             | text[]      | no   | Alternate request names; defaults to an empty array                                    |
| `openrouter_model_id` | text        | yes  | Exact OpenRouter `author/slug` of the same model; no `:variant` or `~` alias           |
| `organization_id`     | uuid        | yes  | FK `organizations.id`, restrict; the only organization that can call or list the model |
| `type`                | text        | no   | `chat` or `decision`, declared by the catalog definition; deployments must serve it    |
| `created_at`          | timestamptz | no   | Creation time                                                                          |
| `updated_at`          | timestamptz | no   | Last mutation time                                                                     |

The `openrouter_model_id` field remains in the catalog for compatibility.
Production fallback mappings and per-token upstream rates live in the gateway's
repo-owned [`fallback_routes.json`](../product/services/gateway/src/runtime/fallback_routes.json)
and are keyed by the canonical catalog model ID. A configured model can serve
with zero deployments.

`ModelProperties` is a closed, versioned Zod document inspired by OpenRouter's
current provider schema. It keeps model capabilities, limits, and prices in the
same modality-owned structure used to advertise the model, without storing the
OpenRouter wire response verbatim. Exact deployed model and tokenizer artifacts
belong to `model_deployments`, not to this customer-facing document.

| Property                 | Type                      | Rules                                      |
| ------------------------ | ------------------------- | ------------------------------------------ |
| `schema_version`         | integer                   | Initially `1`                              |
| `description`            | string                    | Bounded customer-facing description        |
| `released_at`            | timestamp nullable        | Upstream model release time                |
| `hugging_face_id`        | string nullable           | Upstream repository identity               |
| `quantization`           | string nullable           | Closed OpenRouter-compatible quantization  |
| `tokenizer`              | string nullable           | Tokenizer family exposed to OpenRouter     |
| `input_modalities`       | input-modality[]          | Nonempty typed modality documents          |
| `output_modalities`      | output-modality[]         | Nonempty typed modality documents          |
| `passthrough_parameters` | capability-descriptor map | Bounded request-scoped extension allowlist |
| `deprecation_date`       | timestamp nullable        | Optional scheduled retirement              |

Every model declares its interface in the `type` column: `decision` for a
model served over SystemOne, `chat` for the rest. Each Git catalog definition
sets it, and migration 0036 backfilled existing rows (decision for Kev 9B,
Decider v1.2 and linden-1, as their definitions declare; chat otherwise). Only
releases of the matching protocol become a model's deployments: Kubernetes
reconciliation withdraws a pod of the other protocol, the worker logs
`deployment_protocol_refused`, and a direct deployment write is refused.
A model ID's type is fixed once written, as cached gateway records carry its
deployments: a definition that changes it is skipped as `type_changed` and the
row retired, and a direct write that changes it withdraws the deployments of
the other protocol. The column defaults to `chat` only so workers from before
it can keep writing existing rows during the rollout. The
public Models API returns it as `properties.type`, and probes use it. It is a
column, not part of `ModelProperties`, so the stored document keeps its closed
shape; the compiled `MODEL_CATALOG` keeps only display metadata.

The `external=true` pricing feed retains its legacy model-property shape without
`type`. Evaluation workers read `ExternalModelListSchema`, allowing old and new
workers and API replicas to overlap without losing external price snapshots.

The launch text input modality contains `supported_inputs.max_context_length`
and `max_prompt_length`, both expressed as positive token measures. Its pricing
entries use `prompt`, `cached_prompt`, and optional `cache_write`. The launch
text output modality contains its positive token `max_length`, positive
`default_length`, a `streaming` flag, `supported_parameters`, and pricing
entries for `completion` and optional `internal_reasoning`. `default_length`
cannot exceed `max_length`. The gateway sends `default_length` as the limit
when a request sets none, except for models it lists as open-limit (Kimi K3.1
Pro): those get no limit, so the runtime stops at the remaining context or its
own cap, which equals `max_length`. Runtime releases built before that cap
still receive `default_length`. The 630-second generation deadline still
applies, so an output that long needs a fast enough stream to finish. Each pricing entry has `unit = token` and a
nonnegative integer `cost` in nano-USD. Pricing types are unique within their
modality; `prompt`, `cached_prompt`, and `completion` are present in every
stored document.

The public API offers `flex`, `default`, and `fast` service tiers. The stored
model prices are the `default` prices. The gateway derives each effective
nano-USD unit price before admission. It uses `floor(default * 7 / 10)` for
`flex`, the stored price for `default`, and `floor(default * 3 / 2)` for
`fast`. It applies the ratio independently to `prompt`, `cached_prompt`,
`cache_write`, `completion`, and `internal_reasoning`. A derived unit price can
be zero. The Models API returns this global policy with the model catalog.

The Zod write schema is the normalization boundary. Before PostgreSQL is
written it materializes `schema_version = 1`, nullable catalog metadata,
`deprecation_date = null`, empty parameter maps, `streaming = true`, and an
output `default_length` of 1,024 tokens capped by `max_length`. If
`max_prompt_length` is omitted it becomes `max_context_length`; if
`cached_prompt` pricing is omitted it becomes the `prompt` price. When the
model advertises a `reasoning` parameter without a separate
`internal_reasoning` price, that price becomes the `completion` price. The
closed stored/read schema then requires this normalized shape. Consequently the
Valkey projection is complete and the Rust gateway never invents catalog
defaults or interprets missing fields.

Capability descriptors use the OpenRouter-inspired `range`, `integer`,
`boolean`, `enum`, or `unknown` grammar. Presence in `supported_parameters` or
`passthrough_parameters` is the public allowlist. The gateway applies scalar
bounds when the descriptor directly describes the wire value, preserves
qualified JSON unchanged, and leaves complex tool, content, structured-output,
and cross-field semantics to the pinned SGLang/model combination. Unadvertised
fields are rejected rather than silently dropped or blindly exposed from
SGLang's larger private protocol.

OpenRouter's `capacity` entries describe measured throughput, not context-window
or output-length limits. They are omitted at launch until the availability
service owns measured capacity. The provider response derives `id`, `name`,
`created`, and `is_ready` from relational model state and converts nano-USD
prices to exact decimal `cost_usd` strings. Discounts, free variants,
OpenRouter aliases, datacenter declarations, and compliance declarations are
not stored until the product implements them. This is a cohesive domain
document, not arbitrary metadata.

The TypeScript API service owns model changes. After a price or status mutation commits, it reloads the current row from the PostgreSQL primary and synchronously projects it to Valkey before reporting success. A capacity monitor or operator may set `status = 'unavailable'` when qualified GPU capacity is unavailable and restore `available` when service is ready. Rust receives the current `GatewayModel` through Valkey and rejects unavailable, retired or unknown model IDs before GPU work.

## Billing

### 11. `billing_accounts`

One record per organization.

| Field                      | Type        | Null | Rules                                         |
| -------------------------- | ----------- | ---- | --------------------------------------------- |
| `organization_id`          | uuid        | no   | PK and FK `organizations.id`                  |
| `mode`                     | text        | no   | `prepaid`, `invoiced`                         |
| `stripe_customer_id`       | text        | yes  | Unique when present                           |
| `balance`                  | bigint      | no   | Signed account position                       |
| `stripe_payment_method_id` | text        | yes  | Saved card for top-ups and auto top-up        |
| `auto_top_up_enabled`      | bool        | no   | Default false; prepaid with a saved card only |
| `auto_top_up_threshold`    | bigint      | yes  | Top up when the balance falls below this      |
| `auto_top_up_amount`       | bigint      | yes  | Positive amount per auto top-up               |
| `created_at`               | timestamptz | no   | Creation time                                 |
| `updated_at`               | timestamptz | no   | Last mutation time                            |

PostgreSQL owns the durable posted balance, while Valkey owns the synchronous balance including terminal usage not yet posted to PostgreSQL. Inference never reads this row. For a prepaid organization, `balance` is its remaining prepaid funds and Stripe top-ups replenish it; a nonpositive value blocks new admission. For an invoiced organization such as OpenRouter, `balance` is its net accounting position: it starts at zero, usage makes it negative, and payments or operator credits move it back toward zero. Invoiced admission ignores this value at launch. Prepaid final in-flight generations may move the balance slightly below zero, and chargebacks or adjustments may also make it negative. An invoiced organization is stopped explicitly with `organizations.status = 'suspended'`, not implicitly through its balance.

An admin enters a card in the console through Stripe's Payment Element, which confirms a card-only SetupIntent; the API then checks that the SetupIntent belongs to the organization, saves its payment method and makes it the Stripe customer's default. Paying a top-up through Checkout also keeps and saves the card. Changing the card replaces it the same way. If the default card changes in Stripe, the `customer.updated` webhook reads the customer's current default from Stripe and copies it here; if the default was removed, it clears the saved card and turns auto top-up off. Only the Stripe customer and payment method IDs are stored: the API reads the card's brand, last four digits and expiry from Stripe when it returns the billing account, caching them in Valkey for 60 seconds, and shows the card as on file without details if Stripe is unreachable. The reason shown after a failed auto top-up is the `failure` of the organization's latest `auto_top_up` card charge.

### 12. `balance_transactions`

Immutable history of durable balance movements. This is a customer wallet ledger, not a general double-entry accounting system.

| Field              | Type        | Null | Rules                                                                       |
| ------------------ | ----------- | ---- | --------------------------------------------------------------------------- |
| `id`               | uuid        | no   | Primary key                                                                 |
| `organization_id`  | uuid        | no   | FK `organizations.id`                                                       |
| `type`             | text        | no   | `topup`, `usage`, `refund`, `chargeback`, `credit`, `payment`, `adjustment` |
| `amount`           | bigint      | no   | Signed, nonzero balance change                                              |
| `balance_after`    | bigint      | no   | Account balance after this movement                                         |
| `source_type`      | text        | no   | Closed source allowlist                                                     |
| `source_id`        | text        | no   | Source object or derived `<slot_id>:<organization_id>`                      |
| `period_start`     | timestamptz | yes  | Aggregated usage only                                                       |
| `period_end`       | timestamptz | yes  | Aggregated usage only; after `period_start`                                 |
| `generation_count` | bigint      | yes  | Positive for aggregated usage                                               |
| `created_by`       | uuid        | yes  | FK `users.id`; manual credits and adjustments only                          |
| `created_at`       | timestamptz | no   | Movement time                                                               |

`(source_type, source_id)` is unique and is the idempotency boundary. Source types are `stripe_checkout_session`, `stripe_invoice`, `stripe_refund`, `stripe_dispute`, `generation_settlement_batch`, `openrouter_payment`, `operator` and `usage_event`.

A `usage_event` movement is one priced increment of training usage that grad pushed to the training listener (see [Training usage](#training-usage)); its `source_id` is the grad `event_id`. The gateway replays it into the operational balance like any other non-settlement movement, so admission sees training spend.

A balance mutation locks the account row, inserts the immutable movement and updates `billing_accounts.balance` in one PostgreSQL transaction. Positive amounts add funds and negative amounts consume funds. Usage is aggregated from launch: every terminal generation belongs to one global settlement slot derived from its Valkey Stream ID. All organizations share that slot. For each organization with nonzero usage in the slot, the PostgreSQL settlement worker posts one `generation_settlement_batch` movement whose negative amount is the sum of its generation charges and whose `generation_count` counts those charged generations. Individual generations remain queryable in ClickHouse. An organization with only zero-charge generations produces no PostgreSQL balance transaction.

The settlement loop runs inside the TypeScript `worker` deployment. One pod holds a PostgreSQL session advisory lock and acts as leader; standby pods periodically retry, and loss of the database session releases the lock automatically. Launch uses five-minute global slots. A slot ID is a fixed-width, chronologically sortable string containing its UTC start, duration and settlement schema version, for example `20260815T123000Z-300s-v1`. The end is derived from the encoded start and duration. The PostgreSQL source ID for one organization's posting is deterministically `<settlement_slot_id>:<organization_id>`.

On startup, the leader reads the greatest `period_start` where `source_type = 'generation_settlement_batch'`, derives that global slot and resumes it inclusively. If none exists, it asks ClickHouse for the earliest eligible slot. For each slot, one ClickHouse query first collapses retries by generation `id`, then groups the materialized `charge` by materialized `organization_id`. The worker derives every nonzero organization's source ID, queries PostgreSQL for the existing IDs, and computes the missing organizations in memory. Each missing organization is handled in its own short transaction: lock its billing account, insert the immutable usage transaction and update `billing_accounts.balance` only if the insert succeeds. The worker verifies that every nonzero organization in the slot exists in PostgreSQL before moving to the next slot.

The financial query is permanently duplicate-safe and does not depend on ClickHouse retaining insert-deduplication tokens:

```sql
SELECT
    settlement_slot_id,
    organization_id,
    sum(charge) AS total_charge,
    countIf(charge > 0) AS generation_count,
    max(financial_variants) AS max_financial_variants
FROM
(
    SELECT
        id,
        any(settlement_slot_id) AS settlement_slot_id,
        any(organization_id) AS organization_id,
        any(charge) AS charge,
        uniqExact(tuple(settlement_slot_id, organization_id, charge)) AS financial_variants
    FROM generations
    WHERE settlement_slot_id = {slot_id:String}
    GROUP BY id
)
GROUP BY settlement_slot_id, organization_id;
```

The worker requires `max_financial_variants = 1` for every result before opening any PostgreSQL transaction. Exact retry duplicates have one distinct `(slot, organization, charge)` tuple and collapse to one logical generation. If duplicate rows for one generation ID disagree on any financial value, the worker emits a high-severity metric and blocks the complete slot for operator review rather than choosing a value. Do not create a ClickHouse projection at launch; add one ordered by `(settlement_slot_id, organization_id, id)` only when measured settlement-query cost justifies it.

The unique `(source_type, source_id)` constraint makes the complete process idempotent. A crash before, during or after a slot causes inclusive replay: completed organizations are skipped and missing organizations are posted. Because the worker never posts a later slot until the current one is complete, PostgreSQL's latest settlement slot is a sufficient restart cursor and no checkpoint table is needed. A globally zero-charge slot has no PostgreSQL record and may be revisited after restart; replay is harmless and immediately advances.

A slot becomes eligible only after a conservative fixed settlement delay and after the ClickHouse ingestion consumer's contiguous acknowledged Valkey Stream watermark has passed the slot's derived end. Settlement is therefore eventually current by the ingestion delay, settlement delay and polling interval rather than synchronously current. There is no settlement checkpoint, batch manifest, ClickHouse update, cross-database join, routine 24-hour rescan or Kafka topic. A periodic reconciliation query may audit recent ClickHouse totals against PostgreSQL, but it is not the normal cursor path. If one settlement worker can no longer keep up, page the organizations within a slot; shard settlement leadership only after measurements require it.

Stripe owns pending, failed and abandoned Checkout Sessions. The application creates a server-priced Checkout Session carrying the organization identity, and Checkout creates a paid invoice for it so the Stripe billing portal lists every top-up. A signed successful-payment webhook inserts a `topup` movement keyed by the Checkout Session ID. The handler returns success only after the PostgreSQL transaction commits; Stripe retries failures, and the source uniqueness constraint makes duplicate delivery harmless. Refund and dispute webhooks use their Stripe object IDs in the same way. There is no local top-up-intent or webhook-inbox table.

### 12a. `top_up_charges`

One charge of an organization's saved card, made through a Stripe invoice.

| Field                      | Type        | Null | Rules                                               |
| -------------------------- | ----------- | ---- | --------------------------------------------------- |
| `id`                       | uuid        | no   | Primary key; prefix of every Stripe idempotency key |
| `organization_id`          | uuid        | no   | FK `organizations.id`                               |
| `reason`                   | text        | no   | `top_up` (an admin paid) or `auto_top_up`           |
| `status`                   | text        | no   | `pending`, `succeeded`, `failed`                    |
| `amount`                   | bigint      | no   | Positive amount charged                             |
| `stripe_customer_id`       | text        | no   | Customer charged                                    |
| `stripe_payment_method_id` | text        | no   | Payment method charged                              |
| `stripe_invoice_id`        | text        | yes  | Unique when present                                 |
| `failure`                  | text        | yes  | Stripe's decline message                            |
| `created_by`               | uuid        | yes  | FK `users.id`; the admin for `top_up`               |
| `created_at`               | timestamptz | no   | Claim time                                          |
| `updated_at`               | timestamptz | no   | Last status change                                  |

An organization has at most one `pending` charge of either reason. A charge creates a draft invoice, records its ID, adds one line item, finalizes it and pays it off-session with the saved card. Each step reuses an idempotency key derived from the row ID, so a retry after a crash or a Stripe outage resumes the same invoice instead of charging twice. A paid invoice posts a `topup` with source `stripe_invoice`, and the `invoice.paid` webhook posts the same source idempotently if the charging process stops first. A decline voids the invoice and marks the row `failed`; for `auto_top_up` it also turns auto top-up off and records Stripe's reason, so a failing card is never retried automatically. Workers retry pending rows older than two minutes and resolve rows older than 23 hours by reading the invoice, before Stripe forgets the idempotency keys. An `invoice.payment_failed` webhook fails a pending row whose payment Stripe accepted and later declined.

Every worker polls accounts with auto top-up enabled. A claim locks the billing account row, reads the operational Valkey balance plus any PostgreSQL credits the gateway has not applied yet, and inserts a `pending` `auto_top_up` row only when that balance is below the threshold and the organization has fewer than `AUTO_TOP_UP_MAX_PER_HOUR` auto top-ups in the last hour. Worker metrics count charges by reason and outcome, the oldest pending charge and rate-limited claims; alerts fire on declined auto top-ups, repeated charge errors, a charge pending for thirty minutes and a rate-limited organization.

### 12b. Training usage

`price_lists` (`id` `pv_…`, `product` `training`, `effective_at`, `placeholder`) and `price_list_items` (`price_list_id`, `sku` `train:<base model>` or `inference:<gateway model>`, `unit` `token`, `price_nano_usd_per_million`) are immutable price versions; a price change inserts a new version. The current version of a product is the latest with `effective_at <= now()`. Earlier seed versions (`pv_training_2026_11_*_placeholder`) carried `placeholder = true`; `pv_training_2026_12_10` replaces them with production training prices (`placeholder = false`). Its `inference:` SKUs are blended prompt and completion prices that grad uses only to estimate evals and to decide which judges it allows; ingest bills only `train:` SKUs.

grad calls the API's private training listener for prices, a balance check and usage ingest. Ingest checks each event's amount as `round_half_up(quantity × price / 10^6)` against the version it names, posts one `usage_event` balance transaction per nonzero event in one PostgreSQL transaction, and then inserts the events into ClickHouse `usage_events`. A replayed event posts nothing; a replay with different values is refused. Only `product = training` events with `train:` SKUs are accepted, so the eval inference that the gateway bills as generations is never billed twice.

## PostgreSQL-to-Valkey synchronization

There is no projection queue or outbox table. Most serving projections are low-volume, level-triggered copies of current PostgreSQL state. After an ordinary control-plane mutation commits, the TypeScript application reloads the latest authoritative row from the PostgreSQL primary, updates its stable Valkey key and reports success only after Valkey acknowledges. If projection fails, the operation returns `503`; retrying projects the already-committed current state.

Projection behavior is explicit by state:

| Valkey state                                                                                 | Ordinary synchronization rule                                                                                                                       |
| -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GatewayCredential`                                                                          | Replace from the current PostgreSQL API-key row.                                                                                                    |
| `GatewayWorkspace`                                                                           | Replace from the current PostgreSQL workspace row.                                                                                                  |
| `GatewayModel`                                                                               | Replace from the current PostgreSQL model row and all of its deployment rows.                                                                       |
| `GatewayAccount.organization_id`, `organization_kind`, `organization_status`, `billing_mode` | Replace the selected nonmonetary hash fields from current PostgreSQL state.                                                                         |
| `GatewayAccount.balance`                                                                     | Never overwrite from the current PostgreSQL row during ordinary operation; apply eligible PostgreSQL `balance_transactions` exactly once as deltas. |

This distinction prevents an account metadata update or periodic reconciliation
from erasing finalized Valkey usage that has not yet reached PostgreSQL.

PostgreSQL is authoritative for identity, the catalog and prices, and the gateway reads it through a Valkey cache. Every change, restrictive or permissive, is a committed PostgreSQL write and needs no serving-state write beside it. A restriction takes effect once the cached record's lifetime elapses, so revocation, suspension, model unavailability and price changes are bounded by that lifetime rather than by a projection succeeding. Key creation, model creation and top-ups are visible as soon as they commit, because a record PostgreSQL does not have is never cached. Invoiced balance movements remain accounting changes and do not change serving admission.

No reconciliation loop is required for identity, the catalog or prices: a Valkey loss costs cache misses, and the next read repopulates from PostgreSQL. The operational balance is the exception, because settlement moves it in Valkey before it posts to PostgreSQL. The gateway seeds an absent account hash from `billing_accounts.balance`, stores the source timestamp that seed included, and applies later ledger entries past that watermark exactly once.

PostgreSQL-originated money changes reach the operational balance through the gateway, from immutable `balance_transactions` and a versioned Lua script. The script atomically adds the PostgreSQL transaction ID to `AppliedBalanceTransactionIds` and changes `GatewayAccount.balance` only when the ID was newly added, so a repeated or concurrent apply cannot count the same top-up, payment, refund, chargeback or operator adjustment twice. It reads past a watermark that only moves forward and never overwrites an operational balance containing terminal usage not yet posted to PostgreSQL. A top-up therefore lands on the organization's next request, which is the only moment the balance has to be right. Valkey-originated `generation_settlement_batch` postings do not echo back into Valkey and are never added to this set because Rust already applied their charges.

The reconciler exports its last-success time, failures and mismatches as metrics. Missing or unavailable required projection state rejects every request. Do not add CDC, Debezium, Kafka, a projection queue or a standalone projector at launch.

## 13. `model_deployments`

Durable registry of concrete runtime deployments for hosted models. One model
may have multiple rows. The gateway combines these rows with fresh deployment
status from Valkey. It uses rendezvous hashing for stable placement and one
shared concurrency lease for admission.

| Field          | Type        | Null | Rules                                                      |
| -------------- | ----------- | ---- | ---------------------------------------------------------- |
| `id`           | uuid        | no   | Primary key; stable deployment identity                    |
| `model_id`     | text        | no   | FK `models.id`                                             |
| `status`       | text        | no   | `available`, `unavailable`, `draining`                     |
| `provider`     | text        | no   | GPU provider identifier                                    |
| `region`       | text        | no   | Provider region identifier                                 |
| `fault_domain` | text        | no   | Failure boundary used for retry placement                  |
| `service_url`  | text        | no   | Bounded private or restricted absolute HTTP(S) runtime URL |
| `release`      | jsonb       | no   | Closed Zod `ModelDeploymentRelease` document               |
| `created_at`   | timestamptz | no   | Creation time                                              |
| `updated_at`   | timestamptz | no   | Last durable mutation                                      |

`ModelDeploymentRelease` contains `schema_version`, initially `1`, plus
`runtime_revision`, `model_path`, `model_revision`, `tokenizer_path`, and
`tokenizer_revision`. All identifiers are required and bounded even when the
tokenizer identity equals the model identity. `runtime_revision` is a native
SGLang source revision locally and an immutable runtime release identifier in
production. An explicit `protocol` of `system_one` selects native SystemOne
transport, and an absent `protocol` means the ordinary OpenAI chat transport;
it must identify the pinned Kev release and cannot serve Chat Completions.
This transport discriminator is included in the release digest, not stored in
an additional routing record.
Rust serializes this typed object canonically and hashes only it to produce the
`served_release_digest` captured by each admitted generation. Settlement names
what actually served: an adapter's own digest, the base release when the base
model served an adapter request without it, or
`sha256({"capacity":"fallback","model":<catalog_model_id>})` for external
fallback. The external usage event identifies the provider and its request ID.

There is no generic deployment metadata. A field that affects routing,
availability, capacity, compliance, or cost becomes an explicit column or part
of another closed versioned document. Volatile status remains in Valkey. It is
not a durable PostgreSQL field.

Git continues to own the Kubernetes/SGLang workload declaration that creates a
deployment. The deployment workflow registers the resulting route and exact
release in PostgreSQL only after the endpoint is ready, and marks the old row
`draining` before removal. Secret values and secret-location indirection never
appear in this table; the gateway reads the optional upstream credential from
the fixed `SGLANG_API_KEY` process secret. One gateway-wide hard generation
timeout applies to every model and defaults to 630 seconds.

Chat deployments support all three service tiers. Native SystemOne currently
supports only `default`; requests for `fast` or `flex` are rejected because
its tier scheduler is not implemented. Do not add service-tier
capability fields to `model_deployments`. The tiers share the same deployment
pool, release, capacity lease, and retry candidates. The runtime scheduler uses
request priority to give `fast` work precedence over `default` work and
`default` work precedence over `flex` work.

# ClickHouse models

ClickHouse Cloud on AWS stores the durable immutable terminal-generation history for customer usage, aggregate PostgreSQL settlement, spend analysis and inference performance. It is not the authority for current balances, credentials, in-flight leases or posted financial movements.

## 14. `generations`

One row per terminal model invocation. Direct and OpenRouter traffic share this table. `properties` is the canonical document for all generation facts other than row identity and ingestion time. Keep only `id`, `properties` and `ingested_at` as independently inserted source columns; derive the small set of query-critical dimensions as ClickHouse `MATERIALIZED` columns from JSON paths.

| Field                  | ClickHouse type                  | Storage      | Rules                                                                       |
| ---------------------- | -------------------------------- | ------------ | --------------------------------------------------------------------------- |
| `id`                   | UUID                             | stored       | Logical unique generation ID; UUIDv7                                        |
| `properties`           | JSON                             | stored       | Closed versioned `GenerationProperties`                                     |
| `ingested_at`          | DateTime64(6, 'UTC')             | stored       | ClickHouse ingestion time                                                   |
| `event_schema_version` | UInt16                           | materialized | Terminal-event envelope version                                             |
| `organization_id`      | UUID                             | materialized | PostgreSQL organization identity                                            |
| `workspace_id`         | UUID                             | materialized | PostgreSQL workspace identity                                               |
| `api_key_id`           | Nullable(UUID)                   | materialized | PostgreSQL API-key identity; null for a token                               |
| `credential_kind`      | LowCardinality(Nullable(String)) | materialized | `api_key`, `user_token` or `service_token`; `api_key` for events without it |
| `client_id`            | Nullable(String)                 | materialized | OAuth client of a token; null for API keys                                  |
| `model_id`             | LowCardinality(String)           | materialized | Exact requested hosted-model ID                                             |
| `settlement_slot_id`   | String                           | materialized | Shared chronological global settlement slot                                 |
| `status`               | LowCardinality(String)           | materialized | `succeeded`, `failed`, `cancelled`, `abandoned`                             |
| `charge`               | Int64                            | materialized | `properties.usage.charge`                                                   |
| `completed_at`         | DateTime64(6, 'UTC')             | materialized | Terminal time and partition timestamp                                       |

Use an append-only `MergeTree`, partitioned by `toYYYYMM(completed_at)` and initially ordered by `(organization_id, workspace_id, completed_at, id)`. UUIDv7 allows a point lookup to derive the likely time partition from the generation ID. Add a projection for another access pattern only after measurements justify it.

An event names its credential: an API key sets `api_key_id` (and may set `credential_kind: "api_key"`); a user or service token sets `api_key_id` to null (or omits it) and sets `credential_kind` and a non-empty `client_id`. ClickHouse migration 0004 makes the typed `api_key_id` path and column `Nullable(UUID)`; existing parts are converted when read or merged, and their keys are kept.

`estimated_joules` is an optional, nonnegative estimate of GPU energy for the
runtime request. SGLang integrates sampled power across its assigned GPUs and
shares it equally among overlapping generation requests after tokenizer
validation and dispatch, including time queued inside SGLang. It excludes idle periods without requests, CPU/network
and facility overhead. It is an attribution estimate, not a per-request meter.
The gateway accepts it from final runtime usage and persists it at the top level
of generation properties; generation log responses expose it as nullable energy
in joules. Missing, stale or invalid estimates do not affect generation or billing.
Older records omit it. Ship the accepting ingestion contract before enabling
emission from gateways, because older workers reject unknown properties.

`GenerationProperties` is a closed, versioned Zod-authored JSON document:

```text
{
  event_schema_version: integer,
  estimated_joules?: number | null,
  service_tier: "flex" | "default" | "fast",
  external_id: string | null,
  organization_id: uuid,
  workspace_id: uuid,
  api_key_id?: uuid | null,
  credential_kind?: "api_key" | "user_token" | "service_token",
  client_id?: string | null,
  model_id: string,
  served_release_digest: string,
  status: "succeeded" | "failed" | "cancelled" | "abandoned",
  streamed: boolean,
  pricing: {
    schema_version: integer,
    components: Array<{
      unit: string,
      quantity: integer,
      unit_price: integer,
      amount: integer
    }>
  },
  usage: {
    charge: integer,
    input_tokens: integer,
    cached_input_tokens: integer,
    cache_write_tokens: integer,
    output_tokens: integer,
    reasoning_tokens: integer
  },
  outcome: {
    finish_reason: string | null,
    error_code: string | null,
    usable_output_delivered: boolean,
    cancellation_owner: "client" | "server" | "runtime" | null
  },
  timing: {
    received_at: timestamp,
    started_at: timestamp | null,
    first_token_at: timestamp | null,
    completed_at: timestamp
  },
  settlement: {
    slot_id: string
  }
}
```

Version 2 requires `service_tier`. Version 1 omits it and means `default`.
Native SystemOne uses this same generation event with `service_tier: "default"`.
Its authoritative prefill usage has nonnegative safe-integer input tokens and
cached input no greater than input. Output, cache-write and reasoning quantities
are zero; answer serialization is not generated-token usage. No new event or
storage table is required. State, questions and answers remain request-local.
The optional 1..256 UTF-16-code-unit session ID selects affinity; otherwise the
gateway hashes the first 16 KiB of serialized state, scoped to workspace, model
and served release. Neither state nor session affinity introduces durable
customer-content storage.

`pricing` contains every effective price component used for the generation,
including configured zero-quantity or zero-price components. Terminal generation
units remain normalized as `input_token`, `cached_input_token`,
`cache_write_token`, `output_token`, or `reasoning_token`; model-catalog pricing
types map from `prompt`, `cached_prompt`, `cache_write`, `completion`, and
`internal_reasoning` respectively. Under the global nano-USD convention, each
component's `amount` is exactly `quantity * unit_price`, and all component
amounts sum exactly to `usage.charge`. Service-tier unit-price adjustment uses
the floor rule before this multiplication. No later monetary rounding occurs.
This preserves the complete billing calculation when the global model price
later changes without copying unrelated model descriptions, capabilities,
capacity, or availability.

The application validates the complete properties document before insertion; it is not arbitrary JSON. New optional properties and new closed schema versions do not require a ClickHouse table migration. The initial materialized columns exist because they define tenant filtering, ordering, common status filtering or PostgreSQL settlement. Add another materialized column from a JSON path only when a measured filtering, grouping or indexing pattern justifies it. The original value remains in `properties`, so a materialization is a query optimization rather than another source of truth.

One TypeScript ClickHouse-ingestion consumer group reads `GenerationSettled` from Valkey. For each event it derives the global `settlement.slot_id` from the Valkey Stream ID's time bucket and settlement schema. Every organization in that time bucket receives the same slot ID; ClickHouse materializes it for chronological reconciliation. The worker issues one logical insert per generation with ClickHouse `async_insert = 1` and `wait_for_async_insert = 1`; ClickHouse combines those inserts server-side. Retries use a generation-ID-based insert deduplication token as a normal-path optimization, but billing correctness never depends on the lifetime of that token. The worker acknowledges a stream entry only after ClickHouse confirms the asynchronous insert was flushed, uses `XAUTOCLAIM` to recover abandoned pending entries, moves a malformed entry (missing or garbled fields, properties that are not JSON, or an ID outside every settlement slot) to the untrimmed `generation-settled-dead:{settlement-0}` dead-letter stream, leaves an entry its schema rejects pending so the stream stalls until a worker that accepts it runs or an operator moves it to the dead-letter stream, and trims only through the contiguous acknowledged watermark. That watermark is derived from the consumer group's last-delivered ID and oldest pending ID rather than stored in another database table. Do not use `ReplacingMergeTree`, lifecycle updates or `FINAL` queries for the launch schema.

Do not store prompts, completions, arbitrary request JSON, credentials, private runtime URLs, or attempt arrays. One customer-visible generation can have one safe runtime retry. Generations have no TTL and are retained indefinitely at launch. Rely on ClickHouse Cloud's managed durability and backups initially; do not build a separate archival or export pipeline until retention, regulatory or recovery requirements justify one.

## 14a. `usage_events`

One row per priced usage increment, today from training. `balance_transactions` stays the money ledger; this table is the record of what was billed, for usage views, invoices and Metabase.

| Field             | ClickHouse type                     | Rules                                        |
| ----------------- | ----------------------------------- | -------------------------------------------- |
| `event_id`        | String                              | Globally unique; the idempotency key         |
| `organization_id` | UUID                                | Resolved from the workspace                  |
| `workspace_id`    | UUID                                |                                              |
| `product`         | LowCardinality(String)              | `training`                                   |
| `sku`             | LowCardinality(String)              | For example `train:qwen/qwen3-8b`            |
| `quantity`        | UInt64                              | In the SKU's unit                            |
| `amount_nano_usd` | Int64                               | The amount posted to the ledger              |
| `price_version`   | LowCardinality(String)              | The `price_lists.id` it was priced with      |
| `occurred_at`     | DateTime64(6, 'UTC')                | When the usage happened; the partition month |
| `subject_id`      | String                              | Run or eval ID                               |
| `tags`            | Map(LowCardinality(String), String) | For example `attempt`, `recipe_kind`         |
| `ingested_at`     | DateTime64(6, 'UTC')                | Default `now64(6)`                           |

The engine is `ReplacingMergeTree` ordered by `(organization_id, workspace_id, event_id)`, so a replayed event collapses into one row; readers that need exact totals before merges group by `event_id` or use `FINAL`.

# Inference event contracts

This versioned closed schema decouples Rust inference from ClickHouse and PostgreSQL. `GenerationSettled` is an entry in exactly one dedicated Valkey Stream at `generation-settled:{settlement-0}`, not a standalone Valkey key or durable table. It remains available for consumer replay until acknowledged and safely trimmed; ClickHouse becomes the durable per-generation record.

One atomic Valkey finalization consumes the generation's in-flight lease, subtracts its actual charge from the synchronous account balance and appends `GenerationSettled`. The lease is the one-time settlement token: only the finalizer that removes it may charge the account or append the event. There is no reservation event or settled-generation key.

The generation-ingest loop inside the TypeScript `worker` deployment consumes the stream into ClickHouse and acknowledges each entry only after ClickHouse confirms its insert. A separately supervised loop in the same worker pulls eligible global settlement slots from ClickHouse into PostgreSQL; it does not consume or acknowledge the Valkey Stream. These loops are not separate deployed services.

The stream has no TTL. Monitor pending-entry age, consumer lag and memory, alert well before capacity pressure, and fail closed on new inference admission if the unacknowledged backlog threatens the cache. Amazon ElastiCache Serverless for Valkey supplies a managed, replicated Multi-AZ transport, but this stream is not treated as a zero-loss financial archive. The accepted launch tradeoff is a rare bounded loss of revenue and telemetry if Valkey loses an unacknowledged event before ClickHouse has it; adding Kafka or another durable broker requires measured evidence that this risk is no longer acceptable.

## 15. `GenerationSettled`

The canonical terminal-generation event carries one generation identity and one closed properties document. Its `properties` has the `GenerationProperties` shape except for `settlement`, which cannot be known until Valkey assigns the Stream ID. The ClickHouse consumer derives and adds `settlement`, while ClickHouse supplies `ingested_at` and materializes query columns from the completed JSON document.

| Field           | Type                                        |
| --------------- | ------------------------------------------- |
| `generation_id` | uuid                                        |
| `properties`    | `GenerationProperties` without `settlement` |

# Valkey hot-path models

These models exist before any inference traffic is enabled. PostgreSQL projects OpenRouter and direct credentials, organization/workspace state, billing state and serving policy into Valkey. OpenRouter is an organization like any other and uses the identical credential, in-flight lease, admission, finalization and `GenerationSettled` script path. The billing-mode branch is explicit: `prepaid` balance gates admission and scales concurrency, while `invoiced` balance records the net accounting position and does not gate serving at launch.

## 16. `GatewayAccount`

Valkey key at seed: `account:{settlement-0}:<organization_id>`.

| Field                 | Type                               |
| --------------------- | ---------------------------------- |
| `organization_id`     | uuid                               |
| `organization_kind`   | `customer`, `distribution_channel` |
| `organization_status` | organization status                |
| `billing_mode`              | `prepaid`, `invoiced`              |
| `balance`                   | bigint                             |
| `cyber_access`              | boolean (`"true"`, `"false"`)      |
| `cyber_access_version`      | `organizations.cyber_access_version` monotonic counter |
| `cyber_access_seen_at`      | epoch milliseconds                                     |
| `cyber_access_refreshed_at` | epoch milliseconds                                     |

## 17. `GatewayWorkspace`

Valkey key: `workspace:<workspace_id>`.

| Field             | Type               |
| ----------------- | ------------------ |
| `organization_id` | uuid               |
| `workspace_id`    | uuid               |
| `archived_at`     | timestamp nullable |

## 18. `GatewayCredential`

Valkey key: `credential:<hex SHA-256 digest>`. The digest is the lookup key and is not duplicated in the value.

| Field             | Type               |
| ----------------- | ------------------ |
| `api_key_id`      | uuid               |
| `organization_id` | uuid               |
| `workspace_id`    | uuid               |
| `expires_at`      | timestamp nullable |
| `revoked_at`      | timestamp nullable |

## 19. `GatewayModel`

Valkey key: `model:v3:<id>`.

| Field                   | Type                       |
| ----------------------- | -------------------------- |
| `id`                    | string                     |
| `aliases`               | string[]                   |
| `name`                  | string                     |
| `status`                | model status               |
| `properties`            | `ModelProperties`          |
| `openrouter_model_id`   | string nullable            |
| `tokenizer`             | pinned tokenizer nullable  |
| `organization_id`       | uuid nullable              |
| `requires_cyber_access` | boolean                    |
| `deployments`           | `GatewayModelDeployment[]` |

This is the route-ready read of one PostgreSQL `models` row and all of its
`model_deployments` rows. Each `GatewayModelDeployment` contains `id`,
`status`, `provider`, `region`, `fault_domain`, `service_url`, and the closed
`ModelDeploymentRelease`. The gateway reads it through Valkey: a miss reads
PostgreSQL and caches the record for `GATEWAY_RECORD_CACHE_TTL_SECONDS`.
`/v1/models` enumerates model IDs from PostgreSQL. A missing route fails
closed. Records cached under earlier `model:<id>` or `model:v2:<id>` keys lack
ownership or `requires_cyber_access` fields, so a gateway enforcing them never
reads those older keys.

## 20. `DeploymentRuntimeStatus`

Valkey key: `deployment-status:{<served_release_digest>}`. This is a hash. The
field is `deployment_id`. The value is one closed status document.

The document contains `deployment_id`, `runtime_revision`, `received_at`,
`healthy`, `accepting_requests`, `reason_code` and an optional `active_requests`.
`accepting_requests` reports runtime safety only: KV pressure and draining.
`active_requests` reports the concurrent request limit that the engine itself
enforces, 1 to 4,096, from the runtime's `runtimes.json` entry. The gateway uses
it only as a routing weight; it never admits or rejects a request by it. The
gateway enforces no deployment concurrency limit. The engine owns admission.
The reader ignores unknown fields so a newer producer cannot break an older
gateway. A malformed document drops only its own deployment.
Desmond sends it every second. The ingest service checks provider ownership and
the durable runtime revision before it writes the field.

Timing values, as implemented:

| Stage                                | Value      |
| ------------------------------------ | ---------- |
| Desmond send interval                | 1 second   |
| Gateway in-memory status cache       | 1 second   |
| Gateway accepts status age           | 15 seconds |
| Valkey key TTL                       | 30 seconds |
| Desmond ready gate after last upload | 10 seconds |
| Future-dated tolerance               | 5 seconds  |

The key TTL is longer than the acceptance window. The gateway staleness check is
the binding limit, so the key can outlive its usability. The gateway also
rejects a `received_at` more than five seconds in the future.

## 21. `InFlightGenerationLease`

Valkey key at seed: `inflight:{settlement-0}:<organization_id>`. This is a sorted set, not a row or hash.

| Part   | Value              |
| ------ | ------------------ |
| member | `generation_id`    |
| score  | `lease_expires_at` |

Admission always verifies active organization state, protects settlement backlog, cleans old leases, and adds the new generation with `ZADD NX`. It counts unexpired members and rejects at `organization_concurrency_cap`, which defaults to 500 and applies to every billing mode. For `prepaid`, it additionally requires a positive remaining balance, derives `balance_funded_limit = ceil(balance / balance_per_concurrency_slot)`, and selects `min(organization_concurrency_cap, max(20, balance_funded_limit))`. Positive prepaid balances therefore allow at least 20 concurrent generations unless the configured organization cap is lower; zero or negative balances still reject admission. For `invoiced`, it ignores balance. SGLang's bounded runtime capacity remains the ultimate ceiling and may reject excess admitted demand with `429`.

The prepaid inputs are operational deployment configuration, not customer-facing product controls. `balance_per_concurrency_slot` only converts prepaid balance into a concurrency count above the 20-generation floor; it is not a reservation, request-cost estimate or hard downside bound. Admission does not compare a prepaid request's theoretical maximum charge with the current balance or per-slot amount because that would reject ordinary requests whose requested output ceiling is rarely reached. No money is reserved and the lease remains only a generation ID plus expiry. Concurrent prepaid generations can move the balance below zero before their terminal charges become visible, and subsequent prepaid requests are blocked until a top-up or operator credit makes the balance positive. Invoiced usage drives its accounting balance negative without affecting admission; suspension is the explicit stop.

At admission, Rust fixes `lease_expires_at` to the gateway's hard total-generation deadline plus a short finalization margin. It does not renew or extend the lease. Normal success, failure or cancellation finalizes and removes it immediately. If the process disappears, the orphaned lease consumes concurrency until that fixed expiry; expired members then stop counting and remain for a short grace period before cleanup so delayed finalization can still succeed. This accepts slower slot recovery after a process crash in exchange for eliminating a heartbeat and renewal-failure path. Terminal finalization is a versioned server-side Lua script invoked with `EVALSHA`: remove the member, subtract the actual charge from `GatewayAccount.balance`, and append exactly one `GenerationSettled` event. If the member is already absent, the script performs no financial or stream mutation. This makes the lease itself the idempotency boundary even when a successful command response is lost; no `settled:<generation_id>` key is required.

The script executes without interleaving, which supplies the required conditional atomicity; `MULTI`/`EXEC` alone cannot branch on whether lease removal succeeded. Valkey scripts are not rollback transactions, so the script validates arguments and key types before its fixed writes and the application exclusively owns those key shapes. Valkey Cluster hashes only the text inside braces, so the shared `{settlement-0}` tag places `account:{settlement-0}:<organization_id>`, `inflight:{settlement-0}:<organization_id>` and `generation-settled:{settlement-0}` in the same cluster hash slot. Credential, workspace and model keys are read outside this script and do not need that tag.

Seed runs one settlement shard. Later horizontal scaling assigns each organization to a stable shard and uses the same tag for all three keys, for example `account:{settlement-7}:<organization_id>`, `inflight:{settlement-7}:<organization_id>` and `generation-settled:{settlement-7}`. Changing shard assignment is an explicit drained migration rather than an implicit modulo change.

The lease intentionally contains no request metadata. Rust carries the authenticated identities, model release, actual usage, admission-time prices and timing through the live request. It uses those captured nano-USD prices to calculate `properties.usage.charge` and emits the exact pricing snapshot and changing terminal details inside `GenerationSettled.properties`. `generation_id` identifies the durable ClickHouse row. The ClickHouse consumer adds the global settlement slot, and the PostgreSQL worker derives the per-organization source ID as `<settlement_slot_id>:<organization_id>`. The Valkey Stream has its own transport entry ID, so there is no separate event UUID. A process loss may leave an unbilled generation that expires without a terminal analytics row. That bounded revenue and observability loss is accepted at launch in exchange for eliminating monetary reservations and durable in-progress request state.

## 23. `AppliedBalanceTransactionIds`

Valkey key at seed: `applied-balance-transactions:{settlement-0}:<organization_id>`. This is a set, not a row or hash.

| Part   | Value                    |
| ------ | ------------------------ |
| member | `balance_transaction_id` |

The set contains only PostgreSQL-originated transactions whose signed amount must change the operational Valkey balance: top-ups, payments, refunds, chargebacks, credits and adjustments. It has no TTL because transaction replay must remain idempotent indefinitely; this traffic is low-volume compared with generations. The balance-projection Lua script receives the account key, this set key, transaction ID and signed amount. It validates key types and arguments, calls `SADD`, and applies the amount only when `SADD` returns one. Both keys use the same settlement hash tag and therefore share a Valkey cluster slot.

A complete Valkey rebuild closes admission and drains terminal usage until PostgreSQL and the operational balance agree. It then restores `GatewayAccount.balance` from PostgreSQL and reconstructs this set from all PostgreSQL-originated balance transactions before reopening admission. Ordinary generation settlement transactions are excluded from reconstruction.

# Explicitly excluded models

The following existed in older plans and are not part of the data model:

- `provider_endpoints`
- `model_definitions`
- `model_releases`
- `release_endpoints`
- `model_aliases`
- `qualification_runs`
- `distribution_channels`
- `channel_credentials`
- `channel_catalog`
- `channel_usage_records`
- `channel_statements`
- `ledger_accounts`
- `ledger_transactions`
- `ledger_entries`
- `topup_intents`
- `payment_events`
- `usage_records`
- `idempotency_records`
- `outbox_events`
- `audit_events`
- `organization_deletions`
- `workspace_members`
- `workspace_models`
- `recommendations`
- `evaluations`
- `capacity_sources`
- `capacity_targets`
- `allocations`
- `allocation_members`
- `cells`
- all research program, campaign and experiment tables
- a custom scheduler or a second store of Kubernetes pod state

## Instance inventory

One `instances` row represents one provider pod or machine. Provider, account,
and provider instance ID form its unique identity. Region and fault domain can
be unknown; `sku` identifies the hardware. Reenrollment keeps the UUID, and
retirement withdraws that host from serving and training inventory.

Kubernetes owns placement and workload lifecycle. The controller represents a
RunPod host as `gpu-<instance UUID>` and advertises its measured capacity. Each
model deployment uses its Pod UID and references the stable instance UUID. Its
endpoint is derived as
`http://gpu-<instance UUID>.tailscale-inference.svc.cluster.local:8888/alloc/<Pod UID>`.
Git owns the host Service, controller inventory and pinned runtime catalogue.
The worker owns deployment observations in PostgreSQL and projects them to
Valkey for gateway routing. Neither a scheduler binding nor a separate host URL
activation is required. Host credentials live outside the application database.

Migration 0018 removes the former scheduler binding, certificate state, host
endpoint and reconciliation-owner columns after the Kubernetes code is fully
deployed. Instance and deployment identities, release metadata and serving
URLs remain intact.

## Task training

Migration 0008 adds workspace-owned `tasks`. Task names are unique within the
workspace and cannot be `.` or `..`, because task routes use the name as a URL
path segment. The collector registers a task when it accepts its first captured
trace, using an idempotent insert keyed by workspace and task name. PostgreSQL outages
do not block capture or uploads: pending registrations remain on local disk and
retry in the background, including after process restart. A bounded one-hour
in-memory cache avoids repeated writes for known tasks. Task listing reads
PostgreSQL directly and never discovers or creates tasks from trace storage.

Migration 0009 adds a nullable `training_schedule` cron expression to each task.
Expressions have five fields and use UTC; null disables automatic training.
Defaults are weekly, with minute, hour and weekday sampled once at insertion.
Scheduled training is retired with the old training stack: nothing reads or
writes `training_schedule` or `judge_model_id` any more, and a later migration
drops both columns.

`training_runs` belong to a task and record the trigger, requester, base model,
input cutoff, stage, dataset summary and evaluation summary. They were written
by the retired Temporal training worker and are kept, read only by
archived-workspace cleanup, until a later migration drops them with
`training_run_events`.

`training_run_events` belong to a run and have monotonically increasing IDs for
pagination. Their source names the emitting service. Workflow lifecycle events
and recovery checkpoints have typed payloads; trainer observations carry an
extensible name, message, metrics and details. Observations cannot authorize
workflow transitions.

`task_versions` reference their workspace, task and optional training run. External
adapters have no training run. Composite
foreign keys require that the workspace owns the task and that the run belongs
to that same task. Each run produces at most one version; version names are
unique within their task. A trained version is named by its input cutoff date,
`yyyy-mm-dd`, then `-2`, `-3`, ... for further versions that day. Adapter metadata records an immutable URI, digest, byte size,
format and rank. Large artifacts and datasets remain in object storage.

The task's production-version pointer is changed explicitly by an editor, only
to a version of the same task. An unavailable version, such as an upload, must
first pass a serving probe on a LoRA-enabled allocation; the same transaction then
marks it available and sets the pointer. Promotion uses last-write-wins semantics
for concurrent authorized requests. Availability means durable serving eligibility,
not residency in an inference runtime's adapter cache. Comparison model IDs may
name external providers; they are not restricted to the hosted-model table.
Executor-specific support is checked when admitting a run.

Workspace `default_judge_model` seeds `tasks.judge_model_id` when a task is first captured. Each task can override its judge independently; changing the workspace default never rewrites existing tasks. Migration 0013 renames the workspace field and backfills existing tasks from their workspace’s current default. Training admission snapshots the saved task judge.

## Organization-owned models

A full custom model, not an adapter, can belong to one organization: its
`models.organization_id` names the owner. Every such model is a Git catalog
definition with an owner, since each needs its own runtime and GPU decisions;
customers don't upload them. Migration 0036 adds the column, null for every
existing row, so the public catalog is unchanged. An owned model is served like
any hosted model, on its own deployments, but:

- only API keys of the owner can call it. To every other organization the
  gateway answers `model_not_found`, exactly as for an unknown ID, so its
  existence is not revealed. The one exception is the configured verification
  workspace (`GATEWAY_VERIFICATION_WORKSPACE_ID`), whose keys the worker uses
  to qualify pods and probe models continuously. The gateway's serving state
  takes a `ModelAccess`, built only from the caller's authenticated identity,
  for every model read and listing, so no request path can obtain an owned
  model without one;
- it is never listed. `GET /api/v1/models` (and so the website and docs
  catalog), MCP `list_models`, the console's model lists and evaluation and
  base-model choices read only public rows: `listModels` leaves owned rows out
  unless an internal caller that never publishes the result (catalog apply,
  probes, qualification, the GPU fleet) asks for them, and the public route
  drops any that reach it. Gateway `/v1/models` lists an owned model only to
  its owner, so OpenRouter's provider listing never includes one;
- it is never in the compiled `MODEL_CATALOG`. Like every model, its
  definition declares its `type`, which its deployments must serve.

Its ID is `<owner slug>/<name>`, one segment after the slug, like a private
model's production name, and so are its aliases, so an owned name can never be
a private version name (`<slug>/<task>/<version>`); `models_owned_name_check`
enforces the shape. Owning a model fixes the organization's slug, as a first
private model does, and the slug's author segment is reserved. One name can't
be both an owned model and a private model, which the gateway would refuse as
`ambiguous_model_name`: training and adapter uploads refuse a task name whose
`<slug>/<lowercase name>` is a non-retired owned model's ID or alias, migration 0036
makes the claim trigger leave such a name unclaimed (covering runs admitted
earlier), and `applyCatalog` skips an owned definition whose ID or alias is a
claimed private name as `private_model_conflict`. Both sides lock the
organization row, so they can't race.

Definitions name their owner by slug, `owner: { organizationSlug }`, because
IDs differ per environment; `applyCatalog` resolves it to `organization_id`,
rejects a malformed ID or alias, and skips the row with a
`catalog_model_skipped` warning when that environment has no such organization,
so an owned model is never written public. A model's owner is fixed when its
row is first written: gateways cache the record under its ID, so an owner
changed in place would be enforced from a stale record until it expired. A
definition that would change it (public to owned, owned to public, or to
another owner) is skipped as `owner_changed`, and moving a model takes a new
ID. Gateways cache records under aliases too, so every name keeps one owner: an
owned model's names are under its owner's fixed slug, a new public ID or alias
may not be under any organization's slug, and a name another owner (or the
public catalog) answers to can't be taken. Such a definition is skipped as
`namespace_conflict` and its row keeps its previous names. The author segment
of public aliases, not just IDs, reserves a slug. A catalog row already written for a definition skipped this way, or for an
absent owner or a private name conflict, is retired. A retired hosted model
yields its name to a private model with the same name instead of making both
ambiguous.

## Private LoRA serving

A private model's public name is `<organization slug>/<task>` for the task's
production version and `<organization slug>/<task>/<version>` for one version. The
gateway resolves it within the calling key's workspace to one version and
records that version's full public name in the response and usage. GPU runtimes
never see model names: they key an adapter `<workspace_id>/<version_id>` and fetch
its download grant by version ID.

A task's name becomes a model name when its first version is written, from a
training run or an upload. Migration 0030 adds `tasks.organization_id`, which an
insert trigger on `task_versions` sets at that point to
the workspace's organization, with a composite foreign key to the workspace and a
unique `(organization_id, name)`. Model names are therefore unique across
the organization, while trace labels still register tasks per workspace. A model
name contains no `/` and has at most 128 characters, so the public name fits the
gateway's 300-character model ID; a check enforces this only for claimed names,
and the trigger leaves other names unclaimed. The trigger locks the organization
row, as slug changes do, so a slug can't change under an organization's first
model; running it in the database also covers versions written by older code
during a rollout.
Training and uploads are refused when another workspace of the organization
already has a model with the name, or when the organization's own hosted model
is named `<slug>/<task>` (compared in lowercase, as the gateway looks it up).
Only claimed tasks resolve at the gateway or
load on GPU runtimes. The migration claims names for tasks that already have
versions; where several workspaces of one organization share such a name, the
oldest task keeps it.

Private LoRA inference reuses `task_versions` for workspace ownership, immutable
artifact URI/checksum/rank and durable serving eligibility. The existing
`tasks.production_version_id` is the production selector. There are no additional
hosting-intent or promotion-audit tables. Cache residency belongs to each serving
allocation. On startup, each allocation preloads compatible production versions
within its budgets, then uses LRU during its lifetime. S3 artifacts back bounded
disk and CPU caches and GPU adapter slots; eviction retains lower-tier copies.
Verified disk files survive process restarts; CPU/GPU residency is rebuilt.

Qualified runtime configuration pins the base/runtime/tokenizer release, TP
geometry, supported target modules and cache/admission limits. These are host
configuration, not stored adapter properties. The loader reuses existing task
version metadata and checks it against the host's local configuration. Signed
download URLs are temporary grants and are not persisted on versions. See
[the implementation stack](LORA_HOSTING_PR_STACK.md).

### External adapter uploads

`model_uploads` stores an ID, workspace FK, validated upload intent JSON, creation
time and nullable published version FK. Grants last one hour. Publication locks
the upload row and is idempotent. `task_versions.training_run_id` is nullable for
external adapters; those versions use `runs/<version_id>/output/<sha256>/adapter.tar.gz`
and have no evaluation. Their initial serving status is `unavailable` until
promotion qualifies them on a LoRA-enabled allocation. The upload
intent is retained for artifact cleanup even after its version or task is deleted.

### Version files

`task_version_files` holds the files delivered with a task version: its `report.md`
training report and any data files, images or exports the report references. Each
row has an ID, workspace FK, version FK (cascade), a flat file name, content type,
declared size, `pending`/`ready`/`deleted` status and creation and completion times. Staff
reserve a file and receive a one-hour signed PUT to `uploads/version-files/<file_id>`
in the versioned training artifacts bucket. Completion checks size and copies that
exact S3 object version to `version-files/<version_id>/<file_id>`, so replaying the
upload grant cannot change published bytes. Completion and deletion serialize on
the task version; expired uploads cannot complete. Publication marks the file
`ready` and replaces any ready file with the same name on that version, deleting
the replaced object. A partial unique index keeps one ready file per version and
name. Workspace members list, read (text files up to 2 MiB, or 32 MiB for
`.eval.json` files, served by the API) and
download ready files. Removed and replaced rows remain as tombstones until artifact
cleanup deletes their objects after upload grants expire. Cleanup also removes
abandoned uploads and archived workspace files before task/version rows; S3
expires noncurrent version-file objects after 30 days.
