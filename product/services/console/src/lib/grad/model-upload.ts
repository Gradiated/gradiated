import type { PublishedVersion } from "@/api/grad";
import { errorMessage, httpStatus, isClientError } from "@/lib/errors";
import type { TrainableModel } from "@/lib/grad/types";
import { sha256Hex, uploadHeaders, uploadTarget } from "@/lib/grad/upload";

export type ModelUploadStage =
  "packing" | "uploading" | "importing" | "publishing";

export const MODEL_UPLOAD_STAGE_LABEL: Record<ModelUploadStage, string> = {
  packing: "Packing adapter…",
  uploading: "Uploading adapter…",
  importing: "Validating artifact…",
  publishing: "Publishing version…",
};

const TAR_BLOCK_BYTES = 512;
const MAX_TAR_FILE_BYTES = 8 ** 11 - 1;
const DEFAULT_POLL_TIMEOUT_MS = 5 * 60_000;
const POLL_BACKOFF_MS = [500, 1_000, 2_000] as const;

const textEncoder = new TextEncoder();

const writeAscii = (
  target: Uint8Array,
  value: string,
  offset: number,
  width: number,
) => {
  const encoded = textEncoder.encode(value);
  target.set(encoded.subarray(0, width), offset);
};

const ustarHeader = (name: string, size: number): Uint8Array<ArrayBuffer> => {
  if (!name || name.includes("\0")) {
    throw new Error(`Invalid tar entry name: ${name}`);
  }
  if (!Number.isInteger(size) || size < 0 || size > MAX_TAR_FILE_BYTES) {
    throw new Error(`Invalid tar member size for ${name}: ${size}`);
  }

  const header = new Uint8Array(TAR_BLOCK_BYTES);
  let prefix = "";
  let base = name;
  if (textEncoder.encode(base).byteLength > 100) {
    const cut = name.lastIndexOf("/", 155);
    prefix = cut > 0 ? name.slice(0, cut) : "";
    base = cut > 0 ? name.slice(cut + 1) : name;
    if (
      !prefix ||
      textEncoder.encode(base).byteLength > 100 ||
      textEncoder.encode(prefix).byteLength > 155
    ) {
      throw new Error(`Tar entry name is too long: ${name}`);
    }
  }

  writeAscii(header, base, 0, 100);
  writeAscii(header, "0000644\0", 100, 8);
  writeAscii(header, "0000000\0", 108, 8);
  writeAscii(header, "0000000\0", 116, 8);
  writeAscii(header, `${size.toString(8).padStart(11, "0")}\0`, 124, 12);
  writeAscii(header, "00000000000\0", 136, 12);
  writeAscii(header, "        ", 148, 8);
  writeAscii(header, "0", 156, 1);
  writeAscii(header, "ustar\0", 257, 6);
  writeAscii(header, "00", 263, 2);
  if (prefix) writeAscii(header, prefix, 345, 155);

  let checksum = 0;
  for (const byte of header) checksum += byte;
  writeAscii(header, `${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8);

  return header;
};

export interface TarEntry {
  name: string;
  blob: Blob;
}

// Builds a POSIX ustar archive lazily as a Blob so large safetensors weights
// stream straight through SHA-256 and PUT without copying into RAM.
export const packUstarTar = (entries: readonly TarEntry[]): Blob => {
  if (entries.length === 0) {
    throw new Error("At least one file is required to build an archive.");
  }

  const sorted = [...entries].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const parts: BlobPart[] = [];

  for (const entry of sorted) {
    parts.push(ustarHeader(entry.name, entry.blob.size), entry.blob);
    const remainder = entry.blob.size % TAR_BLOCK_BYTES;
    if (remainder !== 0) {
      parts.push(new Uint8Array(TAR_BLOCK_BYTES - remainder));
    }
  }

  parts.push(new Uint8Array(TAR_BLOCK_BYTES * 2));
  return new Blob(parts, { type: "application/x-tar" });
};

// Maps a task name to a valid grad artifact name: ^[a-z0-9][a-z0-9._-]{0,63}$.
export const gradArtifactName = (taskName: string): string => {
  const slug = taskName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, 64)
    .replace(/[-._]+$/, "");

  return slug || "adapter";
};

export const resolveGradBaseModel = (
  baseModels: readonly Pick<TrainableModel, "id" | "hfRepo">[],
  candidates: readonly (string | undefined)[],
): string => {
  const cleaned = candidates
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  for (const candidate of cleaned) {
    const exact = baseModels.find(
      (model) => model.hfRepo === candidate || model.id === candidate,
    );
    if (exact) return exact.id;
  }

  for (const candidate of cleaned) {
    const lower = candidate.toLowerCase();
    const insensitive = baseModels.find(
      (model) =>
        model.hfRepo?.toLowerCase() === lower ||
        model.id.toLowerCase() === lower,
    );
    if (insensitive) return insensitive.id;
  }

  return cleaned[0] ?? "";
};

const errorCode = (error: unknown): string | undefined => {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  return typeof error.code === "string" && error.code ? error.code : undefined;
};

export const isModelUploadsClosedError = (error: unknown): boolean =>
  httpStatus(error) === 410 || errorCode(error) === "use_grad_artifacts_upload";

export const isAbortError = (error: unknown): boolean =>
  (error instanceof DOMException && error.name === "AbortError") ||
  (error instanceof Error &&
    (error.name === "AbortError" || error.name === "APIUserAbortError"));

const shellSafeArg = (value: string) =>
  /^[A-Za-z0-9._/@:-]+$/.test(value)
    ? value
    : `'${value.replace(/'/g, "'\\''")}'`;

