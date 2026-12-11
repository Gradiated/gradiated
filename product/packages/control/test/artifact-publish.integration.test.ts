import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { tasks, taskVersions, workspaces } from "../src/db/schema/index.js";
import {
  createArtifactPublisher,
  servingBase,
  type HeadBackbones,
  type ServingBases,
} from "../src/training/publish.js";
import { createTrainingStore } from "../src/training/store.js";
import { createCatalogService } from "../src/catalog/service.js";
import { createQwenModelConfigurations } from "../src/catalog/models/qwen.js";
import { createRouter1ModelConfiguration } from "../src/catalog/models/router-1.js";
import { modelInput } from "./support/fixtures.js";
import type { GradArtifact, GradArtifacts } from "../src/training/grad.js";
import type { AdapterQualifier } from "../src/training/qualification.js";
import { createTestDatabase, type TestDatabase } from "./support/postgres.js";
import { seedTrainingTask } from "./support/training.js";

const SERVED_MODEL_ID = "z-ai/glm-5.3-flash";
const SERVED_REPO = "zai-org/GLM-5.3-Flash-BF16";
const SERVED_REVISION = "a5b45eb41df6402735dedc900be14a42e8d5e538";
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
  base_model: SERVED_MODEL_ID,
  base_model_repo: SERVED_REPO,
  base_model_revision: SERVED_REVISION,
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
  base_model: SERVED_MODEL_ID,
  base_model_repo: SERVED_REPO,
  base_model_revision: SERVED_REVISION,
  deployable: true,
  num_tokens: 4,
  hidden_size: 8,
  placement: "system_prompt_start",
  separator: "\n\n",
  slot_token_id: 100,
  ...overrides,
});

const ROUTER_REPO = "Qwen/Qwen3.5-2B";
const ROUTER_REVISION = "b".repeat(40);
const ROUTER_MODEL = "gradiated/router-1";
// GRAD_ROUTER_BACKBONES and GRAD_DECISION_BACKBONES share one shape and one check.
const routerBackbones: HeadBackbones = {
  [ROUTER_REPO]: {
    model_id: ROUTER_MODEL,
    repository: ROUTER_REPO,
    revision: ROUTER_REVISION,
    layer: 12,
  },
};

const LINDEN = "gradiated/linden-1";
const LINDEN_TRAINING_REVISION = "eba925a94f6308f486334be5669399bd620f8fce";
const LINDEN_SERVING_REVISION = "ca21f84254e58d108e49747deefe08ceb3dfe939";
const decisionBackbones: HeadBackbones = {
  [LINDEN]: {
    model_id: LINDEN,
    repository: LINDEN,
    revision: LINDEN_TRAINING_REVISION,
    serving_revision: LINDEN_SERVING_REVISION,
  },
};

// grad's decision_bundle format_version 3 manifest: decision_config.json's fields.
const decisionManifest = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schema: "grad.artifact/1",
  kind: "final",
  format: "decision_bundle",
  format_version: 3,
  recipe_kind: "decision",
  base_model: LINDEN,
  base_model_repo: LINDEN,
  base_model_revision: LINDEN_TRAINING_REVISION,
  serving_revision: LINDEN_SERVING_REVISION,
  deployable: true,
  adapter: { kind: "frozen_head" },
  head: { kind: "residual_mlp", hidden: 256 },
  calibrated: true,
  pooling: "answer_token",
  prompt_format: "linden@1",
  hidden_size: 5376,
  questions: {
    intent: {
      type: "choice",
      options: ["refund", "billing", "other"],
      instructions: '"Which team should handle this ticket?"',
      criteria: '{"refund":"Wants money back","billing":null,"other":null}',
    },
    urgent: {
      type: "noul",
      options: ["true", "false"],
      instructions: null,
      criteria: "null",
    },
    quality: {
      type: "score",
      options: ["0", "1", "2"],
      instructions: null,
      criteria: '["poor","fair","good"]',
    },
  },
  ...overrides,
});

