import { UuidSchema } from "@gradiated/contracts";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import type { ControlDatabase } from "../db/client.js";
import {
  OAUTH_DEVICE_CODE_STATUSES,
  oauthAccessTokens,
  oauthClientResources,
  oauthClients,
  oauthDeviceCodes,
  oauthDeviceRefreshTokens,
  oauthRefreshTokens,
} from "../db/schema/index.js";

type ControlTransaction = Parameters<
  Parameters<ControlDatabase["transaction"]>[0]
>[0];
type OAuthDatabaseExecutor = ControlDatabase | ControlTransaction;

const BufferSchema = z.instanceof(Buffer);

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
  resource: z.string().min(1),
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
  resource: z.string().min(1),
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
  resource: true,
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
  resource: true,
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

const DeviceRefreshTokenInsertSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  tokenHash: BufferSchema,
  clientId: z.string().min(1),
  userId: UuidSchema,
  workspaceId: UuidSchema,
  scopes: z.array(z.string().min(1)),
  resource: z.string().min(1),
  expiresAt: z.date(),
  createdAt: z.date(),
});

const DeviceRefreshTokenRecordSchema = z.object({
  id: UuidSchema,
  familyId: UuidSchema,
  tokenHash: BufferSchema,
  clientId: z.string().min(1),
  userId: UuidSchema,
  workspaceId: UuidSchema,
  scopes: z.array(z.string().min(1)),
  resource: z.string().min(1),
  expiresAt: z.date(),
  createdAt: z.date(),
  rotatedAt: z.date().nullable(),
  revokedAt: z.date().nullable(),
});

const DeviceRefreshTokenOwnerRecordSchema = DeviceRefreshTokenRecordSchema.pick(
  {
    familyId: true,
    clientId: true,
  },
);

const RotateRefreshTokenPatchSchema = z.object({
  rotatedAt: z.date(),
});

const RevokeRefreshTokenPatchSchema = z.object({
  revokedAt: z.date(),
});

const OAuthAccessTokenInsertSchema = z.object({
  id: UuidSchema,
  token: z.string().min(1),
  clientId: z.string().min(1),
  userId: UuidSchema,
  referenceId: UuidSchema,
  resources: z.array(z.string().min(1)),
  scopes: z.array(z.string().min(1)),
  createdAt: z.date(),
  expiresAt: z.date(),
});

const ConsumedBetterAuthOpaqueTokenSchema = z.object({
  id: UuidSchema,
  clientId: z.string().min(1),
  userId: UuidSchema.nullable(),
  referenceId: z.string().nullable(),
  refreshId: UuidSchema.nullable(),
  scopes: z.array(z.string()),
});

const BetterAuthRefreshRevokePatchSchema = z.object({
  revoked: z.date(),
  rotatedAt: z.null(),
  rotationReplayResponse: z.null(),
  rotationReplayExpiresAt: z.null(),
});

const BetterAuthRefreshClearReplayPatchSchema = z.object({
  rotationReplayResponse: z.null(),
  rotationReplayExpiresAt: z.null(),
});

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
export type DeviceRefreshTokenInsert = z.infer<
  typeof DeviceRefreshTokenInsertSchema
>;
export type DeviceRefreshTokenRecord = z.infer<
  typeof DeviceRefreshTokenRecordSchema
>;
export type DeviceRefreshTokenOwnerRecord = z.infer<
  typeof DeviceRefreshTokenOwnerRecordSchema
>;
export type OAuthAccessTokenInsert = z.infer<
  typeof OAuthAccessTokenInsertSchema
