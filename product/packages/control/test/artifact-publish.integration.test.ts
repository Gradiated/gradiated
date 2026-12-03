import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { tasks, taskVersions } from "../src/db/schema/index.js";
import {
  createArtifactPublisher,
  servingBase,
  type RouterBackbones,
  type ServingBases,
} from "../src/training/publish.js";
import { createTrainingStore } from "../src/training/store.js";
import { createCatalogService } from "../src/catalog/service.js";
import { modelInput } from "./support/fixtures.js";
import type { GradArtifact, GradArtifacts } from "../src/training/grad.js";
import type { AdapterQualifier } from "../src/training/qualification.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask } from "./support/training.js";

const QWEN_REPO = "Qwen/Qwen3-0.6B";
const QWEN_REVISION = "c1899de289a04d12100db370d81485cdf75e47ca";

const loraManifest = (
  rank = 2,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schema: "grad.artifact/1",
  kind: "final",
  format: "peft_lora",
  format_version: 2,
  recipe_kind: "sft",
  base_model: "qwen/qwen3-0.6b",
  base_model_repo: QWEN_REPO,
  base_model_revision: QWEN_REVISION,
  deployable: true,
  adapter: { kind: "lora", rank, alpha: rank, target_modules: ["q_proj"] },
  ...overrides,
});

const cartridgeManifest = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schema: "grad.artifact/1",
  kind: "final",
  format: "cartridge",
  format_version: 2,
  recipe_kind: "cartridge",
  base_model: "qwen/qwen3-0.6b",
  base_model_repo: QWEN_REPO,
  base_model_revision: QWEN_REVISION,
  deployable: true,
  num_tokens: 4,
  hidden_size: 8,
  placement: "system_prompt_start",
  separator: "\n\n",
  slot_token_id: 100,
  ...overrides,
});

const ROUTER_REPO = "Qwen/Qwen3.5-4B";
const ROUTER_REVISION = "b".repeat(40);
const ROUTER_MODEL = "gradiated/router-heads";
const routerBackbones: RouterBackbones = {
  [ROUTER_REPO]: {
    model_id: ROUTER_MODEL,
    repository: ROUTER_REPO,
    revision: ROUTER_REVISION,
    layer: 16,
  },
};

const routerManifest = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schema: "grad.artifact/1",
  kind: "final",
  format: "router_bundle",
  format_version: 2,
  recipe_kind: "router",
  base_model: "qwen/qwen3.5-4b",
  base_model_repo: ROUTER_REPO,
  base_model_revision: ROUTER_REVISION,
  deployable: true,
  adapter: { kind: "frozen_head" },
  pooling: "last_token",
  layer: 16,
  hidden_size: 2560,
  candidates: ["openai/gpt-5-mini", "openai/gpt-5.5"],
  fallback_model: "openai/gpt-5.5",
  ...overrides,
});