export const gradUploadCliCommand = ({
  baseModel,
  taskName,
}: {
  baseModel: string;
  taskName: string;
}): string => {
  const base = baseModel.trim() || "<base-model>";
  const name = gradArtifactName(taskName);

  return `grad artifacts upload ./adapter --base ${shellSafeArg(base)} --name ${name}`;
};

export class ArtifactImportError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = "invalid_artifact", status = 422) {
    super(message);
    this.name = "ArtifactImportError";
    this.code = code;
    this.status = status;
  }
}

// The artifact is in grad, but the product API refused to publish it, for
// example 422 base_model_not_servable while no serving pool hosts its base.
export class ArtifactPublishError extends Error {
  readonly code: string | undefined;
  readonly status: number | undefined;
  readonly artifactId: string;

  constructor(artifactId: string, cause: unknown) {
    super(
      `Imported ${artifactId} to grad, but it could not be published as a model version: ${errorMessage(cause, "the request was refused.")}`,
      { cause },
    );
    this.name = "ArtifactPublishError";
    this.code = errorCode(cause);
    this.status = httpStatus(cause);
    this.artifactId = artifactId;
  }
}

export interface GradArtifactImportJob {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  artifactId: string | null;
  error: string | null;
  errorCode: string | null;
}

export interface ArtifactImportRequest {
  source: { kind: "upload"; uploadId: string };
  baseModel: string;
  format: "peft_lora";
  name: string;
}

// An import request whose outcome is unknown (the response was lost). grad
// rejects a reused Idempotency-Key with a different body, so a retry replays
// this exact body, upload ID included, instead of uploading again.
export interface PendingArtifactImport {
  idempotencyKey: string;
  body: ArtifactImportRequest;
}

export interface GradArtifactUploadClient {
  baseURL: string;
  listBaseModels: (options?: {
    signal?: AbortSignal;
  }) => Promise<{ data: readonly Pick<TrainableModel, "id" | "hfRepo">[] }>;
  createUpload: (
    body: {
      purpose: "artifact_import";
      filename: string;
      sizeBytes: number;
      sha256: string;
    },
    options?: { signal?: AbortSignal },
  ) => Promise<{
    uploadId: string;
    method: string;
    url: string;
    headers: Record<string, string>;
  }>;
  createArtifactImport: (
    body: ArtifactImportRequest,
    options?: { idempotencyKey?: string; signal?: AbortSignal },
  ) => Promise<GradArtifactImportJob>;
  getArtifactImport: (
    id: string,
    options?: { signal?: AbortSignal },
  ) => Promise<GradArtifactImportJob>;
}

export interface UploadedModelVersion {
  task: string;
  name: string;
  id?: string;
  artifactId?: string;
  qualification?: PublishedVersion["qualification"];
}

export interface UploadAdapterViaGradInput {
  workspaceId: string;
  taskName: string;
  versionName: string;
  baseModelId: string;
  baseRepository?: string;
  adapterBaseModel?: string;
  config: Blob;
  weights: Blob;
  existingImport?: PendingArtifactImport;
  existingImportJobId?: string;
  existingArtifactId?: string;
  onStage?: (stage: ModelUploadStage) => void;
  onPendingImportChange?: (pending: PendingArtifactImport | null) => void;
  onImportJobChange?: (importJobId: string | null) => void;
  onArtifactImported?: (artifactId: string) => void;
  signal?: AbortSignal;
}

