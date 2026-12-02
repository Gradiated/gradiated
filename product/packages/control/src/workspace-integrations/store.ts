import { and, asc, eq, gt } from "drizzle-orm";

import type {
  WorkspaceIntegrationProvider,
  WorkspaceIntegrationStatus,
} from "@gradiated/contracts";

import type { ControlDatabase } from "../db/client.js";
import { workspaceIntegrations } from "../db/schema/index.js";
import { violatesConstraint } from "../errors.js";
import type { SealedCredentials } from "./cipher.js";

type Row = typeof workspaceIntegrations.$inferSelect;

/** An integration without its sealed credentials. */
export interface WorkspaceIntegrationRecord {
  id: string;
  workspaceId: string;
  name: string;
  provider: WorkspaceIntegrationProvider;
  host: string;
  allowedHosts: string[];
  status: WorkspaceIntegrationStatus;
  lastError: string | null;
  lastCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IntegrationRecordPatch {
  host?: string;
  allowedHosts?: string[];
  sealed?: SealedCredentials;
  status?: WorkspaceIntegrationStatus;
  lastError?: string | null;
  lastCheckedAt?: Date | null;
}

const toRecord = (row: Row): WorkspaceIntegrationRecord => ({
  id: row.id,
  workspaceId: row.workspaceId,
  name: row.name,
  provider: row.provider,
  host: row.host,
  allowedHosts: row.allowedHosts,
  status: row.status,
  lastError: row.lastError,
  lastCheckedAt: row.lastCheckedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const sealedOf = (row: Row): SealedCredentials => ({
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

const isDuplicate = (error: unknown) =>
  violatesConstraint(error, "workspace_integrations_pkey") ||
  violatesConstraint(error, "workspace_integrations_workspace_name_unique");

export const createWorkspaceIntegrationStore = (database: ControlDatabase) => {
  const owned = (workspaceId: string, id: string) =>
    and(
      eq(workspaceIntegrations.workspaceId, workspaceId),
      eq(workspaceIntegrations.id, id),
    );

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
        .from(workspaceIntegrations)
        .where(
          and(
            eq(workspaceIntegrations.workspaceId, workspaceId),
            filter.provider
              ? eq(workspaceIntegrations.provider, filter.provider)
              : undefined,
            filter.name
              ? eq(workspaceIntegrations.name, filter.name)
              : undefined,
            page.cursor
              ? gt(workspaceIntegrations.name, page.cursor)
              : undefined,
          ),
        )
        .orderBy(asc(workspaceIntegrations.name))
        .limit(page.limit + 1);
      const data = rows.slice(0, page.limit).map(toRecord);

      return {
        data,
        nextCursor:
          rows.length > page.limit ? (data.at(-1)?.name ?? null) : null,
      };
    },

    async get(workspaceId: string, id: string) {
      const [row] = await database
        .select()
        .from(workspaceIntegrations)
        .where(owned(workspaceId, id));

      return row ? toRecord(row) : undefined;
    },

    async getByName(workspaceId: string, name: string) {
      const [row] = await database
        .select()
        .from(workspaceIntegrations)
        .where(
          and(
            eq(workspaceIntegrations.workspaceId, workspaceId),
            eq(workspaceIntegrations.name, name),
          ),
        );

      return row ? toRecord(row) : undefined;
    },

    async getSealed(workspaceId: string, id: string) {
      const [row] = await database
        .select()
        .from(workspaceIntegrations)
        .where(owned(workspaceId, id));

      return row ? { record: toRecord(row), sealed: sealedOf(row) } : undefined;
    },

    /** Throws IntegrationExistsError when the id or the name is taken. */
    async insert(input: {
      id: string;
      workspaceId: string;
      name: string;
      provider: WorkspaceIntegrationProvider;
      host: string;
      allowedHosts: string[];
      sealed: SealedCredentials;
      now: Date;
    }) {
      try {
        const [row] = await database
          .insert(workspaceIntegrations)
          .values({
            id: input.id,
            workspaceId: input.workspaceId,
            name: input.name,
            provider: input.provider,
            host: input.host,
            allowedHosts: input.allowedHosts,
            ...sealedColumns(input.sealed),
            status: "untested",
            createdAt: input.now,
            updatedAt: input.now,
          })
          .returning();

        return toRecord(row as Row);
      } catch (error) {
        if (isDuplicate(error)) throw new IntegrationExistsError();

        throw error;
      }
    },

    async update(
      workspaceId: string,
      id: string,
      patch: IntegrationRecordPatch,
    ) {
      const [row] = await database
        .update(workspaceIntegrations)
        .set({
          ...(patch.host !== undefined ? { host: patch.host } : {}),
          ...(patch.allowedHosts !== undefined
            ? { allowedHosts: patch.allowedHosts }
            : {}),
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

      return row ? toRecord(row) : undefined;
    },

    async delete(workspaceId: string, id: string) {
      const rows = await database
        .delete(workspaceIntegrations)
        .where(owned(workspaceId, id))
        .returning({ id: workspaceIntegrations.id });

      return rows.length > 0;
    },
  };
};

export type WorkspaceIntegrationStore = ReturnType<
  typeof createWorkspaceIntegrationStore
>;
