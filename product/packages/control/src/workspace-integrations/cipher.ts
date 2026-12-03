import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

import type { IntegrationCredentials } from "@gradiated/contracts";

/**
 * Integration credentials at rest: one JSON object per integration, sealed
 * with AES-256-GCM under a random 96-bit nonce, with the workspace and
 * integration ids as additional data so a ciphertext can't be moved to
 * another row.
 *
 * - KMS (production, `INTEGRATIONS_KMS_KEY_ID`): envelope encryption. Each
 *   seal gets a fresh data key from KMS, wrapped by the API's KMS key with the
 *   same ids as encryption context; only the wrapped key is stored.
 * - Local (development and tests, `INTEGRATIONS_ENCRYPTION_KEY`): one 32-byte
 *   key seals every value.
 */
export interface SealedCredentials {
  keyId: string;
  nonce: Buffer;
  // Ciphertext followed by the 16-byte GCM tag.
  ciphertext: Buffer;
  wrappedKey: Buffer | null;
}

export interface CredentialsCipher {
  seal(
    workspaceId: string,
    integrationId: string,
    credentials: IntegrationCredentials,
  ): Promise<SealedCredentials>;
  open(
    workspaceId: string,
    integrationId: string,
    sealed: SealedCredentials,
  ): Promise<IntegrationCredentials>;
}

// The slice of AWS KMS envelope encryption needs (./kms.ts; a fake in tests).
export interface KeyWrapper {
  generateDataKey(
    keyId: string,
    context: Record<string, string>,
  ): Promise<{ plaintext: Buffer; wrapped: Buffer }>;
  unwrap(wrapped: Buffer, context: Record<string, string>): Promise<Buffer>;
}

const TAG_BYTES = 16;

const additionalData = (workspaceId: string, integrationId: string) =>
  Buffer.from(`${workspaceId}\u0000${integrationId}`, "utf8");

const kmsContext = (workspaceId: string, integrationId: string) => ({
  gradiated_workspace: workspaceId,
  gradiated_integration: integrationId,
});

const encrypt = (key: Buffer, aad: Buffer, plaintext: string) => {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return { nonce, ciphertext };
};

const decrypt = (key: Buffer, aad: Buffer, sealed: SealedCredentials) => {
  const decipher = createDecipheriv("aes-256-gcm", key, sealed.nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.ciphertext.subarray(-TAG_BYTES));

  return Buffer.concat([
    decipher.update(sealed.ciphertext.subarray(0, -TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
};

export const parseEncryptionKey = (value: string): Buffer => {
  const key = Buffer.from(value.trim(), "base64");
  if (key.length !== 32 || key.toString("base64") !== value.trim())
    throw new Error(
      "INTEGRATIONS_ENCRYPTION_KEY must be 32 random bytes in base64 (openssl rand -base64 32).",
    );

  return key;
};

const localKeyId = (key: Buffer) =>
  `local:${createHash("sha256").update("gradiated-integrations:").update(key).digest("hex").slice(0, 16)}`;

/** Null when neither a KMS key nor a local key is configured. */
export const createCredentialsCipher = (options: {
  kmsKeyId?: string | undefined;
  kms?: KeyWrapper | undefined;
  localKey?: string | undefined;
}): CredentialsCipher | null => {
  const local = options.localKey ? parseEncryptionKey(options.localKey) : null;
  const localId = local ? localKeyId(local) : null;
  const { kmsKeyId, kms } = options;
  if (kmsKeyId && !kms) throw new Error("A KMS key needs a KMS client.");
  if (!kmsKeyId && !local) return null;

  return {
    async seal(workspaceId, integrationId, credentials) {
      const aad = additionalData(workspaceId, integrationId);
      const plaintext = JSON.stringify(credentials);
      if (kmsKeyId && kms) {
        const dataKey = await kms.generateDataKey(
          kmsKeyId,
          kmsContext(workspaceId, integrationId),
        );
        try {
          return {
            keyId: `kms:${kmsKeyId}`,
            wrappedKey: dataKey.wrapped,
            ...encrypt(dataKey.plaintext, aad, plaintext),
          };
        } finally {
          dataKey.plaintext.fill(0);
        }
      }

      return {
        keyId: localId as string,
        wrappedKey: null,
        ...encrypt(local as Buffer, aad, plaintext),
      };
    },

    async open(workspaceId, integrationId, sealed) {
      const aad = additionalData(workspaceId, integrationId);
      let plaintext: string;
      if (sealed.wrappedKey) {
        if (!kms)
          throw new Error(
            `Integration ${integrationId} is sealed with KMS, which is not configured.`,
          );
        const key = await kms.unwrap(
          sealed.wrappedKey,
          kmsContext(workspaceId, integrationId),
        );
        try {
          plaintext = decrypt(key, aad, sealed);
        } finally {
          key.fill(0);
        }
      } else {
        if (!local || sealed.keyId !== localId)
          throw new Error(
            `Integration ${integrationId} is sealed with local key ${sealed.keyId}, which is not configured.`,
          );
        plaintext = decrypt(local, aad, sealed);
      }

      return JSON.parse(plaintext) as IntegrationCredentials;
    },
  };
};
