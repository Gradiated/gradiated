import { sql } from "drizzle-orm";
import {
  check,
  customType,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  INTEGRATION_PROVIDERS,
  INTEGRATION_STATUSES,
  WORKSPACE_INTEGRATION_PROVIDERS,
  type GithubIntegrationSettings,
  type SlackIntegrationSettings,
} from "@gradiated/contracts";

import { users } from "./auth.js";
import { organizations, workspaces } from "./organizations.js";

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const ALL_INTEGRATION_PROVIDERS = [
  ...INTEGRATION_PROVIDERS,
  ...WORKSPACE_INTEGRATION_PROVIDERS,
] as const;

// The CHECK as migration 0048 created it. It still allows 'phoenix', a
// provider removed before any row used it, so the constraint stays as it is.
const TRAINING_PROVIDERS_SQL = sql.raw(
  [
    "langfuse",
    "langsmith",
    "braintrust",
    "posthog",
    "phoenix",
    "huggingface",
    "wandb",
    "mlflow",
  ]
    .map((provider) => `'${provider}'`)
    .join(", "),
);

// One table for every provider. GitHub and Slack rows are organization-wide
// installs (external_id, settings); training rows belong to a workspace and
// hold a name, an https host and AES-256-GCM sealed credentials.
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    // Null for organization-wide installs (GitHub, Slack).
    workspaceId: uuid("workspace_id"),
    provider: text("provider", { enum: ALL_INTEGRATION_PROVIDERS }).notNull(),
    name: text("name"),
    host: text("host"),
    externalId: text("external_id"),
    credentialsKeyId: text("credentials_key_id"),
    credentialsNonce: bytea("credentials_nonce"),
    credentialsCiphertext: bytea("credentials_ciphertext"),
    credentialsWrappedKey: bytea("credentials_wrapped_key"),
    settings: jsonb("settings")
      .$type<
        | SlackIntegrationSettings
        | GithubIntegrationSettings
        | Record<string, never>
      >()
      .notNull()
      .default({}),
    status: text("status", { enum: INTEGRATION_STATUSES }).notNull(),
    lastError: text("last_error"),
    lastCheckedAt: timestamp("last_checked_at", {
      withTimezone: true,
      mode: "date",
    }),
    // Null for integrations created through grad (SDK, CLI, API key).
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "restrict",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    // The workspace must belong to the row's organization.
    foreignKey({
      name: "integrations_workspace_fk",
      columns: [table.organizationId, table.workspaceId],
      foreignColumns: [workspaces.organizationId, workspaces.id],
    }).onDelete("cascade"),
    uniqueIndex("integrations_provider_external_id_unique")
      .on(table.provider, table.externalId)
      .where(sql`${table.status} <> 'revoked'`),
    uniqueIndex("integrations_organization_slack_unique")
      .on(table.organizationId)
      .where(sql`${table.provider} = 'slack' and ${table.status} <> 'revoked'`),
    uniqueIndex("integrations_workspace_name_unique")
      .on(table.workspaceId, table.name)
      .where(sql`${table.workspaceId} is not null`),
    index("integrations_organization_id_index").on(table.organizationId),
    check(
      "integrations_provider_check",
      sql`${table.provider} in ('github', 'slack', ${TRAINING_PROVIDERS_SQL})`,
    ),
    check(
      "integrations_status_check",
      sql`${table.status} in ('pending', 'active', 'failing', 'revoked')`,
    ),
    check(
      "integrations_install_shape_check",
      sql`${table.provider} not in ('github', 'slack') or (${table.externalId} is not null and ${table.workspaceId} is null)`,
    ),
    check(
      "integrations_training_shape_check",
      sql`${table.provider} in ('github', 'slack') or (${table.workspaceId} is not null and ${table.name} is not null and ${table.host} is not null and ${table.credentialsKeyId} is not null and ${table.credentialsNonce} is not null and ${table.credentialsCiphertext} is not null and ${table.externalId} is null)`,
    ),
  ],
);