describe("publishing grad artifacts", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(() => db.dispose());

  const setup = async ({
    qualify = vi.fn<AdapterQualifier>(async () => undefined),
    servingBases = {},
    routerBackbones: backbones = {},
  }: {
    qualify?: AdapterQualifier;
    servingBases?: ServingBases;
    routerBackbones?: RouterBackbones;
  } = {}) => {
    const member = await seedTrainingTask(db.database, "Qwen/Qwen3-0.6B");
    if (Object.keys(backbones).length)
      await createCatalogService(db.database).upsertModel(
        modelInput({ id: ROUTER_MODEL }),
      );
    const objects = new Map<
      string,
      {
        sizeBytes: number | undefined;
        sha256: string | undefined;
        versionId: string | undefined;
      }
    >();
    const artifacts = new Map<string, GradArtifact>();
    const grad = {
      resolve: vi.fn(async (workspaceId: string, reference: string) => {
        const found = [...artifacts.values()].find(
          (artifact) =>
            artifact.workspace_id === workspaceId &&
            (artifact.id === reference ||
              `${artifact.name}@${artifact.version}` === reference),
        );
        return found ?? null;
      }),
    } satisfies GradArtifacts;
    const head = vi.fn(async (key: string) => {
      const stored = objects.get(key);
      if (!stored) {
        const error = new Error("NotFound");
        error.name = "NotFound";
        throw error;
      }
      return stored;
    });
    const bundles = {
      head,
      uri: (key: string) => `s3://grad-test/${key}`,
    };
    const publisher = createArtifactPublisher({
      database: db.database,
      grad,
      bundles,
      qualifyAdapter: qualify,
      servingBases,
      routerBackbones: backbones,
    });
    const add = (
      manifest: Record<string, unknown> = loraManifest(),
      overrides: Partial<GradArtifact> = {},
      storedOverrides?: {
        sizeBytes?: number;
        sha256?: string | undefined;
      } | null,
    ) => {
      const index = artifacts.size + 1;
      const name = overrides.name ?? "fast-diff-merge";
      const version = overrides.version ?? `2026-11-26-${index}`;
      const sha256 = overrides.sha256 ?? index.toString(16).padStart(64, "a");
      const sizeBytes = overrides.size_bytes ?? 4096;
      const artifact: GradArtifact = {
        id: `${name}@${version}`,
        workspace_id: member.workspaceId,
        name,
        version,
        source: "run",
        format: (manifest.format as string | undefined) ?? "peft_lora",
        recipe_kind: (manifest.recipe_kind as string | undefined) ?? "sft",
        base_model: "qwen/qwen3-0.6b",
        key: `artifacts/${member.workspaceId}/${sha256}`,
        sha256,
        size_bytes: sizeBytes,
        manifest,
        ...overrides,
      };
      artifacts.set(artifact.id, artifact);
      if (storedOverrides !== null) {
        objects.set(artifact.key, {
          sizeBytes: storedOverrides?.sizeBytes ?? artifact.size_bytes,
          sha256:
            storedOverrides && "sha256" in storedOverrides
              ? storedOverrides.sha256
              : artifact.sha256,
          versionId: "v1",
        });
      }
      return artifact;
    };
    return { member, publisher, grad, head, add, qualify };
  };

  it("creates the model and an available version after verifying HeadObject checksum", async () => {
    const { member, publisher, head, add, qualify } = await setup();
    const artifact = add(loraManifest(2));

    const result = await publisher.publish(member.userId, member.workspaceId, {
      artifact: "fast-diff-merge@2026-11-26-1",
    });

    expect(result).toMatchObject({
      created: true,
      qualification: { outcome: "passed" },
      task: { name: "fast-diff-merge", baseModelId: "Qwen/Qwen3-0.6B" },
      version: { name: "2026-11-26-1", status: "available" },
    });
    expect(result.version.adapter).toEqual({
      format: "peft_lora",
      artifact_uri: `s3://grad-test/artifacts/${member.workspaceId}/${artifact.sha256}`,
      sha256: artifact.sha256,
      size_bytes: artifact.size_bytes,
      rank: 2,
      base_model_revision: QWEN_REVISION,
      validated_base_model_revision: QWEN_REVISION,
      source: {
        kind: "grad",
        artifact_id: artifact.id,
        artifact_source: "run",
        bundle: "grad.artifact/1",
      },
    });
    expect(head).toHaveBeenCalledWith(artifact.key, true);
    expect(qualify).toHaveBeenCalledTimes(1);

    const again = await publisher.publish(member.userId, member.workspaceId, {
      artifact: artifact.id,
    });
    expect(again).toMatchObject({
      created: false,
      version: { id: result.version.id },
    });
  });

  it("reads a release made before grad stored bundles under artifacts/ at its job key", async () => {
    const { member, publisher, add } = await setup();
    const key = `ws/${member.workspaceId}/jobs/job_1/1/${"c".repeat(64)}`;
    const artifact = add(loraManifest(), { key });

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: artifact.id },
    );

    expect(version.adapter.artifact_uri).toBe(`s3://grad-test/${key}`);
  });

  it("publishes a trainer-exported LoRA artifact and records its provenance source", async () => {
    const { member, publisher, add } = await setup();
    const artifact = add(loraManifest(2), { source: "trainer" });

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: artifact.id },
    );

    expect(version.adapter.source).toEqual({
      kind: "grad",
      artifact_id: artifact.id,
      artifact_source: "trainer",
      bundle: "grad.artifact/1",
    });
  });

  it("maps grad's base model IDs to serving bases by catalog, or by configuration", async () => {
    const manifest = (base_model: string, repo: string, revision: string) =>
      ({
        base_model,
        base_model_repo: repo,
        base_model_revision: revision,
      }) as Parameters<typeof servingBase>[0];

    expect(
      servingBase(
        manifest(
          "qwen/qwen3-8b",
          "Qwen/Qwen3-8B",
          "b968826d9c46dd6066d109eabc6255188de91218",
        ),
      ),
    ).toEqual({
      modelId: "Qwen/Qwen3-8B",
      repository: "Qwen/Qwen3-8B",
      revision: "b968826d9c46dd6066d109eabc6255188de91218",
    });

    const pinned = "e".repeat(40);
    const { member, publisher, add } = await setup({
      servingBases: {
        "qwen/qwen3-0.6b": {
          model_id: "Qwen/Qwen3-0.6B",
          repository: QWEN_REPO,
          revision: pinned,
        },
      },
    });
    const artifact = add(loraManifest(2, { base_model_revision: pinned }));

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: artifact.id },
    );
    expect(version.adapter).toMatchObject({
      validated_base_model_revision: pinned,
    });
  });

  it("publishes into a named model and keeps an unqualified version unavailable", async () => {
    const qualify = vi.fn<AdapterQualifier>(async () => {
      const { ControlServiceError } = await import("../src/errors.js");
      throw new ControlServiceError("unavailable", "No serving capacity.");
    });
    const { member, publisher, add } = await setup({ qualify });
    add(loraManifest());

    const result = await publisher.publish(member.userId, member.workspaceId, {
      artifact: "fast-diff-merge@2026-11-26-1",
      task: member.task.name,
      name: "first",
    });

    expect(result).toMatchObject({
      task: { id: member.task.id },
      version: { name: "first", status: "unavailable" },
      qualification: { outcome: "pending", detail: "No serving capacity." },
    });
  });

  it("accepts grad's default rank 32 and refuses rank 64", async () => {
    const { member, publisher, add } = await setup();
    add(loraManifest(32));
    const rank64 = add(loraManifest(64));

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: "fast-diff-merge@2026-11-26-1" },
    );
    expect(version.adapter).toMatchObject({ rank: 32 });
    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: rank64.id,
      }),
    ).rejects.toMatchObject({ code: "invalid_artifact" });
  });

  it("publishes a cartridge artifact", async () => {
    const { member, publisher, add } = await setup();
    add(cartridgeManifest());

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      {
        artifact: "fast-diff-merge@2026-11-26-1",
      },
    );

    expect(version.adapter).toMatchObject({
      format: "cartridge",
      num_tokens: 4,
      hidden_size: 8,
      has_slot_token_ids: true,
      source: { kind: "grad" },
    });
  });

  it("publishes a frozen-head router onto the configured router backbone", async () => {
    const { member, publisher, add } = await setup({ routerBackbones });
    add(routerManifest(), { name: "support-router" });

    const { task, version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: "support-router@2026-11-26-1" },
    );

    expect(task.baseModelId).toBe(ROUTER_MODEL);
    expect(version.adapter).toMatchObject({
      format: "router_bundle",
      candidates: ["openai/gpt-5-mini", "openai/gpt-5.5"],
      fallback_model: "openai/gpt-5.5",
      base_model_revision: ROUTER_REVISION,
      validated_base_model_revision: ROUTER_REVISION,
      source: { kind: "grad", artifact_id: "support-router@2026-11-26-1" },
    });
  });

  it("keeps router publishing off until the router model is in the catalog", async () => {
    const { member, publisher, add } = await setup({
      routerBackbones: {
        [ROUTER_REPO]: {
          model_id: "gradiated/router-heads-missing",
          repository: ROUTER_REPO,
          revision: ROUTER_REVISION,
        },
      },
    });
    const artifact = add(routerManifest(), { name: "support-router" });

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: artifact.id,
      }),
    ).rejects.toMatchObject({
      code: "format_not_servable_yet",
      message: expect.stringContaining("not in the catalog"),
    });
  });

  it.each([
    [
      { adapter: { kind: "lora", rank: 8 } },
      "format_not_servable",
      "frozen_head",
    ],
    [{ adapter: undefined }, "format_not_servable", "missing"],
    [
      { base_model_repo: "Qwen/Qwen3-0.6B" },
      "base_model_not_servable",
      ROUTER_REPO,
    ],
    [
      { base_model_revision: "c".repeat(40) },
      "base_revision_mismatch",
      "pins revision",
    ],
    [{ layer: 12 }, "base_revision_mismatch", "after layer 12"],
    [{ layer: undefined }, "base_revision_mismatch", "at full depth"],
    [{ candidates: ["openai/gpt-5.5"] }, "invalid_artifact", "candidates"],
    [{ candidates: ["a", "a", "b"] }, "invalid_artifact", "distinct"],
    [{ fallback_model: "openai/gpt-9" }, "invalid_artifact", "fallback_model"],
    [{ candidates: undefined }, "invalid_artifact", "candidates"],
  ] as const)(
    "refuses a router whose manifest has %o with %s",
    async (overrides, code, message) => {
      const { member, publisher, add } = await setup({ routerBackbones });
      const artifact = add(routerManifest(overrides), {
        name: "support-router",
      });

      await expect(
        publisher.publish(member.userId, member.workspaceId, {
          artifact: artifact.id,
        }),
      ).rejects.toMatchObject({
        code,
        message: expect.stringContaining(message),
      });
    },
  );

  it("keeps a router model for routers only", async () => {
    const { member, publisher, add } = await setup({ routerBackbones });
    add(routerManifest(), { name: "support-router" });
    await publisher.publish(member.userId, member.workspaceId, {
      artifact: "support-router@2026-11-26-1",
    });
    const lora = add(loraManifest(), { name: "support-router" });

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: lora.id,
      }),
    ).rejects.toMatchObject({ code: "model_base_mismatch" });
  });

  it("refuses missing or mismatched S3 HeadObject checksums with artifact_checksum_mismatch", async () => {
    const { member, publisher, add } = await setup();
    const missing = add(loraManifest(), {}, null);
    const noFullChecksum = add(loraManifest(), {}, { sha256: undefined });
    const wrongSha = add(loraManifest(), {}, { sha256: "0".repeat(64) });
    const wrongSize = add(loraManifest(), {}, { sizeBytes: 123 });

    for (const artifact of [missing, noFullChecksum, wrongSha, wrongSize])
      await expect(
        publisher.publish(member.userId, member.workspaceId, {
          artifact: artifact.id,
        }),
      ).rejects.toMatchObject({ code: "artifact_checksum_mismatch" });
  });

  it("refuses spoofed cross-workspace object keys before calling S3 HeadObject", async () => {
    const { member, publisher, add, head } = await setup();
    const otherWs = "0198ae50-94d8-7d4d-a8be-9f9b44b8c779";
    const crossWorkspace = add(loraManifest(), {
      key: `artifacts/${otherWs}/${"b".repeat(64)}`,
    });
    const traversal = add(loraManifest(), {
      key: `artifacts/${member.workspaceId}/../${otherWs}/${"c".repeat(64)}`,
    });

    for (const artifact of [crossWorkspace, traversal])
      await expect(
        publisher.publish(member.userId, member.workspaceId, {
          artifact: artifact.id,
        }),
      ).rejects.toMatchObject({ code: "invalid_artifact" });
    expect(head).not.toHaveBeenCalled();
  });

  it.each([
    [
      { format: "router_bundle" },
      "format_not_servable_yet",
      "peft_lora, cartridge",
    ],
    [
      { format: "decision_bundle" },
      "format_not_servable_yet",
      "peft_lora, cartridge",
    ],
    [
      { format: "merged_safetensors" },
      "format_not_servable",
      "Supported formats",
    ],
  ] as const)("refuses %o with %s", async (overrides, code, message) => {
    const { member, publisher, add } = await setup();
    const artifact = add(loraManifest(), overrides);

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: artifact.id,
      }),
    ).rejects.toMatchObject({
      code,
      message: expect.stringContaining(message),
    });
  });

  it.each([
    [{ format_version: 3 }, "invalid_artifact", "format version"],
    [{ deployable: false }, "invalid_artifact", "not deployable"],
    [
      { base_model_revision: "f".repeat(40) },
      "base_revision_mismatch",
      "pins revision",
    ],
    [
      { base_model_repo: "BAAI/bge-small-en-v1.5" },
      "base_model_not_servable",
      "No Gradiated",
    ],
  ])(
    "refuses an artifact whose manifest has %o with %s",
    async (manifestOverrides, code, message) => {
      const { member, publisher, add } = await setup();
      const artifact = add(loraManifest(2, manifestOverrides));

      await expect(
        publisher.publish(member.userId, member.workspaceId, {
          artifact: artifact.id,
        }),
      ).rejects.toMatchObject({
        code,
        message: expect.stringContaining(message),
      });
    },
  );

  it("refuses a model of another base and a taken version name", async () => {
    const { member, publisher, add } = await setup();
    add(loraManifest());
    add(loraManifest(), { name: "other-merge", version: "2026-11-26-1" });
    await publisher.publish(member.userId, member.workspaceId, {
      artifact: "fast-diff-merge@2026-11-26-1",
    });

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: "other-merge@2026-11-26-1",
        task: "fast-diff-merge",
      }),
    ).rejects.toMatchObject({ code: "version_name_taken" });

    await db.database
      .update(tasks)
      .set({ baseModelId: null })
      .where(eq(tasks.id, member.task.id));
    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: "other-merge@2026-11-26-1",
        task: member.task.name,
      }),
    ).rejects.toMatchObject({ code: "model_base_mismatch" });
  });

  it("deletes a version and refuses the production version", async () => {
    const { member, publisher, add } = await setup();
    add(loraManifest());
    const { task, version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: "fast-diff-merge@2026-11-26-1" },
    );
    await createTrainingStore(db.database).setProductionVersion(
      task.id,
      version.id,
    );

    await expect(
      publisher.deleteVersion(
        member.userId,
        member.workspaceId,
        task.name,
        version.name,
      ),
    ).rejects.toMatchObject({ code: "version_in_production" });

    await db.database
      .update(tasks)
      .set({ productionVersionId: null })
      .where(eq(tasks.id, task.id));
    await publisher.deleteVersion(
      member.userId,
      member.workspaceId,
      task.name,
      version.id,
    );

    expect(
      await db.database
        .select()
        .from(taskVersions)
        .where(eq(taskVersions.id, version.id)),
    ).toEqual([]);
  });
});
