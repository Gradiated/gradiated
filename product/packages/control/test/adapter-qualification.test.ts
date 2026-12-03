import { describe, expect, it, vi } from "vitest";
import type { ModelDeploymentRelease } from "@gradiated/contracts";
import {
  createAdapterQualifier,
  servesAdapter,
  type AdapterProbe,
  type AdapterProbeTarget,
  type AdapterQualificationResult,
} from "../src/training/qualification.js";
import type { TaskVersionRecord } from "../src/training/records.js";

const release = (
  overrides: Partial<ModelDeploymentRelease> = {},
): ModelDeploymentRelease => ({
  schema_version: 1,
  runtime_revision: "glm-sglang-1",
  model_path: "vendor/model",
  model_revision: "serving",
  tokenizer_path: "vendor/model",
  tokenizer_revision: "serving",
  lora_enabled: true,
  lora_base_model_revision: "training",
  ...overrides,
});
const target = (
  id: string,
  overrides: Partial<ModelDeploymentRelease> = {},
): AdapterProbeTarget => ({
  id,
  modelId: "z-ai/glm-5.3-flash",
  serviceUrl: `http://gpu.example:8888/alloc/${id}`,
  release: release(overrides),
});
const version = {
  id: "0195f2a0-0000-7000-8000-000000000001",
  workspaceId: "0195f2a0-0000-7000-8000-000000000002",
  taskId: "0195f2a0-0000-7000-8000-000000000003",
  baseModelId: "z-ai/glm-5.3-flash",
  status: "unavailable",
  adapter: {
    format: "peft_lora",
    artifact_uri: "s3://bucket/a.tar.gz",
    sha256: "a".repeat(64),
    size_bytes: 1,
    rank: 2,
    base_model_revision: "declared",
    validated_base_model_revision: "training",
  },
} as TaskVersionRecord;

const qualifier = (
  targets: AdapterProbeTarget[],
  probe: AdapterProbe,
  maxTargets?: number,
) => {
  const reports: AdapterQualificationResult[] = [];
  let clock = 1_000;
  return {
    reports,
    qualify: createAdapterQualifier({
      targets: async () => targets,
      probe,
      report: (result) => reports.push(result),
      order: (items) => [...items],
      now: () => (clock += 250),
      ...(maxTargets ? { maxTargets } : {}),
    }),
  };
};

describe("servesAdapter", () => {
  it("matches the gateway's LoRA deployment rule", () => {
    expect(servesAdapter(release(), "training")).toBe(true);
    expect(servesAdapter(release(), "serving")).toBe(false);
    expect(servesAdapter(release(), undefined)).toBe(false);
    expect(
      servesAdapter(
        release({ lora_base_model_revision: undefined }),
        "serving",
      ),
    ).toBe(true);
    expect(servesAdapter(release({ lora_enabled: false }), "training")).toBe(
      false,
    );
    expect(servesAdapter(release({ protocol: "system_one" }), "training")).toBe(
      false,
    );
    expect(
      servesAdapter(release({ runtime_revision: "native-kev" }), "training"),
    ).toBe(false);
  });
});

describe("router qualification", () => {
  it("serves routers only from SystemOne router runtimes with the exact backbone", () => {
    const router = (
      overrides: Partial<ModelDeploymentRelease> = {},
      omit: (keyof ModelDeploymentRelease)[] = [],
    ): ModelDeploymentRelease => {
      // A router runtime's release names its backbone revision as model_revision and
      // carries no LoRA fields; the gateway matches model_revision.
      const {
        lora_enabled: _lora,
        lora_base_model_revision: _base,
        ...base
      } = release({
        protocol: "system_one",
        model_revision: "backbone",
        head_formats: ["router_bundle"],
        ...overrides,
      });
      return Object.fromEntries(
        Object.entries(base).filter(([key]) => !omit.includes(key as never)),
      ) as ModelDeploymentRelease;
    };
    expect(servesAdapter(router(), "backbone", "router_bundle")).toBe(true);
    expect(servesAdapter(router(), "training", "router_bundle")).toBe(false);
    expect(servesAdapter(router(), undefined, "router_bundle")).toBe(false);
    expect(
      servesAdapter(router({}, ["head_formats"]), "training", "router_bundle"),
    ).toBe(false);
    expect(
      servesAdapter(router({}, ["protocol"]), "backbone", "router_bundle"),
    ).toBe(false);
    // A decision-heads runtime (linden-1) never takes a router.
    expect(
      servesAdapter(
        router({ head_formats: ["decision_bundle"] }),
        "backbone",
        "router_bundle",
      ),
    ).toBe(false);
    // A LoRA deployment never takes a router, and a router runtime never takes a LoRA.
    expect(servesAdapter(release(), "training", "router_bundle")).toBe(false);
    expect(servesAdapter(router(), "backbone")).toBe(false);
  });
});