// A manifest from DecisionModelRecipe(schema=...): wording as JSON values, levels on a score.
const schemaManifest = () =>
  decisionManifest({
    questions: {
      rating: {
        type: "score",
        options: ["0", "1", "2"],
        instructions: '"quoted on purpose"',
        criteria: ["calm", "mild", "urgent"],
        levels: [1, 2, 3],
      },
    },
  });

const routerManifest = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  schema: "grad.artifact/1",
  kind: "final",
  format: "router_bundle",
  format_version: 3,
  recipe_kind: "router",
  base_model: "qwen/qwen3.5-2b",
  base_model_repo: ROUTER_REPO,
  base_model_revision: ROUTER_REVISION,
  deployable: true,
  adapter: { kind: "frozen_head" },
  serving_revision: ROUTER_REVISION,
  head: {
    kind: "mlp",
    hidden: 256,
    activation: "gelu_erf",
    layer_norm_eps: 1e-5,
  },
  render_sha256: "c".repeat(64),
  pooling: "last_token",
  layer: 12,
  hidden_size: 2048,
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
    decisionBackbones: decisions = {},
  }: {
    qualify?: AdapterQualifier;
    servingBases?: ServingBases;
    routerBackbones?: HeadBackbones;
    decisionBackbones?: HeadBackbones;
  } = {}) => {
    const member = await seedTrainingTask(db.database, SERVED_MODEL_ID);
    // The real catalog row, which no one calls by name: publishing resolves it as
    // the router versions' base.
    if (Object.keys(backbones).length)
      await createCatalogService(db.database).upsertModel(
        createRouter1ModelConfiguration(),
      );
    if (Object.keys(decisions).length)
      await createCatalogService(db.database).upsertModel(
        modelInput({ id: LINDEN, type: "decision" }),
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
      headBackbones: {
        router_bundle: backbones,
        decision_bundle: decisions,
      },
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
        base_model: SERVED_MODEL_ID,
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
      task: { name: "fast-diff-merge", baseModelId: SERVED_MODEL_ID },
      version: { name: "2026-11-26-1", status: "available" },
    });
    expect(result.version.adapter).toEqual({
      format: "peft_lora",
      artifact_uri: `s3://grad-test/artifacts/${member.workspaceId}/${artifact.sha256}`,
      sha256: artifact.sha256,
      size_bytes: artifact.size_bytes,
      rank: 2,
      base_model_revision: SERVED_REVISION,
      validated_base_model_revision: SERVED_REVISION,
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
      servingBase(manifest(SERVED_MODEL_ID, SERVED_REPO, SERVED_REVISION)),
    ).toEqual({
      modelId: SERVED_MODEL_ID,
      repository: SERVED_REPO,
      revision: SERVED_REVISION,
    });

    // Training-only catalog models (no "serving" in supportedUses) are refused
    // up front instead of publishing and looping on no_capacity.
    expect(() =>
      servingBase(manifest("qwen/qwen3-0.6b", QWEN_REPO, QWEN_REVISION)),
    ).toThrow(
      /No Gradiated Cloud serving pool hosts adapters for Qwen\/Qwen3-0\.6B/,
    );
    expect(() =>
      servingBase(
        manifest(
          "qwen/qwen3-8b",
          "Qwen/Qwen3-8B",
          "b968826d9c46dd6066d109eabc6255188de91218",
        ),
      ),
    ).toThrow(
      /No Gradiated Cloud serving pool hosts adapters for Qwen\/Qwen3-8B/,
    );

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
    await createCatalogService(db.database).upsertModel(
      modelInput({ id: "Qwen/Qwen3-0.6B" }),
    );
    const artifact = add(
      loraManifest(2, {
        base_model: "qwen/qwen3-0.6b",
        base_model_repo: QWEN_REPO,
        base_model_revision: pinned,
      }),
      { base_model: "qwen/qwen3-0.6b" },
    );

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: artifact.id },
    );
    expect(version.adapter).toMatchObject({
      validated_base_model_revision: pinned,
    });
  });

  // The base names and repositories grad writes for its five training bases
  // (grad's server/trainer/grad_trainer/models.py), and the commits it pins.
  it.each([
    ["Qwen/Qwen3.5-0.8B", "2fc06364715b967f1860aea9cf38778875588b17"],
    ["Qwen/Qwen3.5-2B", "15852e8c16360a2fea060d615a32b45270f8a8fc"],
    ["Qwen/Qwen3.5-4B", "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a"],
    ["Qwen/Qwen3.5-9B", "c202236235762e1c871ad0ccb60c8ee5ba337b9a"],
    ["Qwen/Qwen3.8-27B", "37561816e66b5b9153b1b64c10968c18c1e6f4a0"],
  ])(
    "publishes a LoRA on grad's %s without GRAD_SERVING_BASES",
    async (id, revision) => {
      const { member, publisher, add } = await setup();
      // Publishing needs the base's catalog row, whatever its status.
      await createCatalogService(db.database).upsertModel(
        createQwenModelConfigurations().find((model) => model.id === id)!,
      );
      const base_model = id.toLowerCase();
      const trained = (revision: string | null) =>
        add(
          loraManifest(32, {
            base_model,
            base_model_repo: id,
            base_model_revision: revision,
          }),
          { base_model },
        );

      const { task, version } = await publisher.publish(
        member.userId,
        member.workspaceId,
        { artifact: trained(revision).id },
      );
      expect(task.baseModelId).toBe(id);
      expect(version.adapter).toMatchObject({
        base_model_revision: revision,
        validated_base_model_revision: revision,
      });

      for (const other of ["f".repeat(40), null])
        await expect(
          publisher.publish(member.userId, member.workspaceId, {
            artifact: trained(other).id,
          }),
        ).rejects.toMatchObject({ code: "base_revision_mismatch" });
    },
  );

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
          model_id: "gradiated/router-1-missing",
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
    [{ candidates: ["openai/gpt-5.5"] }, "invalid_artifact", "candidates"],
    [{ candidates: ["a", "a", "b"] }, "invalid_artifact", "distinct"],
    [{ format_version: 2 }, "invalid_artifact", "format version"],
    [{ serving_revision: undefined }, "base_revision_mismatch", "(unknown)"],
    [{ layer: 16 }, "base_revision_mismatch", "after layer 16"],
    [{ layer: undefined }, "base_revision_mismatch", "at full depth"],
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

  it("publishes a decision model onto linden-1 with its trained questions", async () => {
    const qualify = vi.fn<AdapterQualifier>(async () => undefined);
    const { member, publisher, add } = await setup({
      decisionBackbones,
      qualify,
    });
    add(decisionManifest(), { name: "ticket-triage" });

    const { task, version, qualification } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: "ticket-triage@2026-11-26-1" },
    );

    expect(task.baseModelId).toBe(LINDEN);
    expect(qualification.outcome).toBe("passed");
    expect(qualify).toHaveBeenCalledOnce();
    expect(version.adapter).toEqual({
      format: "decision_bundle",
      artifact_uri: expect.stringMatching(/^s3:\/\/grad-test\//),
      sha256: expect.any(String),
      size_bytes: 4096,
      // Trained on the BF16 commit; validated for (and dispatched to) the serving commit.
      base_model_revision: LINDEN_TRAINING_REVISION,
      validated_base_model_revision: LINDEN_SERVING_REVISION,
      source: {
        kind: "grad",
        artifact_id: "ticket-triage@2026-11-26-1",
        artifact_source: "run",
        bundle: "grad.artifact/1",
      },
      // Type and options (what dispatch checks) and the trained wording (what the
      // SDKs send), canonical JSON strings decoded to the values SystemOne takes.
      questions: {
        intent: {
          type: "choice",
          options: ["refund", "billing", "other"],
          instructions: "Which team should handle this ticket?",
          criteria: { refund: "Wants money back", billing: null, other: null },
        },
        urgent: {
          type: "noul",
          options: ["true", "false"],
          instructions: null,
          criteria: null,
        },
        quality: {
          type: "score",
          options: ["0", "1", "2"],
          instructions: null,
          criteria: ["poor", "fair", "good"],
        },
      },
    });
  });

  it("keeps a schema-trained score's levels and raw wording as they are", async () => {
    const { member, publisher, add } = await setup({ decisionBackbones });
    add(schemaManifest(), { name: "ticket-triage" });
    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: "ticket-triage@2026-11-26-1" },
    );
    expect(
      (version.adapter as { questions: Record<string, unknown> }).questions[
        "rating"
      ],
    ).toEqual({
      type: "score",
      options: ["0", "1", "2"],
      instructions: '"quoted on purpose"',
      criteria: ["calm", "mild", "urgent"],
      levels: [1, 2, 3],
    });
  });

  it("keeps decision publishing off until linden-1 is configured and in the catalog", async () => {
    const off = await setup();
    const artifact = off.add(decisionManifest(), { name: "ticket-triage" });
    await expect(
      off.publisher.publish(off.member.userId, off.member.workspaceId, {
        artifact: artifact.id,
      }),
    ).rejects.toMatchObject({ code: "format_not_servable_yet" });

    const missing = await setup({
      decisionBackbones: {
        [LINDEN]: { ...decisionBackbones[LINDEN]!, model_id: "gradiated/nope" },
      },
    });
    const other = missing.add(decisionManifest(), { name: "ticket-triage" });
    await expect(
      missing.publisher.publish(
        missing.member.userId,
        missing.member.workspaceId,
        { artifact: other.id },
      ),
    ).rejects.toMatchObject({
      code: "format_not_servable_yet",
      message: expect.stringContaining("not in the catalog"),
    });
  });

  it.each([
    [{ format_version: 2 }, "invalid_artifact", "format version"],
    [
      { adapter: { kind: "lora", rank: 8 } },
      "format_not_servable",
      "frozen_head",
    ],
    [{ adapter: undefined }, "format_not_servable", "missing"],
    [{ base_model_repo: "Qwen/Qwen3-8B" }, "base_model_not_servable", LINDEN],
    [
      { base_model_revision: "c".repeat(40) },
      "base_revision_mismatch",
      "Retrain",
    ],
    [
      { serving_revision: "d".repeat(40) },
      "base_revision_mismatch",
      LINDEN_SERVING_REVISION,
    ],
    [{ serving_revision: undefined }, "base_revision_mismatch", "(unknown)"],
    [{ calibrated: false }, "invalid_artifact", "trained with held-out data"],
    [{ calibrated: undefined }, "invalid_artifact", "uncalibrated"],
    [{ questions: undefined }, "invalid_artifact", "questions"],
    [
      {
        questions: Object.fromEntries(
          Array.from({ length: 65 }, (_, index) => [
            `q${index}`,
            { type: "noul", options: ["true", "false"] },
          ]),
        ),
      },
      "invalid_artifact",
      "1 to 64 questions",
    ],
    [{ questions: {} }, "invalid_artifact", "questions"],
    [
      { questions: { "a.b": { type: "noul", options: ["true", "false"] } } },
      "invalid_artifact",
      "'.'",
    ],
    [
      { questions: { q: { type: "choice", options: ["a", "a"] } } },
      "invalid_artifact",
      "questions",
    ],
    [
      { questions: { q: { type: "noul", options: ["false", "true"] } } },
      "invalid_artifact",
      "questions",
    ],
    [
      { questions: { q: { type: "score", options: ["1", "2"] } } },
      "invalid_artifact",
      "questions",
    ],
    [
      { questions: { q: { type: "rank", options: ["a"] } } },
      "invalid_artifact",
      "questions",
    ],
    // Trained wording the SDKs would resend must be a SystemOne question naming the options.
    [
      {
        questions: {
          q: { type: "noul", options: ["true", "false"], criteria: 5 },
        },
      },
      "invalid_artifact",
      "questions.q.criteria: The trained noul wording isn't a valid SystemOne question",
    ],
    [
      {
        questions: {
          q: {
            type: "noul",
            options: ["true", "false"],
            criteria: { maybe: "x" },
          },
        },
      },
      "invalid_artifact",
      "questions.q.criteria",
    ],
    [
      {
        questions: {
          q: {
            type: "score",
            options: ["0", "1", "2"],
            criteria: ["poor", "good"],
          },
        },
      },
      "invalid_artifact",
      "questions.q.criteria: A score question's criteria describe its 3 levels; got 2.",
    ],
    [
      {
        questions: {
          q: {
            type: "choice",
            options: ["a", "b"],
            criteria: { a: null, c: null },
          },
        },
      },
      "invalid_artifact",
      'questions.q.criteria: A choice question\'s criteria name its trained options ["a","b"]',
    ],
    [
      {
        questions: {
          q: {
            type: "score",
            options: ["0", "1"],
            criteria: ["low", "high"],
            levels: [1, 2, 3],
          },
        },
      },
      "invalid_artifact",
      "questions.q.levels",
    ],
  ] as const)(
    "refuses a decision model whose manifest has %o with %s",
    async (overrides, code, message) => {
      const { member, publisher, add } = await setup({ decisionBackbones });
      const artifact = add(decisionManifest(overrides), {
        name: "ticket-triage",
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

  it("accepts a decision model with 64 questions", async () => {
    const { member, publisher, add } = await setup({ decisionBackbones });
    const artifact = add(
      decisionManifest({
        questions: Object.fromEntries(
          Array.from({ length: 64 }, (_, index) => [
            `q${index}`,
            { type: "noul", options: ["true", "false"] },
          ]),
        ),
      }),
      { name: "many-questions" },
    );

    const { version } = await publisher.publish(
      member.userId,
      member.workspaceId,
      { artifact: artifact.id },
    );
    expect(
      version.adapter.format === "decision_bundle" &&
        Object.keys(version.adapter.questions),
    ).toHaveLength(64);
  });

  it("keeps a decision model for decision heads only", async () => {
    const { member, publisher, add } = await setup({ decisionBackbones });
    add(decisionManifest(), { name: "ticket-triage" });
    await publisher.publish(member.userId, member.workspaceId, {
      artifact: "ticket-triage@2026-11-26-1",
    });
    const lora = add(loraManifest(), { name: "ticket-triage" });

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: lora.id,
      }),
    ).rejects.toMatchObject({ code: "model_base_mismatch" });
  });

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
      "No Gradiated Cloud serving pool",
    ],
    [
      {
        base_model: "qwen/qwen3-0.6b",
        base_model_repo: QWEN_REPO,
        base_model_revision: QWEN_REVISION,
      },
      "base_model_not_servable",
      "Hosted LoRA base models:",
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

  it("refuses a model name already used by another workspace in the organization with model_name_taken", async () => {
    const { member, publisher, add } = await setup();
    const otherWorkspaceId = randomUUID();
    await db.database.insert(workspaces).values({
      id: otherWorkspaceId,
      organizationId: member.organizationId,
      name: "Other Workspace",
      isDefault: false,
    });
    await db.database.insert(tasks).values({
      id: randomUUID(),
      workspaceId: otherWorkspaceId,
      organizationId: member.organizationId,
      name: "yoda",
      baseModelId: SERVED_MODEL_ID,
      comparisonModelId: "openai/gpt-5",
      judgeModelId: "openai/gpt-5",
      trainingSchedule: "0 3 * * 1",
    });
    const artifact = add(loraManifest(), { name: "yoda" });

    await expect(
      publisher.publish(member.userId, member.workspaceId, {
        artifact: artifact.id,
      }),
    ).rejects.toMatchObject({
      code: "model_name_taken",
      message: expect.stringContaining(
        "Model names are shared across your organization",
      ),
    });
  });

  it("refuses retrying an existing pending version when its base model is not servable", async () => {
    const qualify = vi.fn<AdapterQualifier>(async () => {
      const { ControlServiceError } = await import("../src/errors.js");
      throw new ControlServiceError("unavailable", "No serving capacity.");
    });
    const pinned = QWEN_REVISION;
    const initial = await setup({
      qualify,
      servingBases: {
        "qwen/qwen3-0.6b": {
          model_id: "Qwen/Qwen3-0.6B",
          repository: QWEN_REPO,
          revision: pinned,
        },
      },
    });
    await createCatalogService(db.database).upsertModel(
      modelInput({ id: "Qwen/Qwen3-0.6B" }),
    );
    const artifact = initial.add(
      loraManifest(2, {
        base_model: "qwen/qwen3-0.6b",
        base_model_repo: QWEN_REPO,
        base_model_revision: pinned,
      }),
      { name: "yoda", base_model: "qwen/qwen3-0.6b" },
    );
    const first = await initial.publisher.publish(
      initial.member.userId,
      initial.member.workspaceId,
      { artifact: artifact.id, task: "wahle" },
    );
    expect(first.version.status).toBe("unavailable");
    expect(first.qualification.outcome).toBe("pending");

    // Re-publishing the same pending artifact after Qwen/Qwen3-0.6B is no longer
    // configured as a serving base fails fast instead of looping on no_capacity.
    const withoutServingBase = createArtifactPublisher({
      database: db.database,
      grad: initial.grad,
      bundles: { head: initial.head, uri: (key) => `s3://grad-test/${key}` },
      qualifyAdapter: qualify,
      servingBases: {},
    });
    await expect(
      withoutServingBase.publish(
        initial.member.userId,
        initial.member.workspaceId,
        { artifact: artifact.id, task: "wahle" },
      ),
    ).rejects.toMatchObject({ code: "base_model_not_servable" });

    // Re-pointing the configured base to a different model_id also fails fast
    // instead of looping against the old base model ID.
    const repointedServingBase = createArtifactPublisher({
      database: db.database,
      grad: initial.grad,
      bundles: { head: initial.head, uri: (key) => `s3://grad-test/${key}` },
      qualifyAdapter: qualify,
      servingBases: {
        "qwen/qwen3-0.6b": {
          model_id: "Qwen/Qwen3-0.6B-v2",
          repository: QWEN_REPO,
          revision: pinned,
        },
      },
    });
    await expect(
      repointedServingBase.publish(
        initial.member.userId,
        initial.member.workspaceId,
        { artifact: artifact.id, task: "wahle" },
      ),
    ).rejects.toMatchObject({ code: "base_model_not_servable" });

    // During a base-revision rollout (same model_id, newer pinned revision),
    // retrying the pending version still qualifies on compatible deployments
    // without re-running S3 HEAD.
    const headSpy = vi.fn(async () => {
      throw new Error("should not call S3 HEAD on pending retry");
    });
    const qualifyPass = vi.fn(async () => undefined);
    const rolledRevision = createArtifactPublisher({
      database: db.database,
      grad: initial.grad,
      bundles: { head: headSpy, uri: (key) => `s3://grad-test/${key}` },
      qualifyAdapter: qualifyPass,
      servingBases: {
        "qwen/qwen3-0.6b": {
          model_id: "Qwen/Qwen3-0.6B",
          repository: QWEN_REPO,
          revision: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        },
      },
    });
    const retried = await rolledRevision.publish(
      initial.member.userId,
      initial.member.workspaceId,
      { artifact: artifact.id, task: "wahle" },
    );
    expect(retried.qualification.outcome).toBe("passed");
    expect(retried.version.status).toBe("available");
    expect(qualifyPass).toHaveBeenCalledTimes(1);
    expect(headSpy).not.toHaveBeenCalled();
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
