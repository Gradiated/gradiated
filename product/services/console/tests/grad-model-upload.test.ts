import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, api } from "@/api/client";
import {
  DeployUnavailableError,
  createGradSession,
  publishArtifactVersion,
} from "@/api/grad";
import { ModelUploadsClosedNotice } from "@/components/fine-tuning/model-uploads-closed-notice";
import {
  ArtifactImportError,
  ArtifactPublishError,
  executeModelUpload,
  gradArtifactName,
  gradUploadCliCommand,
  isAbortError,
  isModelUploadsClosedError,
  packUstarTar,
  resolveGradBaseModel,
  uploadAdapterViaGrad,
  uploadSuccessNotice,
  type GradArtifactImportJob,
  type ArtifactImportRequest,
  type GradArtifactUploadClient,
  type ModelUploadStage,
  type PendingArtifactImport,
} from "@/lib/grad/model-upload";
import { sha256Hex } from "@/lib/grad/upload";

const TAR_BLOCK = 512;
const textDecoder = new TextDecoder();

const parseTarEntries = (bytes: Uint8Array) => {
  const entries: { name: string; content: Uint8Array; magic: string }[] = [];
  let offset = 0;

  while (offset + TAR_BLOCK <= bytes.length) {
    const header = bytes.subarray(offset, offset + TAR_BLOCK);
    if (header.every((byte) => byte === 0)) break;

    const storedChecksum = Number.parseInt(
      textDecoder.decode(header.subarray(148, 156)).replace(/\0.*$/, "").trim(),
      8,
    );
    let computedChecksum = 0;
    for (let index = 0; index < TAR_BLOCK; index += 1) {
      computedChecksum += index >= 148 && index < 156 ? 32 : header[index]!;
    }
    expect(computedChecksum).toBe(storedChecksum);

    const name = textDecoder
      .decode(header.subarray(0, 100))
      .replace(/\0.*$/, "");
    const size = Number.parseInt(
      textDecoder.decode(header.subarray(124, 136)).replace(/\0.*$/, "").trim(),
      8,
    );
    const magic = textDecoder.decode(header.subarray(257, 263));
    const dataStart = offset + TAR_BLOCK;
    entries.push({
      name,
      content: bytes.subarray(dataStart, dataStart + size),
      magic,
    });
    offset = dataStart + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }

  return { entries, trailingZeroBytes: bytes.length - offset };
};

const sampleConfig = () =>
  new Blob(
    [
      JSON.stringify({
        peft_type: "LORA",
        r: 16,
        base_model_name_or_path: "Qwen/Qwen3-8B",
      }),
    ],
    { type: "application/json" },
  );

