import { createHash, randomBytes } from "node:crypto";

import { v7 as uuidv7 } from "uuid";

import type { ControlDatabase } from "../db/client.js";
import { ControlServiceError } from "../errors.js";
import { OAUTH_ACCESS_TOKEN_PREFIX } from "../workspaces/service.js";
import type { TrainingMemberRecord } from "../workspaces/service.js";
import {
  OAUTH_TRAINING_SCOPE,
  OAUTH_WORKSPACE_SCOPE,
} from "../workspaces/store.js";
import {
  createOAuthDeviceStore,
  type ConsumedBetterAuthOpaqueToken,
  type OAuthClientRecord,
  type OAuthDeviceStore,
} from "./store.js";

export type { ConsumedBetterAuthOpaqueToken };

export const OAUTH_DEVICE_REFRESH_TOKEN_PREFIX = "gradr_";
export const OAUTH_DEVICE_CODE_GRANT_TYPE =
  "urn:ietf:params:oauth:grant-type:device_code";
export const OAUTH_DEFAULT_CLI_CLIENT_ID = "grad-cli";
export const OAUTH_DEFAULT_CLI_CLIENT_NAME = "grad CLI";

export const DEVICE_USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
export const DEVICE_USER_CODE_LENGTH = 8;
export const DEVICE_CODE_TTL_SECONDS = 10 * 60;
export const DEVICE_POLL_INTERVAL_SECONDS = 5;
export const DEVICE_POLL_INTERVAL_INCREMENT_SECONDS = 5;
export const DEVICE_POLL_INTERVAL_MAX_SECONDS = 30;
export const DEVICE_REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const MCP_ACCESS_TOKEN_TTL_SECONDS = 60 * 60;

const OPAQUE_TOKEN_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const OPAQUE_TOKEN_LENGTH = 32;
const UNIQUE_VIOLATION = "23505";

const sha256Buffer = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

const oauthTokenHash = (unprefixedToken: string): string =>
  createHash("sha256").update(unprefixedToken).digest("base64url");

export const normalizeDeviceUserCode = (value: string): string =>
  value.toUpperCase().replace(/[\s-]+/g, "");

export const formatDeviceUserCode = (normalized: string): string =>
  normalized.length === DEVICE_USER_CODE_LENGTH
    ? `${normalized.slice(0, 4)}-${normalized.slice(4)}`
    : normalized;

const generateUniformString = (alphabet: string, length: number): string => {
  const limit = 256 - (256 % alphabet.length);
  let output = "";

  while (output.length < length) {
    const bytes = randomBytes(length * 2);

    for (const byte of bytes) {
      if (byte >= limit) continue;

      output += alphabet[byte % alphabet.length];
      if (output.length === length) break;
    }
  }

  return output;
};

const generateDeviceCode = (): string => randomBytes(32).toString("base64url");