describe("decision head qualification", () => {
  const linden = (
    overrides: Partial<ModelDeploymentRelease> = {},
    omit: (keyof ModelDeploymentRelease)[] = [],
  ): ModelDeploymentRelease => {
    const {
      lora_enabled: _lora,
      lora_base_model_revision: _base,
      ...base
    } = release({
      protocol: "system_one",
      head_formats: ["decision_bundle"],
      ...overrides,
    });
    return Object.fromEntries(
      Object.entries(base).filter(([key]) => !omit.includes(key as never)),
    ) as ModelDeploymentRelease;
  };

  it("serves decision heads only from SystemOne runtimes that declare them at the serving revision", () => {
    expect(servesAdapter(linden(), "serving", "decision_bundle")).toBe(true);
    expect(servesAdapter(linden(), "training", "decision_bundle")).toBe(false);
    expect(servesAdapter(linden(), undefined, "decision_bundle")).toBe(false);
    expect(
      servesAdapter(linden({}, ["head_formats"]), "serving", "decision_bundle"),
    ).toBe(false);
    expect(
      servesAdapter(linden({ head_formats: [] }), "serving", "decision_bundle"),
    ).toBe(false);
    expect(
      servesAdapter(
        linden({ head_formats: ["router_bundle"] }),
        "serving",
        "decision_bundle",
      ),
    ).toBe(false);
    expect(
      servesAdapter(
        linden({ head_formats: ["router_bundle", "decision_bundle"] }),
        "serving",
        "decision_bundle",
      ),
    ).toBe(true);
    expect(
      servesAdapter(linden({}, ["protocol"]), "serving", "decision_bundle"),
    ).toBe(false);
    // A LoRA deployment never takes a decision head, and linden never takes a LoRA.
    expect(servesAdapter(release(), "serving", "decision_bundle")).toBe(false);
    expect(servesAdapter(linden(), "serving")).toBe(false);
  });

  it("names decision heads when no linden replica serves them", async () => {
    const decision = {
      ...version,
      baseModelId: "gradiated/linden-1",
      adapter: {
        format: "decision_bundle",
        artifact_uri: "s3://bucket/a.tar.gz",
        sha256: "a".repeat(64),
        size_bytes: 1,
        base_model_revision: "training",
        validated_base_model_revision: "serving",
        questions: { urgent: { type: "noul", options: ["true", "false"] } },
      },
    } as TaskVersionRecord;
    const probe = vi.fn<AdapterProbe>(async () => ({ ok: true }));
    const old = {
      ...target("old"),
      release: linden({}, ["head_formats"]),
    };
    const ready = { ...target("ready"), release: linden() };

    const none = qualifier([old], probe);
    await expect(none.qualify(decision)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("decision heads"),
    });

    const some = qualifier([old, ready], probe);
    await some.qualify(decision);
    expect(probe).toHaveBeenCalledOnce();
    expect(probe.mock.calls[0]![0].id).toBe("ready");
    expect(probe.mock.calls[0]![1]).toEqual({
      workspaceId: decision.workspaceId,
      versionId: decision.id,
    });

    const refusing = qualifier(
      [ready],
      vi.fn<AdapterProbe>(async () => ({
        ok: false,
        rejected: true,
        reason: "prompt_sha256",
      })),
    );
    await expect(refusing.qualify(decision)).rejects.toMatchObject({
      code: "conflict",
      message: expect.stringContaining("decision model"),
    });
  });
});

