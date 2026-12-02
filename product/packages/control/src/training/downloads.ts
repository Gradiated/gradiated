import { createHash } from "node:crypto";
import { z } from "zod";
import { CARTRIDGE_FILE, EvaluationResultsSchema } from "@gradiated/contracts";
import type { ObjectStorage } from "../storage/object-storage.js";
import { ControlServiceError } from "../errors.js";
import { isWorkspaceObjectKey } from "./grad.js";

export type AdapterDownloads = {
  results?: (runId: string) => Promise<z.infer<typeof EvaluationResultsSchema>>;
  sign(
    uri: string,
    runId: string,
    sizeBytes: number,
    sha256: string,
    workspaceId?: string,
  ): Promise<{ url: string; expires_at: string }>;
};

type ArchiveStorage = Pick<
  ObjectStorage,
  "bucket" | "head" | "checksum" | "signDownload" | "read"
>;

// `artifacts` is the training bucket: grad's released bundles, read in place.
export const createAdapterDownloads = (
  storage: ArchiveStorage | undefined,
  artifacts?: ArchiveStorage,
): AdapterDownloads => {
  const archiveKey = (
    uri: string,
    runId: string,
    sha256: string,
    workspaceId?: string,
  ) => {
    // A grad bundle's key comes from grad's resolve; it must stay in the
    // version's workspace. Its SHA-256 is checked against S3's checksum below.
    const gradKey =
      artifacts && uri.startsWith(`s3://${artifacts.bucket}/`)
        ? uri.slice(`s3://${artifacts.bucket}/`.length)
        : undefined;
    if (
      artifacts &&
      gradKey &&
      workspaceId &&
      /^[0-9a-f-]{36}$/.test(workspaceId) &&
      /^[0-9a-f]{64}$/.test(sha256) &&
      /^[a-zA-Z0-9_./-]+$/.test(gradKey) &&
      gradKey
        .split("/")
        .every((part) => part && part !== "." && part !== "..") &&
      isWorkspaceObjectKey(gradKey, workspaceId)
    )
      return {
        storage: artifacts,
        key: gradKey,
        filename: `${sha256}.grad.tar.gz`,
        contentType: "application/gzip",
      };

    const bucket = storage?.bucket;
    const key = uri.slice(`s3://${bucket}/`.length);
    if (
      !storage ||
      !bucket ||
      !uri.startsWith(`s3://${bucket}/`) ||
      !/^[a-zA-Z0-9_./-]+$/.test(key) ||
      key.split("/").some((part) => part === ".." || part === ".")
    )
      return undefined;
    if (key.startsWith(`runs/${runId}/`) && key.endsWith(".tar.gz"))
      return {
        storage,
        key,
        filename: "adapter.tar.gz",
        contentType: "application/gzip",
      };
    if (
      key.startsWith(`cartridges/${runId}/`) &&
      key.endsWith(`/${CARTRIDGE_FILE}`)
    )
      return {
        storage,
        key,
        filename: CARTRIDGE_FILE,
        contentType: "application/octet-stream",
      };

    return undefined;
  };
  return {
    async results(runId) {
      if (!storage)
        throw new ControlServiceError(
          "unavailable",
          "Evaluation storage is not configured.",
        );

      try {
        const prefix = `runs/${runId}/evaluation/`;
        const manifest = z
          .object({
            key: z.string(),
            size_bytes: z
              .number()
              .int()
              .positive()
              .max(8 * 1024 * 1024),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
          })
          .parse(
            JSON.parse(
              Buffer.from(
                await storage.read(`${prefix}result.json`, {
                  maxBytes: 4096,
                  timeoutMs: 10_000,
                }),
              ).toString("utf8"),
            ),
          );
        if (
          !manifest.key.startsWith(prefix) ||
          manifest.key.split("/").some((part) => part === ".." || part === ".")
        )
          throw new Error("Invalid evaluation artifact.");

        const bytes = await storage.read(manifest.key, {
          maxBytes: manifest.size_bytes,
          timeoutMs: 10_000,
        });
        if (
          bytes.length !== manifest.size_bytes ||
          createHash("sha256").update(bytes).digest("hex") !== manifest.sha256
        )
          throw new Error("Evaluation integrity check failed.");

        return EvaluationResultsSchema.parse(
          JSON.parse(Buffer.from(bytes).toString("utf8")),
        );
      } catch {
        throw new ControlServiceError(
          "unavailable",
          "Evaluation results could not be loaded. Please try again.",
        );
      }
    },
    async sign(uri, runId, sizeBytes, sha256, workspaceId) {
      const archive = archiveKey(uri, runId, sha256, workspaceId);
      if (!archive)
        throw new ControlServiceError(
          "unavailable",
          "The adapter archive is unavailable.",
        );
      const { storage, key } = archive;

      try {
        const object = await storage.head(key, true);
        if (object.sizeBytes !== sizeBytes)
          throw new Error("Adapter size mismatch.");

        if (!object.versionId || object.versionId === "null")
          throw new Error("Adapter archive requires versioned storage.");
        if (object.sha256) {
          if (object.sha256 !== sha256)
            throw new Error("Adapter checksum mismatch.");
        } else {
          const checksum = await storage.checksum(key, {
            versionId: object.versionId,
            maxBytes: sizeBytes,
          });
          if (checksum.sizeBytes !== sizeBytes || checksum.sha256 !== sha256)
            throw new Error("Adapter checksum mismatch.");
        }

        const expiresAt = new Date(Date.now() + 300_000);
        const url = await storage.signDownload(key, {
          versionId: object.versionId,
          expiresIn: 300,
          filename: archive.filename,
          contentType: archive.contentType,
        });
        return { url, expires_at: expiresAt.toISOString() };
      } catch {
        throw new ControlServiceError(
          "unavailable",
          "The adapter archive could not be downloaded. Please try again.",
        );
      }
    },
  };
};