const generateDeviceRefreshToken = (): string =>
  `${OAUTH_DEVICE_REFRESH_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;

const generateDeviceUserCode = (): {
  normalized: string;
  formatted: string;
} => {
  const normalized = generateUniformString(
    DEVICE_USER_CODE_ALPHABET,
    DEVICE_USER_CODE_LENGTH,
  );

  return { normalized, formatted: formatDeviceUserCode(normalized) };
};

const isUniqueViolation = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && error.code === UNIQUE_VIOLATION) return true;

  return (
    "cause" in error && error.cause !== error && isUniqueViolation(error.cause)
  );
};

const isActivePublicClient = (
  client: OAuthClientRecord | undefined,
): client is OAuthClientRecord => {
  if (!client || client.disabled) return false;

  return (
    client.tokenEndpointAuthMethod === "none" ||
    (client.tokenEndpointAuthMethod === null && !client.clientSecret)
  );
};

export interface OAuthPublicClient {
  clientId: string;
  clientName: string;
  isBuiltIn: boolean;
  scopes: string[] | null;
  resources: string[];
}

export interface CreatedDeviceAuthorization {
  deviceCode: string;
  userCode: string;
  expiresIn: number;
  interval: number;
  expiresAt: Date;
}

export interface PendingDeviceAuthorization {
  clientName: string;
  scopes: string[];
  resource: string;
  expiresAt: Date;
}

export type DevicePollResult =
  | {
      outcome: "approved";
      clientId: string;
      userId: string;
      workspaceId: string;
      scopes: string[];
      resource: string;
    }
  | {
      outcome:
        | "authorization_pending"
        | "slow_down"
        | "access_denied"
        | "expired_token"
        | "invalid_grant";
      description: string;
    };

export type DeviceRefreshRotationResult =
  | {
      outcome: "rotated";
      refreshToken: string;
      clientId: string;
      userId: string;
      workspaceId: string;
      scopes: string[];
      resource: string;
      member: TrainingMemberRecord;
    }
  | {
      outcome: "invalid_grant" | "invalid_scope";
      description: string;
    };

export interface OAuthDeviceService {
  findPublicClient(clientId: string): Promise<OAuthPublicClient | undefined>;
  createDeviceAuthorization(input: {
    clientId: string;
    clientName: string;
    scopes: string[];
    resource: string;
    ttlSeconds?: number;
    intervalSeconds?: number;
  }): Promise<CreatedDeviceAuthorization>;
  lookupPendingDeviceCode(
    userCode: string,
  ): Promise<PendingDeviceAuthorization | undefined>;
  decideDeviceCode(input: {
    userCode: string;
    accept: boolean;
    userId: string;
    workspaceId?: string;
  }): Promise<{ status: "approved" | "denied" }>;
  pollDeviceCode(input: {
    deviceCode: string;
    clientId: string;
    resource?: string;
  }): Promise<DevicePollResult>;
  issueDeviceRefreshToken(input: {
    clientId: string;
    userId: string;
    workspaceId: string;
    scopes: string[];
    resource: string;
    familyId?: string;
  }): Promise<{ refreshToken: string; expiresAt: Date; familyId: string }>;
  issueDeviceMcpAccessToken(input: {
    clientId: string;
    userId: string;
    workspaceId: string;
    scopes: string[];
    resource: string;
  }): Promise<{ accessToken: string; expiresIn: number } | undefined>;
  rotateDeviceRefreshToken(input: {
    refreshToken: string;
    clientId: string;
    resource?: string;
    requestedScopes?: string[];
    verifyMember: (
      userId: string,
      workspaceId: string,
    ) => Promise<TrainingMemberRecord>;
  }): Promise<DeviceRefreshRotationResult>;
  revokeDeviceRefreshToken(input: {
    token: string;
    clientId?: string;
  }): Promise<void>;
  takeBetterAuthOpaqueToken(
    accessToken: string,
  ): Promise<ConsumedBetterAuthOpaqueToken | undefined>;
  revokeBetterAuthRefreshToken(
    refreshId: string,
    clientId: string,
    userId: string,
  ): Promise<void>;
}

export const createOAuthDeviceService = (
  database: ControlDatabase,
  options: { now?: () => Date; store?: OAuthDeviceStore } = {},
): OAuthDeviceService => {
  const clock = options.now ?? (() => new Date());
  const store = options.store ?? createOAuthDeviceStore(database);

  const isClientAllowed = async (
    targetStore: OAuthDeviceStore,
    clientId: string,
  ): Promise<boolean> => {
    if (clientId === OAUTH_DEFAULT_CLI_CLIENT_ID) return true;

    const client = await targetStore.findClientById(clientId);

    return isActivePublicClient(client);
  };

  return {
    async findPublicClient(clientId) {
      if (clientId === OAUTH_DEFAULT_CLI_CLIENT_ID) {
        return {
          clientId: OAUTH_DEFAULT_CLI_CLIENT_ID,
          clientName: OAUTH_DEFAULT_CLI_CLIENT_NAME,
          isBuiltIn: true,
          scopes: null,
          resources: [],
        };
      }

      const client = await store.findClientById(clientId);

      if (!isActivePublicClient(client)) return undefined;

      return {
        clientId: client.clientId,
        clientName: client.name?.trim() || client.clientId,
        isBuiltIn: false,
        scopes: client.scopes,
        resources: client.resources,
      };
    },

    async createDeviceAuthorization(input) {
      const ttlSeconds = input.ttlSeconds ?? DEVICE_CODE_TTL_SECONDS;
      const intervalSeconds =
        input.intervalSeconds ?? DEVICE_POLL_INTERVAL_SECONDS;
      const now = clock();
      const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const deviceCode = generateDeviceCode();
        const { normalized, formatted } = generateDeviceUserCode();

        try {
          await store.insertDeviceCode({
            id: uuidv7(),
            deviceCodeHash: sha256Buffer(deviceCode),
            userCodeHash: sha256Buffer(normalized),
            clientId: input.clientId,
            clientName: input.clientName,
            scopes: input.scopes,
            resource: input.resource,
            status: "pending",
            intervalSeconds,
            expiresAt,
            createdAt: now,
          });

          return {
            deviceCode,
            userCode: formatted,
            expiresIn: ttlSeconds,
            interval: intervalSeconds,
            expiresAt,
          };
        } catch (error) {
          if (isUniqueViolation(error) && attempt < 4) continue;
          throw error;
        }
      }

      throw new ControlServiceError(
        "unavailable",
        "Could not generate a unique device authorization code.",
      );
    },

    async lookupPendingDeviceCode(userCode) {
      const normalized = normalizeDeviceUserCode(userCode);

      if (!normalized) return undefined;

      return store.findPendingDeviceCodeByUserCodeHash(
        sha256Buffer(normalized),
        clock(),
      );
    },

    async decideDeviceCode(input) {
      const normalized = normalizeDeviceUserCode(input.userCode);

      if (!normalized) {
        throw new ControlServiceError(
          "not_found",
          "The device authorization code was not found or has expired.",
        );
      }

      const hash = sha256Buffer(normalized);
      const now = clock();

      if (input.accept) {
        if (!input.workspaceId) {
          throw new ControlServiceError(
            "forbidden",
            "A workspace is required to approve device access.",
          );
        }

        const approved = await store.approvePendingDeviceCode({
          userCodeHash: hash,
          userId: input.userId,
          workspaceId: input.workspaceId,
          now,
        });

        if (approved) return { status: "approved" };
      } else {
        const denied = await store.denyPendingDeviceCode({
          userCodeHash: hash,
          now,
        });

        if (denied) return { status: "denied" };
      }

      const existing = await store.findDeviceCodeStatusByUserCodeHash(hash);

      if (
        existing &&
        existing.status !== "pending" &&
        existing.expiresAt > now
      ) {
        throw new ControlServiceError(
          "conflict",
          "This device authorization code has already been used.",
        );
      }

      throw new ControlServiceError(
        "not_found",
        "The device authorization code was not found or has expired.",
      );
    },

    async pollDeviceCode(input) {
      const hash = sha256Buffer(input.deviceCode);
      const now = clock();
      const row = await store.findDeviceCodeByDeviceCodeHash(hash);

      if (!row || row.clientId !== input.clientId) {
        return {
          outcome: "invalid_grant",
          description: "Invalid device code or client.",
        };
      }

      if (!(await isClientAllowed(store, row.clientId))) {
        return {
          outcome: "invalid_grant",
          description: "The OAuth client is disabled or no longer exists.",
        };
      }

      if (input.resource !== undefined && row.resource !== input.resource) {
        return {
          outcome: "invalid_grant",
          description:
            "Requested resource does not match the device authorization.",
        };
      }

      if (row.status === "consumed") {
        return {
          outcome: "invalid_grant",
          description: "The device code has already been redeemed.",
        };
      }

      if (row.status === "denied") {
        return {
          outcome: "access_denied",
          description: "The user denied the authorization request.",
        };
      }

      if (row.expiresAt <= now) {
        return {
          outcome: "expired_token",
          description: "The device code has expired.",
        };
      }

      if (row.status === "pending") {
        const elapsedMs = row.lastPolledAt
          ? now.getTime() - row.lastPolledAt.getTime()
          : Number.POSITIVE_INFINITY;

        if (elapsedMs < row.intervalSeconds * 1000) {
          await store.recordDeviceCodeSlowDown({
            id: row.id,
            incrementSeconds: DEVICE_POLL_INTERVAL_INCREMENT_SECONDS,
            maxSeconds: DEVICE_POLL_INTERVAL_MAX_SECONDS,
            now,
          });

          return {
            outcome: "slow_down",
            description:
              "Polling too frequently; increase the polling interval.",
          };
        }

        await store.recordDeviceCodePoll({ id: row.id, now });

        return {
          outcome: "authorization_pending",
          description: "The authorization request is still pending.",
        };
      }

      const consumed = await store.consumeApprovedDeviceCode({
        id: row.id,
        now,
      });

      if (!consumed || !consumed.userId || !consumed.workspaceId) {
        return {
          outcome: "invalid_grant",
          description: "The device code has already been redeemed.",
        };
      }

      return {
        outcome: "approved",
        clientId: consumed.clientId,
        userId: consumed.userId,
        workspaceId: consumed.workspaceId,
        scopes: consumed.scopes,
        resource: consumed.resource,
      };
    },

    async issueDeviceRefreshToken(input) {
      const now = clock();
      const expiresAt = new Date(
        now.getTime() + DEVICE_REFRESH_TOKEN_TTL_SECONDS * 1000,
      );
      const familyId = input.familyId ?? uuidv7();
      const refreshToken = generateDeviceRefreshToken();

      await store.insertDeviceRefreshToken({
        id: uuidv7(),
        familyId,
        tokenHash: sha256Buffer(refreshToken),
        clientId: input.clientId,
        userId: input.userId,
        workspaceId: input.workspaceId,
        scopes: input.scopes,
        resource: input.resource,
        expiresAt,
        createdAt: now,
      });

      return { refreshToken, expiresAt, familyId };
    },

    async issueDeviceMcpAccessToken(input) {
      const client = await store.findClientById(input.clientId);

      if (!isActivePublicClient(client)) return undefined;

      const now = clock();
      const expiresAt = new Date(
        now.getTime() + MCP_ACCESS_TOKEN_TTL_SECONDS * 1000,
      );
      const rawToken = generateUniformString(
        OPAQUE_TOKEN_ALPHABET,
        OPAQUE_TOKEN_LENGTH,
      );

      await store.insertOAuthAccessToken({
        id: uuidv7(),
        token: oauthTokenHash(rawToken),
        clientId: input.clientId,
        userId: input.userId,
        referenceId: input.workspaceId,
        resources: [input.resource],
        scopes: input.scopes,
        createdAt: now,
        expiresAt,
      });

      return {
        accessToken: `${OAUTH_ACCESS_TOKEN_PREFIX}${rawToken}`,
        expiresIn: MCP_ACCESS_TOKEN_TTL_SECONDS,
      };
    },

    async rotateDeviceRefreshToken(input) {
      const now = clock();
      const tokenHash = sha256Buffer(input.refreshToken);

      return store.withTransaction(async (txStore) => {
        const row =
          await txStore.findDeviceRefreshTokenByHashForUpdate(tokenHash);

        if (!row || row.clientId !== input.clientId) {
          return {
            outcome: "invalid_grant",
            description: "Invalid refresh token.",
          };
        }

        // Reusing a rotated or revoked refresh token revokes the entire token family.
        if (row.rotatedAt !== null || row.revokedAt !== null) {
          await txStore.revokeDeviceRefreshTokenFamily(row.familyId, now);

          return {
            outcome: "invalid_grant",
            description: "The refresh token has already been used or revoked.",
          };
        }

        if (!(await isClientAllowed(txStore, row.clientId))) {
          await txStore.revokeDeviceRefreshTokenFamily(row.familyId, now);

          return {
            outcome: "invalid_grant",
            description: "The OAuth client is disabled or no longer exists.",
          };
        }

        if (row.expiresAt <= now) {
          return {
            outcome: "invalid_grant",
            description: "The refresh token has expired.",
          };
        }

        if (input.resource !== undefined && row.resource !== input.resource) {
          return {
            outcome: "invalid_grant",
            description:
              "Requested resource does not match the refresh token grant.",
          };
        }

        const requestedScopes = input.requestedScopes
          ? [...new Set(input.requestedScopes)]
          : undefined;

        if (
          requestedScopes &&
          requestedScopes.length > 0 &&
          !requestedScopes.every((scope) => row.scopes.includes(scope))
        ) {
          return {
            outcome: "invalid_scope",
            description:
              "Requested scope exceeds the originally granted scopes.",
          };
        }

        const effectiveScopes =
          requestedScopes && requestedScopes.length > 0
            ? requestedScopes
            : row.scopes;

        const retainsAccessScope =
          (row.scopes.includes(OAUTH_TRAINING_SCOPE) &&
            effectiveScopes.includes(OAUTH_TRAINING_SCOPE)) ||
          (row.scopes.includes(OAUTH_WORKSPACE_SCOPE) &&
            effectiveScopes.includes(OAUTH_WORKSPACE_SCOPE));

        if (!retainsAccessScope) {
          return {
            outcome: "invalid_scope",
            description:
              "Requested scope must retain the granted resource access scope.",
          };
        }

        let member: TrainingMemberRecord;

        try {
          member = await input.verifyMember(row.userId, row.workspaceId);
        } catch (error) {
          if (
            error instanceof ControlServiceError &&
            (error.code === "forbidden" || error.code === "not_found")
          ) {
            await txStore.revokeDeviceRefreshTokenFamily(row.familyId, now);

            return {
              outcome: "invalid_grant",
              description: "Workspace access is no longer active.",
            };
          }

          throw error;
        }

        const rotated = await txStore.markDeviceRefreshTokenRotated({
          id: row.id,
          now,
        });

        if (!rotated) {
          await txStore.revokeDeviceRefreshTokenFamily(row.familyId, now);

          return {
            outcome: "invalid_grant",
            description: "The refresh token has already been used or revoked.",
          };
        }

        const nextRefreshToken = generateDeviceRefreshToken();
        const nextExpiresAt = new Date(
          now.getTime() + DEVICE_REFRESH_TOKEN_TTL_SECONDS * 1000,
        );

        await txStore.insertDeviceRefreshToken({
          id: uuidv7(),
          familyId: row.familyId,
          tokenHash: sha256Buffer(nextRefreshToken),
          clientId: row.clientId,
          userId: row.userId,
          workspaceId: row.workspaceId,
          scopes: effectiveScopes,
          resource: row.resource,
          expiresAt: nextExpiresAt,
          createdAt: now,
        });

        return {
          outcome: "rotated",
          refreshToken: nextRefreshToken,
          clientId: row.clientId,
          userId: row.userId,
          workspaceId: row.workspaceId,
          scopes: effectiveScopes,
          resource: row.resource,
          member,
        };
      });
    },

    async revokeDeviceRefreshToken(input) {
      const now = clock();
      const row = await store.findDeviceRefreshTokenOwnerByHash(
        sha256Buffer(input.token),
      );

      if (!row) return;
      if (input.clientId !== undefined && row.clientId !== input.clientId)
        return;

      await store.revokeDeviceRefreshTokenFamily(row.familyId, now);
    },

    async takeBetterAuthOpaqueToken(accessToken) {
      if (!accessToken.startsWith(OAUTH_ACCESS_TOKEN_PREFIX)) return undefined;

      const hashed = oauthTokenHash(
        accessToken.slice(OAUTH_ACCESS_TOKEN_PREFIX.length),
      );

      return store.takeBetterAuthOpaqueTokenByHash(hashed);
    },

    async revokeBetterAuthRefreshToken(refreshId, clientId, userId) {
      await store.revokeBetterAuthRefreshToken({
        refreshId,
        clientId,
        userId,
        now: clock(),
      });
    },
  };
};