describe("createAdapterQualifier", () => {
  it("probes the validated revision's allocations and reports success", async () => {
    const probe = vi.fn<AdapterProbe>(async () => ({ ok: true }));
    const { qualify, reports } = qualifier(
      [target("wrong", { lora_base_model_revision: "declared" }), target("a")],
      probe,
    );

    await qualify(version);

    expect(probe).toHaveBeenCalledOnce();
    expect(probe.mock.calls[0]![0].id).toBe("a");
    expect(probe.mock.calls[0]![1]).toEqual({
      workspaceId: version.workspaceId,
      versionId: version.id,
    });
    expect(reports).toEqual([
      {
        outcome: "passed",
        attempts: 1,
        deploymentId: "a",
        durationMs: 250,
        modelId: version.baseModelId,
        workspaceId: version.workspaceId,
        versionId: version.id,
      },
    ]);
  });

  it("probes up to the target limit and treats a thrown probe as an allocation failure", async () => {
    const probe = vi.fn<AdapterProbe>(async () => {
      throw new Error("socket closed");
    });
    const { qualify, reports } = qualifier(
      [target("a"), target("b"), target("c"), target("d")],
      probe,
      3,
    );

    await expect(qualify(version)).rejects.toMatchObject({
      code: "unavailable",
    });

    expect(probe).toHaveBeenCalledTimes(3);
    expect(reports).toMatchObject([
      {
        outcome: "failed",
        attempts: 3,
        deploymentId: "c",
        reason: "probe_error",
      },
    ]);
  });

  it("rejects when any allocation refuses the adapter, even if another passes", async () => {
    const probe = vi
      .fn<AdapterProbe>()
      .mockResolvedValueOnce({
        ok: false,
        rejected: true,
        reason: "invalid_adapter",
      })
      .mockResolvedValueOnce({ ok: true });
    const { qualify, reports } = qualifier([target("a"), target("b")], probe);

    await expect(qualify(version)).rejects.toMatchObject({ code: "conflict" });
    expect(probe).toHaveBeenCalledTimes(2);
    expect(reports).toMatchObject([
      {
        outcome: "rejected",
        attempts: 2,
        deploymentId: "a",
        reason: "invalid_adapter",
      },
    ]);
  });

  it("reports no capacity when no allocation serves the revision", async () => {
    const probe = vi.fn<AdapterProbe>();
    const { qualify, reports } = qualifier(
      [target("a", { lora_enabled: false })],
      probe,
    );

    await expect(qualify(version)).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(probe).not.toHaveBeenCalled();
    expect(reports).toMatchObject([{ outcome: "no_capacity", attempts: 0 }]);
  });
});

const cartridgeVersion = {
  ...version,
  adapter: {
    format: "cartridge",
    artifact_uri: "s3://bucket/cartridges/x/cartridge.safetensors",
    sha256: "a".repeat(64),
    size_bytes: 1024,
    num_tokens: 4,
    hidden_size: 8,
    placement: "system_prompt_start",
    separator: "\n\n",
    has_slot_token_ids: true,
    validated_base_model_revision: "training",
  },
} as TaskVersionRecord;

describe("cartridge qualification", () => {
  it("serves cartridges only from cartridge-enabled releases", () => {
    expect(servesAdapter(release(), "training", "cartridge")).toBe(false);
    expect(
      servesAdapter(
        release({ cartridge_enabled: false }),
        "training",
        "cartridge",
      ),
    ).toBe(false);
    expect(
      servesAdapter(
        release({ cartridge_enabled: true }),
        "training",
        "cartridge",
      ),
    ).toBe(true);
    expect(
      servesAdapter(
        release({ cartridge_enabled: true, lora_enabled: false }),
        "training",
        "cartridge",
      ),
    ).toBe(false);
  });

  it("probes only cartridge-enabled allocations", async () => {
    const probe = vi.fn<AdapterProbe>(async () => ({ ok: true }));
    const { qualify } = qualifier(
      [target("lora"), target("cartridge", { cartridge_enabled: true })],
      probe,
    );

    await qualify(cartridgeVersion);

    expect(probe.mock.calls.map(([target]) => target.id)).toEqual([
      "cartridge",
    ]);
  });

  it("refuses promotion with a clear message when no deployment serves cartridges", async () => {
    const probe = vi.fn<AdapterProbe>();
    const { qualify, reports } = qualifier([target("lora")], probe);

    await expect(qualify(cartridgeVersion)).rejects.toMatchObject({
      code: "unavailable",
      message:
        "No deployment of this base model serves cartridges right now. The version was not promoted.",
    });
    expect(probe).not.toHaveBeenCalled();
    expect(reports).toMatchObject([{ outcome: "no_capacity" }]);
  });

  it("rejects a cartridge whose canary showed no effect", async () => {
    const probe = vi.fn<AdapterProbe>(async () => ({
      ok: false,
      rejected: true,
      reason: "cartridge_not_applied",
    }));
    const { qualify, reports } = qualifier(
      [target("a", { cartridge_enabled: true })],
      probe,
    );

    await expect(qualify(cartridgeVersion)).rejects.toMatchObject({
      code: "conflict",
    });
    expect(reports).toMatchObject([
      { outcome: "rejected", reason: "cartridge_not_applied" },
    ]);
  });
});