>;
export type ConsumedBetterAuthOpaqueToken = z.infer<
  typeof ConsumedBetterAuthOpaqueTokenSchema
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
  insertDeviceRefreshToken(record: DeviceRefreshTokenInsert): Promise<void>;
  insertOAuthAccessToken(record: OAuthAccessTokenInsert): Promise<void>;
  findDeviceRefreshTokenByHashForUpdate(
    tokenHash: Buffer,
  ): Promise<DeviceRefreshTokenRecord | undefined>;
  markDeviceRefreshTokenRotated(input: {
    id: string;
    now: Date;
  }): Promise<boolean>;
  findDeviceRefreshTokenOwnerByHash(
    tokenHash: Buffer,
  ): Promise<DeviceRefreshTokenOwnerRecord | undefined>;
  revokeDeviceRefreshTokenFamily(familyId: string, now: Date): Promise<void>;
  takeBetterAuthOpaqueTokenByHash(
    tokenHash: string,
  ): Promise<ConsumedBetterAuthOpaqueToken | undefined>;
  revokeBetterAuthRefreshToken(input: {
    refreshId: string;
    clientId: string;
    userId: string;
    now: Date;
  }): Promise<void>;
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

    await database.insert(oauthDeviceCodes).values(parsed);
  },

  async findPendingDeviceCodeByUserCodeHash(userCodeHash, now) {
    const parsedHash = BufferSchema.parse(userCodeHash);
    const parsedNow = z.date().parse(now);

    const [row] = await database
      .select({
        clientName: oauthDeviceCodes.clientName,
        scopes: oauthDeviceCodes.scopes,
        resource: oauthDeviceCodes.resource,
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
      .select()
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
        resource: oauthDeviceCodes.resource,
      });

    return consumed
      ? ConsumedDeviceCodeRecordSchema.parse(consumed)
      : undefined;
  },

  async insertDeviceRefreshToken(record) {
    const parsed = DeviceRefreshTokenInsertSchema.parse(record);

    await database.insert(oauthDeviceRefreshTokens).values(parsed);
  },

  async insertOAuthAccessToken(record) {
    const parsed = OAuthAccessTokenInsertSchema.parse(record);

    await database.insert(oauthAccessTokens).values(parsed);
  },

  async findDeviceRefreshTokenByHashForUpdate(tokenHash) {
    const parsedHash = BufferSchema.parse(tokenHash);

    const [row] = await database
      .select()
      .from(oauthDeviceRefreshTokens)
      .where(eq(oauthDeviceRefreshTokens.tokenHash, parsedHash))
      .for("update")
      .limit(1);

    return row ? DeviceRefreshTokenRecordSchema.parse(row) : undefined;
  },

  async markDeviceRefreshTokenRotated(input) {
    const parsedId = UuidSchema.parse(input.id);
    const patch = RotateRefreshTokenPatchSchema.parse({
      rotatedAt: input.now,
    });

    const rotated = await database
      .update(oauthDeviceRefreshTokens)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceRefreshTokens.id, parsedId),
          isNull(oauthDeviceRefreshTokens.rotatedAt),
          isNull(oauthDeviceRefreshTokens.revokedAt),
        ),
      )
      .returning({ id: oauthDeviceRefreshTokens.id });

    return rotated.length > 0;
  },

  async findDeviceRefreshTokenOwnerByHash(tokenHash) {
    const parsedHash = BufferSchema.parse(tokenHash);

    const [row] = await database
      .select({
        familyId: oauthDeviceRefreshTokens.familyId,
        clientId: oauthDeviceRefreshTokens.clientId,
      })
      .from(oauthDeviceRefreshTokens)
      .where(eq(oauthDeviceRefreshTokens.tokenHash, parsedHash))
      .limit(1);

    return row ? DeviceRefreshTokenOwnerRecordSchema.parse(row) : undefined;
  },

  async revokeDeviceRefreshTokenFamily(familyId, now) {
    const parsedFamilyId = UuidSchema.parse(familyId);
    const patch = RevokeRefreshTokenPatchSchema.parse({ revokedAt: now });

    await database
      .update(oauthDeviceRefreshTokens)
      .set(patch)
      .where(
        and(
          eq(oauthDeviceRefreshTokens.familyId, parsedFamilyId),
          isNull(oauthDeviceRefreshTokens.revokedAt),
        ),
      );
  },

  async takeBetterAuthOpaqueTokenByHash(tokenHash) {
    const parsedHash = z.string().min(1).parse(tokenHash);

    const [deleted] = await database
      .delete(oauthAccessTokens)
      .where(
        and(
          eq(oauthAccessTokens.token, parsedHash),
          isNull(oauthAccessTokens.revoked),
        ),
      )
      .returning({
        id: oauthAccessTokens.id,
        clientId: oauthAccessTokens.clientId,
        userId: oauthAccessTokens.userId,
        referenceId: oauthAccessTokens.referenceId,
        refreshId: oauthAccessTokens.refreshId,
        scopes: oauthAccessTokens.scopes,
      });

    return deleted
      ? ConsumedBetterAuthOpaqueTokenSchema.parse(deleted)
      : undefined;
  },

  async revokeBetterAuthRefreshToken(input) {
    const parsedRefreshId = UuidSchema.parse(input.refreshId);
    const parsedClientId = z.string().min(1).parse(input.clientId);
    const parsedUserId = UuidSchema.parse(input.userId);
    const revokePatch = BetterAuthRefreshRevokePatchSchema.parse({
      revoked: input.now,
      rotatedAt: null,
      rotationReplayResponse: null,
      rotationReplayExpiresAt: null,
    });
    const clearReplayPatch = BetterAuthRefreshClearReplayPatchSchema.parse({
      rotationReplayResponse: null,
      rotationReplayExpiresAt: null,
    });

    await database
      .update(oauthRefreshTokens)
      .set(revokePatch)
      .where(eq(oauthRefreshTokens.id, parsedRefreshId));

    await database
      .update(oauthRefreshTokens)
      .set(clearReplayPatch)
      .where(
        and(
          eq(oauthRefreshTokens.clientId, parsedClientId),
          eq(oauthRefreshTokens.userId, parsedUserId),
        ),
      );
  },
});

export const createOAuthDeviceStore = (
  database: ControlDatabase,
): OAuthDeviceStore => buildOAuthDeviceStore(database);
