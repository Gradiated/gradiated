import { sql } from "drizzle-orm";
import {
  check,
  customType,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import {
  WORKSPACE_INTEGRATION_PROVIDERS,
  WORKSPACE_INTEGRATION_STATUSES,
} from "@gradiated/contracts";

import { workspaces } from "./organizations.js";

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

// A workspace's connections to the tools training uses (Langfuse, the Hugging
// Face Hub, W&B, ...). Credentials are one AES-256-GCM sealed JSON object;
// in KMS mode its data key is wrapped by the API's KMS key.
export const workspaceIntegrations = pgTable(
  "workspace_integrations",
  {
    id: text("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    provider: text("provider", {
      enum: WORKSPACE_INTEGRATION_PROVIDERS,
    }).notNull(),
    host: text("host").notNull(),
    allowedHosts: text("allowed_hosts").array().notNull(),
    credentialsKeyId: text("credentials_key_id").notNull(),
    credentialsNonce: bytea("credentials_nonce").notNull(),
    credentialsCiphertext: bytea("credentials_ciphertext").notNull(),
    credentialsWrappedKey: bytea("credentials_wrapped_key"),
    status: text("status", { enum: WORKSPACE_INTEGRATION_STATUSES })
      .notNull()
      .default("untested"),
    lastError: text("last_error"),
    lastCheckedAt: timestamp("last_checked_at", {
      withTimezone: true,
      mode: "date",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("workspace_integrations_workspace_name_unique").on(
      table.workspaceId,
      table.name,
    ),
    check(
      "workspace_integrations_provider_check",
      sql`${table.provider} in ('langfuse', 'langsmith', 'braintrust', 'posthog', 'phoenix', 'huggingface', 'wandb', 'mlflow')`,
    ),
    check(
      "workspace_integrations_status_check",
      sql`${table.status} in ('ok', 'failing', 'untested')`,
    ),
  ],
);