const sampleWeights = () =>
  new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])]);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("packUstarTar", () => {
  it("packs sorted POSIX ustar entries with valid checksums and EOF blocks", async () => {
    const config = sampleConfig();
    const weights = sampleWeights();
    const archive = packUstarTar([
      { name: "adapter_model.safetensors", blob: weights },
      { name: "adapter_config.json", blob: config },
    ]);

    expect(archive.type).toBe("application/x-tar");
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const { entries, trailingZeroBytes } = parseTarEntries(bytes);

    expect(entries.map((entry) => entry.name)).toEqual([
      "adapter_config.json",
      "adapter_model.safetensors",
    ]);
    expect(entries.every((entry) => entry.magic === "ustar\0")).toBe(true);
    expect(textDecoder.decode(entries[0]!.content)).toBe(await config.text());
    expect(Array.from(entries[1]!.content)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(trailingZeroBytes).toBe(TAR_BLOCK * 2);

    const expectedSha = createHash("sha256").update(bytes).digest("hex");
    await expect(sha256Hex(archive)).resolves.toBe(expectedSha);
  });

  it("rejects an empty file list", () => {
    expect(() => packUstarTar([])).toThrow(/At least one file/);
  });
});

describe("grad model upload helpers", () => {
  it("normalizes task names into valid grad artifact names", () => {
    expect(gradArtifactName("support-triage")).toBe("support-triage");
    expect(gradArtifactName("  Support Triage!! ")).toBe("support-triage");
    expect(gradArtifactName("___My_Model.v1")).toBe("my_model.v1");
    expect(gradArtifactName("!!!")).toBe("adapter");
    expect(gradArtifactName("a".repeat(80))).toHaveLength(64);
    expect(gradArtifactName("a".repeat(80))).toMatch(
      /^[a-z0-9][a-z0-9._-]{0,63}$/,
    );
  });

  it("resolves grad base model IDs from hfRepo or catalog ID", () => {
    const catalog = [
      { id: "qwen/qwen3-8b", hfRepo: "Qwen/Qwen3-8B" },
      { id: "qwen3-1.7b", hfRepo: "Qwen/Qwen3-1.7B" },
    ];

    expect(resolveGradBaseModel(catalog, ["Qwen/Qwen3-8B"])).toBe(
      "qwen/qwen3-8b",
    );
    expect(resolveGradBaseModel(catalog, ["qwen3-1.7b"])).toBe("qwen3-1.7b");
    expect(resolveGradBaseModel(catalog, ["qwen/qwen3-1.7b"])).toBe(
      "qwen3-1.7b",
    );
    expect(
      resolveGradBaseModel(catalog, [
        "zai-org/GLM-5.3-Flash-BF16",
        "z-ai/glm-5.3-flash",
      ]),
    ).toBe("zai-org/GLM-5.3-Flash-BF16");
  });

  it("detects 410 MODEL_UPLOADS_CLOSED responses accurately", () => {
    expect(
      isModelUploadsClosedError(
        new ApiError(410, {
          code: "use_grad_artifacts_upload",
          detail: "Model uploads moved to grad.",
        }),
      ),
    ).toBe(true);
    expect(
      isModelUploadsClosedError({ code: "use_grad_artifacts_upload" }),
    ).toBe(true);
    expect(isModelUploadsClosedError({ status: 410 })).toBe(true);
    expect(
      isModelUploadsClosedError(new ApiError(409, { code: "conflict" })),
    ).toBe(false);
    expect(isModelUploadsClosedError(new Error("network"))).toBe(false);
  });

  it("recognizes browser AbortError and grad APIUserAbortError", () => {
    const sdkAbort = new Error("POST /v1/uploads was aborted.");
    sdkAbort.name = "APIUserAbortError";

    expect(isAbortError(new DOMException("aborted", "AbortError"))).toBe(true);
    expect(isAbortError(sdkAbort)).toBe(true);
    expect(isAbortError(new Error("network"))).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });

  it("builds copyable CLI guidance commands", () => {
    expect(
      gradUploadCliCommand({
        baseModel: "Qwen/Qwen3-8B",
        taskName: "Support Triage",
      }),
    ).toBe(
      "grad artifacts upload ./adapter --base Qwen/Qwen3-8B --name support-triage",
    );
  });

  it("formats upload success notices for legacy and grad qualification states", () => {
    expect(
      uploadSuccessNotice({ task: "support", name: "v1" }, "acme/support:v1"),
    ).toMatchObject({
      kind: "success",
      description: expect.stringContaining("compatibility checks passed"),
    });
    expect(
      uploadSuccessNotice(
        {
          task: "support",
          name: "v1",
          artifactId: "support@2026-11-30-1",
          qualification: { outcome: "passed" },
        },
        "acme/support:v1",
      ),
    ).toMatchObject({
      kind: "success",
      description: expect.stringContaining("ready to promote"),
    });
    expect(
      uploadSuccessNotice(
        {
          task: "support",
          name: "v1",
          artifactId: "support@2026-11-30-1",
          qualification: { outcome: "pending" },
        },
        "acme/support:v1",
      ),
    ).toMatchObject({
      kind: "success",
      description: expect.stringContaining("Promote it to test"),
    });
    expect(
      uploadSuccessNotice(
        {
          task: "support",
          name: "v1",
          artifactId: "support@2026-11-30-1",
          qualification: {
            outcome: "rejected",
            detail: "unsupported target module",
          },
        },
        "acme/support:v1",
      ),
    ).toMatchObject({
      kind: "warning",
      description: expect.stringContaining("unsupported target module"),
    });
  });
});

describe("uploadAdapterViaGrad", () => {
  const makeClient = (
    overrides: Partial<GradArtifactUploadClient> = {},
  ): GradArtifactUploadClient => ({
    baseURL: "https://grad.gradiated.test",
    listBaseModels: vi.fn(async () => ({
      data: [{ id: "qwen/qwen3-8b", hfRepo: "Qwen/Qwen3-8B" }],
    })),
    createUpload: vi.fn(async () => ({
      uploadId: "upl_123",
      method: "PUT",
      url: "https://bucket.s3.amazonaws.com/uploads/ws/abc?X-Amz-Signature=sig",
      headers: {
        "Content-Length": "9999",
        Host: "bucket.s3.amazonaws.com",
        "x-amz-checksum-sha256": "checksum",
      },
    })),
    createArtifactImport: vi.fn(async () => ({
      id: "imp_1",
      status: "queued" as const,
      artifactId: null,
      error: null,
      errorCode: null,
    })),
    getArtifactImport: vi.fn(async () => ({
      id: "imp_1",
      status: "completed" as const,
      artifactId: "support-triage@2026-11-30-1",
      error: null,
      errorCode: null,
    })),
    ...overrides,
  });

  it("uploads a tar via /v1/uploads, polls artifact import, and publishes the version", async () => {
    const stages: ModelUploadStage[] = [];
    const importedIds: string[] = [];
    const pollStates: GradArtifactImportJob[] = [
      {
        id: "imp_1",
        status: "running",
        artifactId: null,
        error: null,
        errorCode: null,
      },
      {
        id: "imp_1",
        status: "completed",
        artifactId: "support-triage@2026-11-30-1",
        error: null,
        errorCode: null,
      },
    ];
    let pollIndex = 0;

    const client = makeClient({
      getArtifactImport: vi.fn(async () => pollStates[pollIndex++]!),
    });
    const uploadFetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 200 }),
    );
    const publishVersion = vi.fn(async () => ({
      id: "ver_1",
      name: "v1",
      qualification: { outcome: "passed" as const },
    }));
    const sleep = vi.fn(async () => undefined);
    let keySeq = 0;

    const result = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        baseRepository: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
        onStage: (stage) => stages.push(stage),
        onArtifactImported: (id) => importedIds.push(id),
      },
      {
        client,
        publishVersion,
        fetch: uploadFetch,
        sleep,
        idempotencyKey: () => `idem-${++keySeq}`,
      },
    );

    expect(stages).toEqual(["packing", "uploading", "importing", "publishing"]);
    expect(importedIds).toEqual(["support-triage@2026-11-30-1"]);
    expect(result).toEqual({
      task: "support-triage",
      id: "ver_1",
      name: "v1",
      artifactId: "support-triage@2026-11-30-1",
      qualification: { outcome: "passed" },
    });

    expect(client.createUpload).toHaveBeenCalledWith(
      expect.objectContaining({
        purpose: "artifact_import",
        filename: "adapter.tar",
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
      undefined,
    );

    const [putUrl, putInit] = uploadFetch.mock.calls[0] ?? [];
    expect(putUrl).toBe(
      "https://bucket.s3.amazonaws.com/uploads/ws/abc?X-Amz-Signature=sig",
    );
    expect(putInit?.method).toBe("PUT");
    expect(putInit?.credentials).toBe("omit");
    expect(putInit?.headers).toEqual({ "x-amz-checksum-sha256": "checksum" });

    expect(client.createArtifactImport).toHaveBeenCalledWith(
      {
        source: { kind: "upload", uploadId: "upl_123" },
        baseModel: "qwen/qwen3-8b",
        format: "peft_lora",
        name: "support-triage",
      },
      { idempotencyKey: "idem-1" },
    );
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(publishVersion).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      model: "support-triage",
      artifactId: "support-triage@2026-11-30-1",
      version: "v1",
      idempotencyKey: "idem-2",
    });
  });

  it("skips upload and import when retrying publish with an existing artifact ID", async () => {
    const stages: ModelUploadStage[] = [];
    const client = makeClient();
    const publishVersion = vi.fn(async () => ({
      id: "ver_2",
      name: "v2",
      qualification: { outcome: "pending" as const },
    }));

    const result = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v2",
        baseModelId: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
        existingArtifactId: "support-triage@2026-11-30-1",
        onStage: (stage) => stages.push(stage),
      },
      { client, publishVersion, idempotencyKey: () => "idem-retry" },
    );

    expect(stages).toEqual(["publishing"]);
    expect(client.createUpload).not.toHaveBeenCalled();
    expect(client.createArtifactImport).not.toHaveBeenCalled();
    expect(publishVersion).toHaveBeenCalledWith({
      workspaceId: "ws_1",
      model: "support-triage",
      artifactId: "support-triage@2026-11-30-1",
      version: "v2",
      idempotencyKey: "idem-retry",
    });
    expect(result.name).toBe("v2");
  });

  it("surfaces storage PUT errors clearly", async () => {
    const client = makeClient();
    const uploadFetch = vi.fn(async () => new Response(null, { status: 500 }));

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
        },
        {
          client,
          publishVersion: vi.fn(),
          fetch: uploadFetch,
        },
      ),
    ).rejects.toThrow("File upload failed (HTTP 500). Please try again.");
    expect(client.createArtifactImport).not.toHaveBeenCalled();
  });

  it("surfaces grad artifact validation failures with their detail and code", async () => {
    const client = makeClient({
      getArtifactImport: vi.fn(async () => ({
        id: "imp_1",
        status: "failed" as const,
        artifactId: null,
        error: "adapter_model.safetensors: tensor rank does not match config",
        errorCode: "invalid_artifact",
      })),
    });
    const publishVersion = vi.fn();

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
        },
        {
          client,
          publishVersion,
          fetch: vi.fn(async () => new Response(null, { status: 200 })),
          sleep: vi.fn(async () => undefined),
        },
      ),
    ).rejects.toMatchObject({
      name: "ArtifactImportError",
      code: "invalid_artifact",
      message: "adapter_model.safetensors: tensor rank does not match config",
    });
    expect(publishVersion).not.toHaveBeenCalled();
  });

  it("persists the import job ID on timeout and resumes polling on retry without re-uploading", async () => {
    let clock = 0;
    let persistedJobId: string | null = null;
    let pollCount = 0;
    const client = makeClient({
      getArtifactImport: vi.fn(async (id: string) => {
        pollCount += 1;
        if (pollCount <= 3) {
          return {
            id,
            status: "running" as const,
            artifactId: null,
            error: null,
            errorCode: null,
          };
        }
        return {
          id,
          status: "completed" as const,
          artifactId: "support-triage@2026-11-30-1",
          error: null,
          errorCode: null,
        };
      }),
    });
    const uploadFetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 200 }),
    );
    const publishVersion = vi.fn(async () => ({
      id: "ver_1",
      name: "v1",
      qualification: { outcome: "passed" as const },
    }));

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
          onImportJobChange: (jobId) => {
            persistedJobId = jobId;
          },
        },
        {
          client,
          publishVersion,
          fetch: uploadFetch,
          sleep: vi.fn(async (ms: number) => {
            clock += ms;
          }),
          now: () => clock,
          timeoutMs: 1_500,
        },
      ),
    ).rejects.toMatchObject({
      name: "ArtifactImportError",
      code: "import_timeout",
      status: 504,
    });
    expect(persistedJobId).toBe("imp_1");
    expect(publishVersion).not.toHaveBeenCalled();

    const retryStages: ModelUploadStage[] = [];
    const resumed = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
        ...(persistedJobId ? { existingImportJobId: persistedJobId } : {}),
        onStage: (stage) => retryStages.push(stage),
        onImportJobChange: (jobId) => {
          persistedJobId = jobId;
        },
      },
      {
        client,
        publishVersion,
        fetch: uploadFetch,
        sleep: vi.fn(async (ms: number) => {
          clock += ms;
        }),
        now: () => clock,
        timeoutMs: 5_000,
      },
    );

    expect(retryStages).toEqual(["importing", "publishing"]);
    expect(client.createUpload).toHaveBeenCalledTimes(1);
    expect(uploadFetch).toHaveBeenCalledTimes(1);
    expect(client.createArtifactImport).toHaveBeenCalledTimes(1);
    expect(persistedJobId).toBeNull();
    expect(resumed).toMatchObject({
      id: "ver_1",
      name: "v1",
      artifactId: "support-triage@2026-11-30-1",
    });
  });

  it("clears the persisted import job ID on terminal failure or 404 fallback", async () => {
    const jobChanges: (string | null)[] = [];
    const failingClient = makeClient({
      getArtifactImport: vi.fn(async (id: string) => ({
        id,
        status: "failed" as const,
        artifactId: null,
        error: "adapter_config.json: unsupported rank",
        errorCode: "invalid_artifact",
      })),
    });

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
          existingImportJobId: "imp_stale",
          onImportJobChange: (jobId) => jobChanges.push(jobId),
        },
        {
          client: failingClient,
          publishVersion: vi.fn(),
        },
      ),
    ).rejects.toMatchObject({
      name: "ArtifactImportError",
      code: "invalid_artifact",
    });
    expect(jobChanges).toEqual([null]);
    expect(failingClient.createUpload).not.toHaveBeenCalled();

    const fallbackChanges: (string | null)[] = [];
    let getCalls = 0;
    const missingClient = makeClient({
      getArtifactImport: vi.fn(async (id: string) => {
        getCalls += 1;
        if (getCalls === 1) {
          throw new ApiError(404, {
            code: "not_found",
            detail: "Import job not found.",
          });
        }
        return {
          id,
          status: "completed" as const,
          artifactId: "support-triage@2026-11-30-2",
          error: null,
          errorCode: null,
        };
      }),
    });
    const publishVersion = vi.fn(async () => ({
      id: "ver_2",
      name: "v1",
      qualification: { outcome: "passed" as const },
    }));

    const result = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
        existingImportJobId: "imp_gone",
        onImportJobChange: (jobId) => fallbackChanges.push(jobId),
      },
      {
        client: missingClient,
        publishVersion,
        fetch: vi.fn(async () => new Response(null, { status: 200 })),
        sleep: vi.fn(async () => undefined),
      },
    );

    expect(fallbackChanges).toEqual([null, "imp_1", null]);
    expect(missingClient.createUpload).toHaveBeenCalledTimes(1);
    expect(missingClient.createArtifactImport).toHaveBeenCalledTimes(1);
    expect(result.artifactId).toBe("support-triage@2026-11-30-2");
  });

  it("replays the original import request after an ambiguous createArtifactImport failure and clears it on success or definitive 4xx", async () => {
    let persisted: PendingArtifactImport | null = null;
    let uploadSeq = 0;
    let keySeq = 0;
    const seenRequests: {
      body: ArtifactImportRequest;
      key: string | undefined;
    }[] = [];
    // grad stores the first body under each key and rejects a reuse with a
    // different body, so a retry only recovers if it sends the same request.
    const committed = new Map<string, string>();
    const client = makeClient({
      createUpload: vi.fn(async () => ({
        uploadId: `upl_${++uploadSeq}`,
        method: "PUT",
        url: "https://bucket.s3.amazonaws.com/uploads/ws/abc?X-Amz-Signature=sig",
        headers: {},
      })),
      createArtifactImport: vi.fn(async (body, options) => {
        const key = options?.idempotencyKey ?? "";
        seenRequests.push({ body, key: options?.idempotencyKey });
        const stored = committed.get(key);
        if (stored !== undefined && stored !== JSON.stringify(body)) {
          throw new ApiError(422, {
            code: "idempotency_key_reused",
            detail: "Idempotency-Key was reused with a different request.",
          });
        }
        committed.set(key, JSON.stringify(body));
        if (seenRequests.length === 1) {
          throw new Error("Connection reset before response");
        }
        return {
          id: "imp_replayed",
          status: "completed" as const,
          artifactId: "support-triage@2026-11-30-1",
          error: null,
          errorCode: null,
        };
      }),
    });
    const publishVersion = vi.fn(async () => ({
      id: "ver_1",
      name: "v1",
      qualification: { outcome: "passed" as const },
    }));
    const uploadFetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response(null, { status: 200 }),
    );
    const baseInput = {
      workspaceId: "ws_1",
      taskName: "support-triage",
      versionName: "v1",
      baseModelId: "Qwen/Qwen3-8B",
      config: sampleConfig(),
      weights: sampleWeights(),
      onPendingImportChange: (pending: PendingArtifactImport | null) => {
        persisted = pending;
      },
    };
    const deps = {
      client,
      publishVersion,
      fetch: uploadFetch,
      idempotencyKey: () => `idem-${++keySeq}`,
    };

    await expect(uploadAdapterViaGrad(baseInput, deps)).rejects.toThrow(
      "Connection reset before response",
    );

    const firstRequest = {
      source: { kind: "upload", uploadId: "upl_1" },
      baseModel: "qwen/qwen3-8b",
      format: "peft_lora",
      name: "support-triage",
    };
    expect(persisted).toEqual({ idempotencyKey: "idem-1", body: firstRequest });

    const stages: ModelUploadStage[] = [];
    const retried = await uploadAdapterViaGrad(
      {
        ...baseInput,
        ...(persisted ? { existingImport: persisted } : {}),
        onStage: (stage) => stages.push(stage),
      },
      deps,
    );

    expect(seenRequests).toEqual([
      { body: firstRequest, key: "idem-1" },
      { body: firstRequest, key: "idem-1" },
    ]);
    expect(client.createUpload).toHaveBeenCalledTimes(1);
    expect(uploadFetch).toHaveBeenCalledTimes(1);
    expect(stages).toEqual(["importing", "publishing"]);
    expect(persisted).toBeNull();
    expect(retried.artifactId).toBe("support-triage@2026-11-30-1");

    const clientErrorChanges: (PendingArtifactImport | null)[] = [];
    const rejectingClient = makeClient({
      createArtifactImport: vi.fn(async () => {
        throw new ApiError(422, {
          code: "unsupported_base_model",
          detail: "Base model is not supported.",
        });
      }),
    });

    await expect(
      uploadAdapterViaGrad(
        {
          ...baseInput,
          onPendingImportChange: (pending) => clientErrorChanges.push(pending),
        },
        { ...deps, client: rejectingClient },
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(clientErrorChanges).toEqual([
      expect.objectContaining({ idempotencyKey: "idem-3" }),
      null,
    ]);
  });

  it("stops polling immediately when aborted via AbortSignal", async () => {
    const controller = new AbortController();
    const client = makeClient({
      getArtifactImport: vi.fn(async () => ({
        id: "imp_1",
        status: "running" as const,
        artifactId: null,
        error: null,
        errorCode: null,
      })),
    });

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
          signal: controller.signal,
        },
        {
          client,
          publishVersion: vi.fn(),
          fetch: vi.fn(async () => new Response(null, { status: 200 })),
          sleep: async (_ms, signal) => {
            controller.abort();
            if (signal?.aborted) {
              throw new DOMException("The upload was aborted.", "AbortError");
            }
          },
        },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(client.getArtifactImport).not.toHaveBeenCalled();
  });

  it("falls back to candidate base model when listBaseModels fails", async () => {
    const client = makeClient({
      listBaseModels: vi.fn(async () => {
        throw new Error("temporary 503");
      }),
    });
    const publishVersion = vi.fn(async () => ({
      id: "ver_1",
      name: "v1",
      qualification: { outcome: "pending" as const },
    }));

    await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        baseRepository: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
      },
      {
        client,
        publishVersion,
        fetch: vi.fn(async () => new Response(null, { status: 200 })),
        sleep: vi.fn(async () => undefined),
      },
    );

    expect(client.createArtifactImport).toHaveBeenCalledWith(
      expect.objectContaining({ baseModel: "Qwen/Qwen3-8B" }),
      expect.any(Object),
    );
  });

  it("annotates DeployUnavailableError with the uploaded artifact ID", async () => {
    const client = makeClient();
    const importedIds: string[] = [];

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
          onArtifactImported: (id) => importedIds.push(id),
        },
        {
          client,
          publishVersion: vi.fn(async () => {
            throw new DeployUnavailableError();
          }),
          fetch: vi.fn(async () => new Response(null, { status: 200 })),
          sleep: vi.fn(async () => undefined),
        },
      ),
    ).rejects.toThrow(
      "Artifact support-triage@2026-11-30-1 was uploaded to grad, but publishing artifacts as model versions is not available yet.",
    );
    expect(importedIds).toEqual(["support-triage@2026-11-30-1"]);
  });

  it("names the imported artifact and the publish refusal when no serving pool hosts the base", async () => {
    const publishVersion = vi.fn(async () => {
      throw new ApiError(422, {
        code: "base_model_not_servable",
        detail: "No Gradiated serving pool hosts adapters for Qwen/Qwen3-8B.",
      });
    });

    const error: unknown = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
      },
      {
        client: makeClient(),
        publishVersion,
        fetch: vi.fn(async () => new Response(null, { status: 200 })),
        sleep: vi.fn(async () => undefined),
      },
    ).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ArtifactPublishError);
    expect(error).toMatchObject({
      message:
        "Imported support-triage@2026-11-30-1 to grad, but it could not be published as a model version: No Gradiated serving pool hosts adapters for Qwen/Qwen3-8B.",
      code: "base_model_not_servable",
      status: 422,
      artifactId: "support-triage@2026-11-30-1",
    });
  });

  it("leaves a product API 401 from publishing unwrapped for session recovery", async () => {
    const expired = new ApiError(401, { detail: "Session expired." });

    await expect(
      uploadAdapterViaGrad(
        {
          workspaceId: "ws_1",
          taskName: "support-triage",
          versionName: "v1",
          baseModelId: "Qwen/Qwen3-8B",
          config: sampleConfig(),
          weights: sampleWeights(),
          existingArtifactId: "support-triage@2026-11-30-1",
        },
        {
          client: makeClient(),
          publishVersion: vi.fn(async () => {
            throw expired;
          }),
        },
      ),
    ).rejects.toBe(expired);
  });

  it("wires the real @gradiated/grad SDK endpoints without sending JWTs to S3", async () => {
    const GRAD_API = "https://grad.gradiated.test";
    const STORAGE_URL =
      "https://bucket.s3.amazonaws.com/uploads/ws_1/obj?X-Amz-Signature=sig";
    const calls: {
      method: string;
      url: string;
      auth: string | null;
      body?: unknown;
    }[] = [];

    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";
      const headers = new Headers(init?.headers);
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({
        method,
        url,
        auth: headers.get("Authorization"),
        ...(body !== undefined ? { body } : {}),
      });

      if (url === `${GRAD_API}/v1/uploads` && method === "POST") {
        return Response.json(
          {
            upload_id: "upl_wire",
            method: "PUT",
            url: STORAGE_URL,
            headers: {
              "Content-Length": "123",
              "x-amz-checksum-sha256": "abc",
            },
            expires_at: "2026-11-30T15:00:00Z",
          },
          { status: 201 },
        );
      }
      if (url === STORAGE_URL && method === "PUT") {
        return new Response(null, { status: 200 });
      }
      if (url === `${GRAD_API}/v1/base-models` && method === "GET") {
        return Response.json({
          data: [
            {
              id: "qwen/qwen3-8b",
              hf_repo: "Qwen/Qwen3-8B",
              family: "llm",
              modalities: ["text"],
              adapters: ["lora"],
              recipes: ["sft"],
              default_for: ["sft"],
              price_per_million_tokens_usd: 2,
              max_context_tokens: 32768,
              template_revision: "qwen3-2026-10",
              calibrated_lrs: {},
              min_gpu_memory_gb: 38,
            },
          ],
        });
      }
      if (url === `${GRAD_API}/v1/artifact-imports` && method === "POST") {
        return Response.json(
          {
            id: "imp_wire",
            workspace_id: "ws_1",
            status: "completed",
            name: "support-triage",
            base_model: "qwen/qwen3-8b",
            format: "peft_lora",
            source: {
              kind: "upload",
              upload_id: "upl_wire",
              repo: null,
              revision: null,
            },
            artifact_id: "support-triage@2026-11-30-1",
            error: null,
            error_code: null,
            attempt: 1,
            created_at: "2026-11-30T14:00:00Z",
            updated_at: "2026-11-30T14:00:05Z",
          },
          { status: 202 },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    };

    const postPublish = vi.spyOn(api, "POST").mockImplementation(async () => {
      const published = {
        id: "ver_wire",
        name: "v1",
        qualification: { outcome: "passed" as const },
      };

      return {
        data: published,
        error: undefined,
        response: Response.json(published, { status: 201 }),
      } as Awaited<ReturnType<typeof api.POST>>;
    });

    vi.stubGlobal("fetch", mockFetch);
    const session = createGradSession({
      baseURL: GRAD_API,
      token: async () => "jwt-token",
      fetch: mockFetch,
    });

    const result = await uploadAdapterViaGrad(
      {
        workspaceId: "ws_1",
        taskName: "support-triage",
        versionName: "v1",
        baseModelId: "Qwen/Qwen3-8B",
        baseRepository: "Qwen/Qwen3-8B",
        config: sampleConfig(),
        weights: sampleWeights(),
      },
      {
        client: {
          baseURL: session.baseURL,
          listBaseModels: (options) => session.grad.api.listBaseModels(options),
          createUpload: (body, options) =>
            session.grad.api.createUpload(body, options),
          createArtifactImport: (body, options) =>
            session.grad.api.createArtifactImport(body, options),
          getArtifactImport: (id, options) =>
            session.grad.api.getArtifactImport(id, options),
        },
        publishVersion: publishArtifactVersion,
        fetch: mockFetch,
        idempotencyKey: () => "idem-wire",
      },
    );

    expect(result).toEqual({
      task: "support-triage",
      id: "ver_wire",
      name: "v1",
      artifactId: "support-triage@2026-11-30-1",
      qualification: { outcome: "passed" },
    });

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${GRAD_API}/v1/uploads`,
      `PUT ${STORAGE_URL}`,
      `GET ${GRAD_API}/v1/base-models`,
      `POST ${GRAD_API}/v1/artifact-imports`,
    ]);
    expect(calls[0]?.auth).toBe("Bearer jwt-token");
    expect(calls[0]?.body).toMatchObject({
      purpose: "artifact_import",
      filename: "adapter.tar",
    });
    expect(calls[1]?.auth).toBeNull();
    expect(calls[3]?.body).toEqual({
      source: { kind: "upload", upload_id: "upl_wire" },
      base_model: "qwen/qwen3-8b",
      format: "peft_lora",
      name: "support-triage",
    });
    expect(postPublish).toHaveBeenCalledWith(
      "/api/v1/workspaces/{workspace_id}/tasks/{task}/versions",
      {
        params: {
          path: { workspace_id: "ws_1", task: "support-triage" },
        },
        body: {
          artifact: "support-triage@2026-11-30-1",
          name: "v1",
        },
        headers: { "Idempotency-Key": "idem-wire" },
        signal: null,
      },
    );
  });
});

describe("executeModelUpload", () => {
  it("uses grad directly when grad training is enabled", async () => {
    const runLegacy = vi.fn();
    const runGrad = vi.fn(async () => ({
      task: "support",
      name: "v1",
      artifactId: "support@2026-11-30-1",
    }));

    const outcome = await executeModelUpload({
      useGrad: true,
      canFallbackToGrad: true,
      taskName: "support",
      cliBaseModel: "Qwen/Qwen3-8B",
      runLegacy,
      runGrad,
    });

    expect(runLegacy).not.toHaveBeenCalled();
    expect(runGrad).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      outcome: "uploaded",
      version: {
        task: "support",
        name: "v1",
        artifactId: "support@2026-11-30-1",
      },
    });
  });

  it("uses legacy upload when grad training is off and legacy is open", async () => {
    const runLegacy = vi.fn(async () => ({ task: "support", name: "v1" }));
    const runGrad = vi.fn();

    const outcome = await executeModelUpload({
      useGrad: false,
      canFallbackToGrad: false,
      taskName: "support",
      cliBaseModel: "Qwen/Qwen3-8B",
      runLegacy,
      runGrad,
    });

    expect(runLegacy).toHaveBeenCalledOnce();
    expect(runGrad).not.toHaveBeenCalled();
    expect(outcome).toEqual({
      outcome: "uploaded",
      version: { task: "support", name: "v1" },
    });
  });

  it("falls back to grad when legacy returns 410 and GRAD_API_URL is configured", async () => {
    const runLegacy = vi.fn(async () => {
      throw new ApiError(410, {
        code: "use_grad_artifacts_upload",
        detail: "Model uploads moved to grad.",
      });
    });
    const runGrad = vi.fn(async () => ({
      task: "support",
      name: "v1",
      artifactId: "support@2026-11-30-1",
    }));

    const outcome = await executeModelUpload({
      useGrad: false,
      canFallbackToGrad: true,
      taskName: "support",
      cliBaseModel: "Qwen/Qwen3-8B",
      runLegacy,
      runGrad,
    });

    expect(runGrad).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({
      outcome: "uploaded",
      version: {
        task: "support",
        name: "v1",
        artifactId: "support@2026-11-30-1",
      },
    });
  });

  it("returns CLI guidance when legacy returns 410 and grad is not configured", async () => {
    const runLegacy = vi.fn(async () => {
      throw new ApiError(410, {
        code: "use_grad_artifacts_upload",
        detail:
          "Model uploads moved to grad: run `grad artifacts upload <dir> --base <model> --name <name>`, then publish the artifact as a version.",
      });
    });
    const runGrad = vi.fn();

    const outcome = await executeModelUpload({
      useGrad: false,
      canFallbackToGrad: false,
      taskName: "support-triage",
      cliBaseModel: "Qwen/Qwen3-8B",
      runLegacy,
      runGrad,
    });

    expect(runGrad).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      outcome: "closed",
      command:
        "grad artifacts upload ./adapter --base Qwen/Qwen3-8B --name support-triage",
    });
  });

  it("rethrows non-410 legacy errors without falling back to grad", async () => {
    const runLegacy = vi.fn(async () => {
      throw new ApiError(409, {
        code: "version_name_taken",
        detail: "Version already exists.",
      });
    });
    const runGrad = vi.fn();

    await expect(
      executeModelUpload({
        useGrad: false,
        canFallbackToGrad: true,
        taskName: "support",
        cliBaseModel: "Qwen/Qwen3-8B",
        runLegacy,
        runGrad,
      }),
    ).rejects.toMatchObject({ status: 409, code: "version_name_taken" });
    expect(runGrad).not.toHaveBeenCalled();
  });
});

describe("ModelUploadsClosedNotice", () => {
  it("renders accessible 410 CLI migration guidance with copy action", () => {
    const command =
      "grad artifacts upload ./adapter --base Qwen/Qwen3-8B --name support-triage";
    const html = renderToStaticMarkup(
      createElement(ModelUploadsClosedNotice, { command }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("Model uploads have moved to grad artifacts.");
    expect(html).toContain(command);
    expect(html).toContain("Copy");
  });
});
