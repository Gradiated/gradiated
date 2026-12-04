import { UuidSchema } from "@gradiated/contracts";
import { and, eq, getTableColumns, gt, notInArray, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";

import type { ControlDatabase } from "../db/client.js";
import {
  OAUTH_DEVICE_CODE_STATUSES,
  oauthClientResources,
  oauthClients,
  oauthDeviceCodes,
  oauthResources,
} from "../db/schema/index.js";

type ControlTransaction = Parameters<
  Parameters<ControlDatabase["transaction"]>[0]
>[0];
type OAuthDatabaseExecutor = ControlDatabase | ControlTransaction;

const BufferSchema = z.instanceof(Buffer);

// A code from an image before `resources` has only `resource`.
const deviceCodeResources = sql<string[]>`case
  when cardinality(${oauthDeviceCodes.resources}) > 0 then ${oauthDeviceCodes.resources}
  when ${oauthDeviceCodes.resource} is not null then array[${oauthDeviceCodes.resource}]
  else '{}'::text[] end`;

const OAuthClientRecordSchema = z.object({
  clientId: z.string().min(1),
  name: z.string().nullable(),
  disabled: z.boolean().nullable(),
  clientSecret: z.string().nullable(),
  tokenEndpointAuthMethod: z.string().nullable(),
  scopes: z.array(z.string()).nullable(),
  resources: z.array(z.string()),
});

const DeviceCodeInsertSchema = z.object({
  id: UuidSchema,
  deviceCodeHash: BufferSchema,
  userCodeHash: BufferSchema,
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  scopes: z.array(z.string().min(1)),
  resources: z.array(z.string().min(1)).min(1),
  status: z.enum(OAUTH_DEVICE_CODE_STATUSES),
  intervalSeconds: z.number().int().positive(),
  expiresAt: z.date(),
  createdAt: z.date(),
});

const DeviceCodeRecordSchema = z.object({
  id: UuidSchema,
  deviceCodeHash: BufferSchema,
  userCodeHash: BufferSchema,
  clientId: z.string().min(1),
  clientName: z.string().min(1),
  scopes: z.array(z.string().min(1)),
  resources: z.array(z.string().min(1)).min(1),
  status: z.enum(OAUTH_DEVICE_CODE_STATUSES),
  userId: UuidSchema.nullable(),
  workspaceId: UuidSchema.nullable(),
  intervalSeconds: z.number().int().positive(),
  lastPolledAt: z.date().nullable(),
  expiresAt: z.date(),
  createdAt: z.date(),
});

const PendingDeviceCodeRecordSchema = DeviceCodeRecordSchema.pick({
  clientName: true,
  scopes: true,
  resources: true,
  expiresAt: true,
});

const DeviceCodeStatusRecordSchema = DeviceCodeRecordSchema.pick({
  status: true,
  expiresAt: true,
});

const ConsumedDeviceCodeRecordSchema = DeviceCodeRecordSchema.pick({
  clientId: true,
  userId: true,
  workspaceId: true,
  scopes: true,
  resources: true,
});

const ApproveDeviceCodePatchSchema = z.object({
  status: z.literal("approved"),
  userId: UuidSchema,
  workspaceId: UuidSchema,
});

const DenyDeviceCodePatchSchema = z.object({
  status: z.literal("denied"),
});

const ConsumeDeviceCodePatchSchema = z.object({
  status: z.literal("consumed"),
  lastPolledAt: z.date(),
});

const PollDeviceCodePatchSchema = z.object({
  lastPolledAt: z.date(),
});

const ResourceSeedSchema = z.object({
  identifier: z.url(),
  name: z.string().min(1),
});

const BuiltInClientSchema = z.object({
  clientId: z.string().min(1),
  name: z.string().min(1),
  scopes: z.array(z.string().min(1)).min(1),
  grantTypes: z.array(z.string().min(1)).min(1),
  tokenEndpointAuthMethod: z.string().min(1),
  clientCredentialsScopes: z.array(z.string().min(1)),
  resources: z.array(z.url()),
  metadata: z.record(z.string(), z.unknown()).nullable(),
});

export type OAuthResourceSeed = z.infer<typeof ResourceSeedSchema>;
export type BuiltInOAuthClient = z.infer<typeof BuiltInClientSchema>;
export type OAuthClientRecord = z.infer<typeof OAuthClientRecordSchema>;
export type DeviceCodeInsert = z.infer<typeof DeviceCodeInsertSchema>;
export type DeviceCodeRecord = z.infer<typeof DeviceCodeRecordSchema>;
export type PendingDeviceCodeRecord = z.infer<
  typeof PendingDeviceCodeRecordSchema
>;
export type DeviceCodeStatusRecord = z.infer<
  typeof DeviceCodeStatusRecordSchema
>;
export type ConsumedDeviceCodeRecord = z.infer<
  typeof ConsumedDeviceCodeRecordSchema
>;

export interface OAuthDeviceStore {
  withTransaction<T>(fn: (store: OAuthDeviceStore) => Promise<T>): Promise<T>;
  findClientById(clientId: string): Promise<OAuthClientRecord | undefined>;
  insertDeviceCode(record: DeviceCodeInsert): Promise<void>;
  findPendingDeviceCodeByUserCodeHash(
    userCodeHash: Buffer,
    now: Date,
  ): Promise<PendingDeviceCodeRecord | undefined>;
  approvePendingDeviceCode(input: {
    userCodeHash: Buffer;
    userId: string;
    workspaceId: string;
    now: Date;
  }): Promise<boolean>;
  denyPendingDeviceCode(input: {
    userCodeHash: Buffer;
    now: Date;
  }): Promise<boolean>;
  findDeviceCodeStatusByUserCodeHash(
    userCodeHash: Buffer,
  ): Promise<DeviceCodeStatusRecord | undefined>;
  findDeviceCodeByDeviceCodeHash(
    deviceCodeHash: Buffer,
  ): Promise<DeviceCodeRecord | undefined>;
  recordDeviceCodeSlowDown(input: {
    id: string;
    incrementSeconds: number;
    maxSeconds: number;
    now: Date;
  }): Promise<void>;
  recordDeviceCodePoll(input: { id: string; now: Date }): Promise<void>;
  consumeApprovedDeviceCode(input: {
    id: string;
    now: Date;
  }): Promise<ConsumedDeviceCodeRecord | undefined>;
  releaseConsumedDeviceCode(input: { id: string; now: Date }): Promise<void>;
  ensureResources(resources: readonly OAuthResourceSeed[]): Promise<void>;
  upsertBuiltInClient(client: BuiltInOAuthClient, now: Date): Promise<void>;
}

const buildOAuthDeviceStore = (
  database: OAuthDatabaseExecutor,
): OAuthDeviceStore => ({
  async withTransaction(fn) {
    return database.transaction((tx) => fn(buildOAuthDeviceStore(tx)));
  },

  async findClientById(clientId) {
    const parsedClientId = z.string().min(1).parse(clientId);

    const [client] = await database
      .select({
        clientId: oauthClients.clientId,
        name: oauthClients.name,
        disabled: oauthClients.disabled,
        clientSecret: oauthClients.clientSecret,
        tokenEndpointAuthMethod: oauthClients.tokenEndpointAuthMethod,
        scopes: oauthClients.scopes,
      })
      .from(oauthClients)
      .where(eq(oauthClients.clientId, parsedClientId))
      .limit(1);

    if (!client) return undefined;

    const resourceRows = await database
      .select({ resourceId: oauthClientResources.resourceId })
      .from(oauthClientResources)
      .where(eq(oauthClientResources.clientId, parsedClientId));

    return OAuthClientRecordSchema.parse({
      ...client,
      resources: resourceRows.map((row) => row.resourceId),
    });
  },

  async insertDeviceCode(record) {
    const parsed = DeviceCodeInsertSchema.parse(record);

    // `resource` too, for images from before `resources` during a rollout.
    await database
      .insert(oauthDeviceCodes)
      .values({ ...parsed, resource: parsed.resources[0] });
  },

  async findPendingDeviceCodeByUserCodeHash(userCodeHash, now) {
    const parsedHash = BufferSchema.parse(userCodeHash);
    const parsedNow = z.date().parse(now);

    const [row] = await database
      .select({
        clientName: oauthDeviceCodes.clientName,
        scopes: oauthDeviceCodes.scopes,
        resources: deviceCodeResources,
        expiresAt: oauthDeviceCodes.expiresAt,
      })
      .from(oauthDeviceCodes)
      .where(
        and(
          eq(oauthDeviceCodes.userCodeHash, parsedHash),
          eq(oauthDeviceCodes.status, "pending"),
          gt(oauthDeviceCodes.expiresAt, parsedNow),
        ),
      )
      .limit(1);

    return row ? PendingDeviceCodeRecordSchema.parse(row) : undefined;
  },

  async approvePendingDeviceCode(input) {
    const parsedHash = BufferSchema.parse(input.userCodeHash);
    const parsedNow = z.date().parse(input.now);
    const patch = ApproveDeviceCodePatchSchema.parse({
      status: "approved",
      userId: input.userId,
      workspaceId: input.workspaceId,
    });

    const updated = await database
      .update(oauthDeviceCodes)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceCodes.userCodeHash, parsedHash),
          eq(oauthDeviceCodes.status, "pending"),
          gt(oauthDeviceCodes.expiresAt, parsedNow),
        ),
      )
      .returning({ id: oauthDeviceCodes.id });

    return updated.length > 0;
  },

  async denyPendingDeviceCode(input) {
    const parsedHash = BufferSchema.parse(input.userCodeHash);
    const parsedNow = z.date().parse(input.now);
    const patch = DenyDeviceCodePatchSchema.parse({ status: "denied" });

    const updated = await database
      .update(oauthDeviceCodes)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceCodes.userCodeHash, parsedHash),
          eq(oauthDeviceCodes.status, "pending"),
          gt(oauthDeviceCodes.expiresAt, parsedNow),
        ),
      )
      .returning({ id: oauthDeviceCodes.id });

    return updated.length > 0;
  },

  async findDeviceCodeStatusByUserCodeHash(userCodeHash) {
    const parsedHash = BufferSchema.parse(userCodeHash);

    const [row] = await database
      .select({
        status: oauthDeviceCodes.status,
        expiresAt: oauthDeviceCodes.expiresAt,
      })
      .from(oauthDeviceCodes)
      .where(eq(oauthDeviceCodes.userCodeHash, parsedHash))
      .limit(1);

    return row ? DeviceCodeStatusRecordSchema.parse(row) : undefined;
  },

  async findDeviceCodeByDeviceCodeHash(deviceCodeHash) {
    const parsedHash = BufferSchema.parse(deviceCodeHash);

    const [row] = await database
      .select({
        ...getTableColumns(oauthDeviceCodes),
        resources: deviceCodeResources,
      })
      .from(oauthDeviceCodes)
      .where(eq(oauthDeviceCodes.deviceCodeHash, parsedHash))
      .limit(1);

    return row ? DeviceCodeRecordSchema.parse(row) : undefined;
  },

  async recordDeviceCodeSlowDown(input) {
    const parsedId = UuidSchema.parse(input.id);
    const incrementSeconds = z
      .number()
      .int()
      .positive()
      .parse(input.incrementSeconds);
    const maxSeconds = z.number().int().positive().parse(input.maxSeconds);
    const patch = PollDeviceCodePatchSchema.parse({ lastPolledAt: input.now });

    await database
      .update(oauthDeviceCodes)
      .set({
        intervalSeconds: sql`LEAST(${oauthDeviceCodes.intervalSeconds} + ${incrementSeconds}, ${maxSeconds})`,
        lastPolledAt: patch.lastPolledAt,
      })
      .where(
        and(
          eq(oauthDeviceCodes.id, parsedId),
          eq(oauthDeviceCodes.status, "pending"),
        ),
      );
  },

  async recordDeviceCodePoll(input) {
    const parsedId = UuidSchema.parse(input.id);
    const patch = PollDeviceCodePatchSchema.parse({ lastPolledAt: input.now });

    await database
      .update(oauthDeviceCodes)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceCodes.id, parsedId),
          eq(oauthDeviceCodes.status, "pending"),
        ),
      );
  },

  async consumeApprovedDeviceCode(input) {
    const parsedId = UuidSchema.parse(input.id);
    const parsedNow = z.date().parse(input.now);
    const patch = ConsumeDeviceCodePatchSchema.parse({
      status: "consumed",
      lastPolledAt: parsedNow,
    });

    const [consumed] = await database
      .update(oauthDeviceCodes)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceCodes.id, parsedId),
          eq(oauthDeviceCodes.status, "approved"),
          gt(oauthDeviceCodes.expiresAt, parsedNow),
        ),
      )
      .returning({
        clientId: oauthDeviceCodes.clientId,
        userId: oauthDeviceCodes.userId,
        workspaceId: oauthDeviceCodes.workspaceId,
        scopes: oauthDeviceCodes.scopes,
        resources: deviceCodeResources,
      });

    return consumed
      ? ConsumedDeviceCodeRecordSchema.parse(consumed)
      : undefined;
  },

  async releaseConsumedDeviceCode(input) {
    const parsedId = UuidSchema.parse(input.id);
    const parsedNow = z.date().parse(input.now);

    await database
      .update(oauthDeviceCodes)
      .set({ status: "approved" })
      .where(
        and(
          eq(oauthDeviceCodes.id, parsedId),
          eq(oauthDeviceCodes.status, "consumed"),
          gt(oauthDeviceCodes.expiresAt, parsedNow),
        ),
      );
  },

  // The provider seeds resource settings itself; rows must exist first for client links.
  async ensureResources(resources) {
    const parsed = z.array(ResourceSeedSchema).parse(resources);
    if (parsed.length === 0) return;

    await database
      .insert(oauthResources)
      .values(
        parsed.map((resource) => ({
          id: uuidv7(),
          identifier: resource.identifier,
          name: resource.name,
        })),
      )
      .onConflictDoNothing({ target: oauthResources.identifier });
  },

  async upsertBuiltInClient(client, now) {
    const parsed = BuiltInClientSchema.parse(client);
    const parsedNow = z.date().parse(now);
    const fields = {
      name: parsed.name,
      scopes: parsed.scopes,
      grantTypes: parsed.grantTypes,
      tokenEndpointAuthMethod: parsed.tokenEndpointAuthMethod,
      clientCredentialsScopes: parsed.clientCredentialsScopes,
      metadata: parsed.metadata,
      redirectUris: [],
      responseTypes: [],
      skipConsent: true,
      updatedAt: parsedNow,
    };

    await database
      .insert(oauthClients)
      .values({
        id: uuidv7(),
        clientId: parsed.clientId,
        createdAt: parsedNow,
        // Only a new client starts enabled: disabling one revokes it, and a
        // restart must not undo that (docs/AUTH_TOKENS.md §5).
        disabled: false,
        ...fields,
      })
      .onConflictDoUpdate({ target: oauthClients.clientId, set: fields });

    await database
      .delete(oauthClientResources)
      .where(
        and(
          eq(oauthClientResources.clientId, parsed.clientId),
          parsed.resources.length > 0
            ? notInArray(oauthClientResources.resourceId, parsed.resources)
            : undefined,
        ),
      );
    if (parsed.resources.length === 0) return;

    await database
      .insert(oauthClientResources)
      .values(
        parsed.resources.map((resourceId) => ({
          id: uuidv7(),
          clientId: parsed.clientId,
          resourceId,
          createdAt: parsedNow,
        })),
      )
      .onConflictDoNothing();
  },
});

export const createOAuthDeviceStore = (
  database: ControlDatabase,
): OAuthDeviceStore => buildOAuthDeviceStore(database);
