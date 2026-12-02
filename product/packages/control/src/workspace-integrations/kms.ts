import {
  DecryptCommand,
  GenerateDataKeyCommand,
  KMSClient,
} from "@aws-sdk/client-kms";

import type { KeyWrapper } from "./cipher.js";

/**
 * AWS KMS data keys for integration credentials. Credentials and region come
 * from the standard AWS chain (the API's Pod Identity in production).
 */
export const createKmsKeyWrapper = (
  client: KMSClient = new KMSClient({ maxAttempts: 3 }),
): KeyWrapper => {
  const bytes = (value: Uint8Array | undefined, what: string): Buffer => {
    if (!value) throw new Error(`KMS returned no ${what}.`);

    return Buffer.from(value);
  };

  return {
    async generateDataKey(keyId, context) {
      const out = await client.send(
        new GenerateDataKeyCommand({
          KeyId: keyId,
          KeySpec: "AES_256",
          EncryptionContext: context,
        }),
      );

      return {
        plaintext: bytes(out.Plaintext, "data key"),
        wrapped: bytes(out.CiphertextBlob, "wrapped data key"),
      };
    },
    async unwrap(wrapped, context) {
      const out = await client.send(
        new DecryptCommand({
          CiphertextBlob: wrapped,
          EncryptionContext: context,
        }),
      );

      return bytes(out.Plaintext, "data key");
    },
  };
};
