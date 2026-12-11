import { createHash, randomBytes } from "node:crypto";

import { v7 as uuidv7 } from "uuid";

import type { ControlDatabase } from "../db/client.js";
import { ControlServiceError } from "../errors.js";
import {
  createOAuthDeviceStore,
  type BuiltInOAuthClient,
  type OAuthClientRecord,
  type OAuthDeviceStore,
  type OAuthResourceSeed,
} from "./store.js";

export type { BuiltInOAuthClient, OAuthResourceSeed };

export const OAUTH_ACCESS_TOKEN_PREFIX = "grada_";
export const OAUTH_REFRESH_TOKEN_PREFIX = "gradr_";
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

const UNIQUE_VIOLATION = "23505";

const sha256Buffer = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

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
  clientId: string;
  clientName: string;
  scopes: string[];
  resources: string[];
  expiresAt: Date;
}

export type DevicePollResult =
  | {
      outcome: "approved";
      // The consumed code: releaseDeviceCode puts it back if issuance fails.
      codeId: string;
      clientId: string;
      userId: string;
      workspaceId: string;
      scopes: string[];
      resources: string[];
      // The one approved resource this token is for.
      resource: string;
    }
  | {
      outcome:
        | "authorization_pending"
        | "slow_down"
        | "access_denied"
        | "expired_token"
        | "invalid_grant"
        | "invalid_target";
      description: string;
    };

export interface OAuthDeviceService {
  findPublicClient(clientId: string): Promise<OAuthPublicClient | undefined>;
  // The resources an active client of any kind is registered for.
  clientResources(clientId: string): Promise<string[] | undefined>;
  createDeviceAuthorization(input: {
    clientId: string;
    clientName: string;
    scopes: string[];
    resources: string[];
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
  }): Promise<{ status: "approved"; clientId: string } | { status: "denied" }>;
  // `resources` are the token request's; an unusable target leaves the code unconsumed.
  pollDeviceCode(input: {
    deviceCode: string;
    clientId: string;
    resources?: readonly string[];
  }): Promise<DevicePollResult>;
  // A consumed code whose token issuance failed is approved again, so the
  // client's next poll can still redeem it.
  releaseDeviceCode(input: { codeId: string }): Promise<void>;
  ensureBuiltInClients(input: {
    resources: readonly OAuthResourceSeed[];
    clients: readonly BuiltInOAuthClient[];
  }): Promise<void>;
}

export const createOAuthDeviceService = (
  database: ControlDatabase,
  options: { now?: () => Date; store?: OAuthDeviceStore } = {},
): OAuthDeviceService => {
  const clock = options.now ?? (() => new Date());
  const store = options.store ?? createOAuthDeviceStore(database);

  const isClientAllowed = async (clientId: string): Promise<boolean> =>
    isActivePublicClient(await store.findClientById(clientId));

  return {
    async findPublicClient(clientId) {
      const client = await store.findClientById(clientId);

      if (!isActivePublicClient(client)) return undefined;

      return {
        clientId: client.clientId,
        clientName: client.name?.trim() || client.clientId,
        isBuiltIn: client.clientId === OAUTH_DEFAULT_CLI_CLIENT_ID,
        scopes: client.scopes,
        resources: client.resources,
      };
    },

    async clientResources(clientId) {
      const client = await store.findClientById(clientId);

      return client && !client.disabled ? client.resources : undefined;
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
            resources: input.resources,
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

        if (approved)
          return { status: "approved", clientId: approved.clientId };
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

      if (!(await isClientAllowed(row.clientId))) {
        return {
          outcome: "invalid_grant",
          description: "The OAuth client is disabled or no longer exists.",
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

      const requested = input.resources ?? [];
      const resource =
        requested.length === 0 && row.resources.length === 1
          ? row.resources[0]
          : requested.length === 1 && row.resources.includes(requested[0]!)
            ? requested[0]
            : undefined;
      if (!resource) {
        return {
          outcome: "invalid_target",
          description:
            requested.length > 1
              ? "Name one resource per token request."
              : requested.length === 1
                ? "Requested resource was not authorized by the user."
                : "This device code covers several resources; name one.",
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
        codeId: row.id,
        clientId: consumed.clientId,
        userId: consumed.userId,
        workspaceId: consumed.workspaceId,
        scopes: consumed.scopes,
        resources: consumed.resources,
        resource,
      };
    },

    async releaseDeviceCode(input) {
      await store.releaseConsumedDeviceCode({ id: input.codeId, now: clock() });
    },

    async ensureBuiltInClients(input) {
      const now = clock();

      await store.withTransaction(async (txStore) => {
        await txStore.ensureResources(input.resources);
        for (const client of input.clients)
          await txStore.upsertBuiltInClient(client, now);
      });
    },
  };
};