export interface UploadAdapterViaGradDeps {
  client: GradArtifactUploadClient;
  publishVersion: (input: {
    workspaceId: string;
    model: string;
    artifactId: string;
    version: string;
    idempotencyKey: string;
    signal?: AbortSignal;
  }) => Promise<PublishedVersion>;
  fetch?: typeof globalThis.fetch;
  idempotencyKey?: () => string;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  pollBackoffMs?: readonly number[];
  timeoutMs?: number;
  now?: () => number;
}

const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("The upload was aborted.", "AbortError"));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The upload was aborted.", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

const throwIfAborted = (signal?: AbortSignal) => {
  if (signal?.aborted) {
    throw new DOMException("The upload was aborted.", "AbortError");
  }
};

const defaultIdempotencyKey = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

// Packs and uploads the adapter, then returns the import request to send.
const uploadArchive = async (
  input: UploadAdapterViaGradInput,
  client: GradArtifactUploadClient,
  uploadFetch: typeof globalThis.fetch,
  idempotencyKey: () => string,
): Promise<PendingArtifactImport> => {
  const requestOptions = input.signal ? { signal: input.signal } : undefined;

  input.onStage?.("packing");
  const archive = packUstarTar([
    { name: "adapter_config.json", blob: input.config },
    { name: "adapter_model.safetensors", blob: input.weights },
  ]);
  const sha256 = await sha256Hex(archive);
  throwIfAborted(input.signal);

  input.onStage?.("uploading");
  const ticket = await client.createUpload(
    {
      purpose: "artifact_import",
      filename: "adapter.tar",
      sizeBytes: archive.size,
      sha256,
    },
    requestOptions,
  );
  const put = await uploadFetch(uploadTarget(ticket.url, client.baseURL), {
    method: ticket.method,
    headers: uploadHeaders(ticket.headers),
    body: archive,
    credentials: "omit",
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if (!put.ok) {
    throw new Error(
      `File upload failed (HTTP ${put.status}). Please try again.`,
    );
  }
  throwIfAborted(input.signal);

  input.onStage?.("importing");
  let gradBaseModels: readonly Pick<TrainableModel, "id" | "hfRepo">[] = [];
  try {
    gradBaseModels = (await client.listBaseModels(requestOptions)).data;
  } catch (error) {
    if (input.signal?.aborted) throw error;
  }

  return {
    idempotencyKey: idempotencyKey(),
    body: {
      source: { kind: "upload", uploadId: ticket.uploadId },
      baseModel: resolveGradBaseModel(gradBaseModels, [
        input.baseRepository,
        input.adapterBaseModel,
        input.baseModelId,
      ]),
      format: "peft_lora",
      name: gradArtifactName(input.taskName),
    },
  };
};

export const uploadAdapterViaGrad = async (
  input: UploadAdapterViaGradInput,
  deps: UploadAdapterViaGradDeps,
): Promise<UploadedModelVersion> => {
  const {
    client,
    publishVersion,
    fetch: uploadFetch = globalThis.fetch,
    idempotencyKey = defaultIdempotencyKey,
    sleep = defaultSleep,
    pollBackoffMs = POLL_BACKOFF_MS,
    timeoutMs = DEFAULT_POLL_TIMEOUT_MS,
    now = Date.now,
  } = deps;
  const requestOptions = input.signal ? { signal: input.signal } : undefined;

  throwIfAborted(input.signal);

  let artifactId = input.existingArtifactId;

  if (!artifactId) {
    let job: GradArtifactImportJob | undefined;

    if (input.existingImportJobId) {
      input.onStage?.("importing");
      try {
        job = await client.getArtifactImport(
          input.existingImportJobId,
          requestOptions,
        );
      } catch (error) {
        if (httpStatus(error) === 404) {
          input.onImportJobChange?.(null);
        } else {
          throw error;
        }
      }
    }

    if (!job) {
      const pending =
        input.existingImport ??
        (await uploadArchive(input, client, uploadFetch, idempotencyKey));
      if (input.existingImport) input.onStage?.("importing");
      input.onPendingImportChange?.(pending);

      try {
        job = await client.createArtifactImport(pending.body, {
          idempotencyKey: pending.idempotencyKey,
          ...(input.signal ? { signal: input.signal } : {}),
        });
      } catch (error) {
        if (
          isClientError(error) &&
          httpStatus(error) !== 408 &&
          httpStatus(error) !== 429
        ) {
          input.onPendingImportChange?.(null);
        }
        throw error;
      }

      input.onPendingImportChange?.(null);
      if (job.status !== "completed" && job.status !== "failed") {
        input.onImportJobChange?.(job.id);
      }
    }

    const deadline = now() + timeoutMs;
    let attempt = 0;
    while (job.status !== "completed" && job.status !== "failed") {
      if (now() >= deadline) {
        throw new ArtifactImportError(
          "Artifact validation is still running. Try again to keep checking this import.",
          "import_timeout",
          504,
        );
      }
      const delay =
        pollBackoffMs[Math.min(attempt, pollBackoffMs.length - 1)] ?? 1_000;
      attempt += 1;
      await sleep(delay, input.signal);
      job = await client.getArtifactImport(job.id, requestOptions);
    }

    input.onImportJobChange?.(null);

    if (job.status === "failed" || !job.artifactId) {
      throw new ArtifactImportError(
        job.error?.trim() || "The adapter failed artifact validation.",
        job.errorCode ?? "invalid_artifact",
      );
    }

    artifactId = job.artifactId;
    input.onArtifactImported?.(artifactId);
  }

  throwIfAborted(input.signal);
  input.onStage?.("publishing");

  let published: PublishedVersion;
  try {
    published = await publishVersion({
      workspaceId: input.workspaceId,
      model: input.taskName,
      artifactId,
      version: input.versionName,
      idempotencyKey: idempotencyKey(),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "DeployUnavailableError") {
      throw new Error(
        `Artifact ${artifactId} was uploaded to grad, but publishing artifacts as model versions is not available yet.`,
        { cause: error },
      );
    }
    const status = httpStatus(error);
    if (
      isClientError(error) &&
      status !== 401 &&
      status !== 408 &&
      status !== 429
    ) {
      throw new ArtifactPublishError(artifactId, error);
    }
    throw error;
  }

  return {
    task: input.taskName,
    id: published.id,
    name: published.name,
    artifactId,
    qualification: published.qualification,
  };
};

export type ModelUploadOutcome =
  | { outcome: "uploaded"; version: UploadedModelVersion }
  | { outcome: "closed"; command: string; detail: string };

export const executeModelUpload = async ({
  useGrad,
  canFallbackToGrad,
  taskName,
  cliBaseModel,
  runLegacy,
  runGrad,
}: {
  useGrad: boolean;
  canFallbackToGrad: boolean;
  taskName: string;
  cliBaseModel: string;
  runLegacy: () => Promise<UploadedModelVersion>;
  runGrad: () => Promise<UploadedModelVersion>;
}): Promise<ModelUploadOutcome> => {
  if (useGrad) {
    return {
      outcome: "uploaded",
      version: await runGrad(),
    };
  }

  try {
    return { outcome: "uploaded", version: await runLegacy() };
  } catch (error) {
    if (!isModelUploadsClosedError(error)) throw error;

    if (canFallbackToGrad) {
      return {
        outcome: "uploaded",
        version: await runGrad(),
      };
    }

    return {
      outcome: "closed",
      command: gradUploadCliCommand({ baseModel: cliBaseModel, taskName }),
      detail: errorMessage(error, "Model uploads moved to grad artifacts."),
    };
  }
};

export interface UploadSuccessNotice {
  kind: "success" | "warning";
  title: string;
  description: string;
}

export const uploadSuccessNotice = (
  version: UploadedModelVersion,
  fullModelName: string,
): UploadSuccessNotice => {
  if (!version.artifactId) {
    return {
      kind: "success",
      title: "Model version uploaded",
      description: `Adapter compatibility checks passed. Model name: ${fullModelName}`,
    };
  }

  if (version.qualification?.outcome === "passed") {
    return {
      kind: "success",
      title: "Model version uploaded",
      description: `Adapter loaded on serving capacity and is ready to promote. Model name: ${fullModelName}`,
    };
  }

  if (version.qualification?.outcome === "rejected") {
    return {
      kind: "warning",
      title: "Model version uploaded",
      description: `Published ${fullModelName}, but serving refused it${version.qualification.detail ? `: ${version.qualification.detail}` : "."}`,
    };
  }

  return {
    kind: "success",
    title: "Model version uploaded",
    description: `Artifact validated and published as ${fullModelName}. Promote it to test and serve traffic.`,
  };
};
