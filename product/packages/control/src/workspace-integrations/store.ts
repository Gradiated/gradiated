import { createHash } from "node:crypto";

import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  IntegrationIdSchema,
  IntegrationNameSchema,
  UuidSchema,
  WorkspaceIntegrationProviderSchema,
  WORKSPACE_INTEGRATION_PROVIDERS,
  WorkspaceIntegrationStatusSchema,
  type WorkspaceIntegrationProvider,
} from "@gradiated/contracts";

import type { ControlDatabase } from "../db/client.js";
import { integrations, workspaces } from "../db/schema/index.js";
import { violatesConstraint } from "../errors.js";
import type { SealedCredentials } from "./cipher.js";

const HostSchema = z.url({ protocol: /^https$/ }).max(2048);

const SealedSchema = z.object({
  keyId: z.string().min(1).max(2048),
  nonce: z.instanceof(Buffer).refine((nonce) => nonce.length === 12),
  ciphertext: z.instanceof(Buffer).refine((value) => value.length > 16),
  wrappedKey: z.instanceof(Buffer).nullable(),
});

/** An integration without its sealed credentials. */
const RecordSchema = z.object({
  id: IntegrationIdSchema,
  workspaceId: UuidSchema,
  name: IntegrationNameSchema,
  provider: WorkspaceIntegrationProviderSchema,
  host: HostSchema,
  status: WorkspaceIntegrationStatusSchema,
  lastError: z.string().nullable(),
  lastCheckedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  // Changes whenever the host or the credentials do; writers send back the
  // version they read so a stale write can't pair credentials with another host.
  version: z.string().regex(/^[0-9a-f]{24}$/),
});
export type WorkspaceIntegrationRecord = z.infer<typeof RecordSchema>;

const InsertSchema = z.object({
  id: IntegrationIdSchema,
  workspaceId: UuidSchema,
  // Null when grad creates it (SDK, CLI or API key).
  createdBy: UuidSchema.nullable(),
  name: IntegrationNameSchema,
  provider: WorkspaceIntegrationProviderSchema,
  host: HostSchema,
  sealed: SealedSchema,
  now: z.date(),
});

const PatchSchema = z.object({
  host: HostSchema.optional(),
  sealed: SealedSchema.optional(),
  status: WorkspaceIntegrationStatusSchema.optional(),
  lastError: z.string().max(4000).nullable().optional(),
  lastCheckedAt: z.date().nullable().optional(),
});
export type IntegrationRecordPatch = z.input<typeof PatchSchema>;

type Row = typeof integrations.$inferSelect;

// Workspace training rows only; the organization-wide GitHub and Slack rows
// in the same table are never read or changed here.
const training = inArray(integrations.provider, [
  ...WORKSPACE_INTEGRATION_PROVIDERS,
]);
type Executor =
  | ControlDatabase
  | Parameters<Parameters<ControlDatabase["transaction"]>[0]>[0];

/**
 * Deletes a workspace's integrations inside the transaction that archives it.
 * Inserts lock the workspace row first, so none can land after this.
 */
export const deleteWorkspaceIntegrations = (
  executor: Executor,
  workspaceId: string,
) =>
  executor
    .delete(integrations)
    .where(
      and(
        eq(integrations.workspaceId, UuidSchema.parse(workspaceId)),
        training,
      ),
    );

// Each seal has a fresh nonce, so the host and nonce identify one pairing of
// host and credentials.
const versionOf = (row: Row) =>
  createHash("sha256")
    .update(row.host ?? "")
    .update("\u0000")
    .update(row.credentialsNonce ?? Buffer.alloc(0))
    .digest("hex")
    .slice(0, 24);

const toRecord = (row: Row): WorkspaceIntegrationRecord =>
  RecordSchema.parse({
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    provider: row.provider,
    host: row.host,
    status: row.status,
    lastError: row.lastError,
    lastCheckedAt: row.lastCheckedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: versionOf(row),
  });

const sealedOf = (row: Row): SealedCredentials =>
  SealedSchema.parse({
    keyId: row.credentialsKeyId,
    nonce: row.credentialsNonce,
    ciphertext: row.credentialsCiphertext,
    wrappedKey: row.credentialsWrappedKey,
  });

const sealedColumns = (sealed: SealedCredentials) => ({
  credentialsKeyId: sealed.keyId,
  credentialsNonce: sealed.nonce,
  credentialsCiphertext: sealed.ciphertext,
  credentialsWrappedKey: sealed.wrappedKey,
});

export class IntegrationExistsError extends Error {
  constructor() {
    super("An integration with this name or id already exists.");
    this.name = "IntegrationExistsError";
  }
}

export class WorkspaceUnusableError extends Error {
  constructor() {
    super("The workspace does not exist or is archived.");
    this.name = "WorkspaceUnusableError";
  }
}

export class IntegrationChangedError extends Error {
  constructor() {
    super("The integration changed while this update ran.");
    this.name = "IntegrationChangedError";
  }
}

const isDuplicate = (error: unknown) =>
  violatesConstraint(error, "integrations_pkey") ||
  violatesConstraint(error, "integrations_workspace_name_unique");

export const createWorkspaceIntegrationStore = (database: ControlDatabase) => {
  const owned = (workspaceId: string, id: string) =>
    and(
      eq(integrations.workspaceId, workspaceId),
      eq(integrations.id, id),
      training,
    );

  const getRow = async (workspaceId: string, id: string) => {
    const [row] = await database
      .select()
      .from(integrations)
      .where(owned(workspaceId, id));

    return row;
  };

  return {
    /** Ordered by name; `cursor` is the last name of the previous page. */
    async list(
      workspaceId: string,
      filter: {
        provider?: WorkspaceIntegrationProvider | undefined;
        name?: string | undefined;
      },
      page: { cursor?: string | undefined; limit: number },
    ) {
      const rows = await database
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.workspaceId, workspaceId),
            training,
            filter.provider
              ? eq(integrations.provider, filter.provider)
              : undefined,
            filter.name ? eq(integrations.name, filter.name) : undefined,
            page.cursor ? gt(integrations.name, page.cursor) : undefined,
          ),
        )
        .orderBy(asc(integrations.name))
        .limit(page.limit + 1);
      const data = rows.slice(0, page.limit).map(toRecord);

      return {
        data,
        nextCursor:
          rows.length > page.limit ? (data.at(-1)?.name ?? null) : null,
      };
    },

    async get(workspaceId: string, id: string) {
      const row = await getRow(workspaceId, id);

      return row ? toRecord(row) : undefined;
    },

    async getByName(workspaceId: string, name: string) {
      const [row] = await database
        .select()
        .from(integrations)
        .where(
          and(
            eq(integrations.workspaceId, workspaceId),
            eq(integrations.name, name),
            training,
          ),
        );

      return row ? toRecord(row) : undefined;
    },

    async getSealed(workspaceId: string, id: string) {
      const row = await getRow(workspaceId, id);

      return row ? { record: toRecord(row), sealed: sealedOf(row) } : undefined;
    },

    /**
     * Throws IntegrationExistsError when the name is taken, and
     * WorkspaceUnusableError when the workspace is missing or archived. The
     * workspace row stays share-locked until the insert commits, so an
     * archive (which updates that row) runs entirely before or after it.
     */
    async insert(input: z.input<typeof InsertSchema>) {
      const values = InsertSchema.parse(input);
      try {
        return await database.transaction(async (transaction) => {
          const [workspace] = await transaction
            .select({ organizationId: workspaces.organizationId })
            .from(workspaces)
            .where(
              and(
                eq(workspaces.id, values.workspaceId),
                isNull(workspaces.archivedAt),
              ),
            )
            .for("share");
          if (!workspace) throw new WorkspaceUnusableError();

          const [row] = await transaction
            .insert(integrations)
            .values({
              id: values.id,
              organizationId: workspace.organizationId,
              workspaceId: values.workspaceId,
              createdBy: values.createdBy,
              name: values.name,
              provider: values.provider,
              host: values.host,
              ...sealedColumns(values.sealed),
              status: "pending",
              createdAt: values.now,
              updatedAt: values.now,
            })
            .returning();

          return toRecord(row as Row);
        });
      } catch (error) {
        if (isDuplicate(error)) throw new IntegrationExistsError();

        throw error;
      }
    },

    /**
     * Undefined when the integration is gone. With `expectedVersion`, throws
     * IntegrationChangedError when its host or credentials changed since
     * that version was read.
     */
    async update(
      workspaceId: string,
      id: string,
      input: IntegrationRecordPatch,
      expectedVersion?: string,
    ) {
      const patch = PatchSchema.parse(input);

      return database.transaction(async (transaction) => {
        const [current] = await transaction
          .select()
          .from(integrations)
          .where(owned(workspaceId, id))
          .for("update");
        if (!current) return undefined;
        if (
          expectedVersion !== undefined &&
          versionOf(current) !== expectedVersion
        )
          throw new IntegrationChangedError();
        // A test result older than the stored one doesn't replace it.
        if (
          patch.lastCheckedAt &&
          current.lastCheckedAt &&
          patch.lastCheckedAt < current.lastCheckedAt
        ) {
          delete patch.lastCheckedAt;
          // A new host or credentials still start pending.
          if (
            (patch.host !== undefined && patch.host !== current.host) ||
            patch.sealed !== undefined
          ) {
            patch.status = "pending";
            patch.lastError = null;
          } else {
            delete patch.status;
            delete patch.lastError;
          }
        }

        const [row] = await transaction
          .update(integrations)
          .set({
            ...(patch.host !== undefined ? { host: patch.host } : {}),
            ...(patch.sealed !== undefined ? sealedColumns(patch.sealed) : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.lastError !== undefined
              ? { lastError: patch.lastError }
              : {}),
            ...(patch.lastCheckedAt !== undefined
              ? { lastCheckedAt: patch.lastCheckedAt }
              : {}),
            updatedAt: new Date(),
          })
          .where(owned(workspaceId, id))
          .returning();

        return toRecord(row as Row);
      });
    },

    async delete(workspaceId: string, id: string) {
      const rows = await database
        .delete(integrations)
        .where(owned(workspaceId, id))
        .returning({ id: integrations.id });

      return rows.length > 0;
    },
  };
};

export type WorkspaceIntegrationStore = ReturnType<
  typeof createWorkspaceIntegrationStore
>;
