import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  SnapshotStatusBadge,
  TrainerOpStatusBadge,
  TrainerStatusBadge,
} from "@/components/training/status-badge";
import {
  TrainerOpsTable,
  TrainerSnapshotsCard,
  TrainersTable,
} from "@/components/training/trainer-views";
import { authorizedFetch } from "@/lib/grad/authorized-fetch";
import { GRAD_KEY, gradKeys, isGradKey } from "@/lib/grad/config";
import { isCheckpointExpiredError } from "@/lib/grad/errors";
import {
  closeTrainer,
  createTrainer,
  getTrainer,
  GradHttpError,
  isSeqConflictError,
  listArtifacts,
  listTrainerOps,
  listTrainers,
  listTrainerSnapshots,
  releaseTrainerSnapshot,
  updateCheckpoint,
  type GradApiSession,
} from "@/lib/grad/trainer-api";
import type { TrainerOp } from "@/lib/grad/trainer-types";
import {
  adapterLabel,
  busyFraction,
  formatComputeMs,
  formatSecs,
  formatTtl,
  isBusyTrainer,
  isEndedTrainer,
  opOutcome,
  parseCustomTtl,
  trainerStatusNote,
  validateMetadataJson,
} from "@/lib/grad/trainers";
import {
  closedTrainer,
  readyTrainer,
  sampleTrainer,
  trainerOps,
  trainers,
  trainerSnapshots,
} from "@/stories/grad-fixtures";

const API = "https://api.gradiated.test";

const mockSession = (
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) => {
  const requests: Array<{
    url: string;
    method: string;
    authorization: string | null;
    body: unknown;
  }> = [];

  const rawFetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    const rawBody = typeof init?.body === "string" ? init.body : undefined;
    requests.push({
      url,
      method: init?.method ?? "GET",
      authorization: headers.get("Authorization"),
      body: rawBody ? (JSON.parse(rawBody) as unknown) : undefined,
    });
    return handler(url, init);
  };

  const session: GradApiSession = {
    baseURL: API,
    fetch: authorizedFetch({
      apiOrigin: API,
      token: async () => "test-training-jwt",
      fetch: rawFetch,
    }),
  };

  return { session, requests };
};

describe("trainer API client", () => {
  it("lists, gets, creates, and closes trainers with snake_case wire codec", async () => {
    const { session, requests } = mockSession((url, init) => {
      if (url.includes("/v1/trainers?") && (init?.method ?? "GET") === "GET") {
        return Response.json({
          data: [
            {
              id: "trn_1",
              name: "loop-a",
              model: "qwen3-8b",
              modalities: ["text"],
              mode: "train",
              adapter: { kind: "lora", rank: 16, alpha: 32 },
              status: "ready",
              step: 10,
              next_seq: 21,
              pending_ops: 0,
              closing: false,
              max_snapshots: 4,
              snapshot_ttl_s: 900,
              sample_queue: { queued: 0, running: 0 },
              utilization: { train_s: 12, sample_s: 3, ready_s: 30 },
              usage: { tokens: 1000, cost_usd: 0.002, sampled_tokens: 200 },
              max_cost_usd: 5,
              reserved_cost_usd: 0,
              price_per_million_tokens: 2,
              calibrated_lrs: { sft: 0.0002, grpo_v2: 0.00005 },
              idle_timeout_s: 300,
              max_seq_len: 8192,
              tokenizer: null,
              template_revision: null,
              stop_token_ids: null,
              queue_message: null,
              from_artifact: null,
              from_checkpoint: null,
              last_checkpoint: "ckpt_1",
              error: null,
              created_at: "2026-11-26T10:00:00Z",
              closed_at: null,
            },
          ],
          next_cursor: "cur_2",
        });
      }
      if (url.endsWith("/v1/trainers") && init?.method === "POST") {
        return Response.json({
          id: "trn_sample_1",
          name: "playground-a",
          model: "qwen3-8b",
          mode: "sample",
          status: "queued",
          next_seq: 1,
          max_seq_len: 512,
        });
      }
      if (url.endsWith("/v1/trainers/trn_1/close")) {
        return Response.json({ id: "trn_1", status: "closed", closing: false });
      }
      return Response.json({ id: "trn_1", next_seq: 22, status: "ready" });
    });

    const page = await listTrainers(session, { limit: 25, q: "loop" });
    expect(requests[0]).toMatchObject({
      url: `${API}/v1/trainers?limit=25&q=loop`,
      authorization: "Bearer test-training-jwt",
    });
    expect(page.nextCursor).toBe("cur_2");
    expect(page.data[0]).toMatchObject({
      id: "trn_1",
      nextSeq: 21,
      lastCheckpoint: "ckpt_1",
      utilization: { trainS: 12, sampleS: 3, readyS: 30 },
      usage: { tokens: 1000, costUsd: 0.002, sampledTokens: 200 },
      // Map keys inside calibrated_lrs must not be camelCased.
      calibratedLrs: { sft: 0.0002, grpo_v2: 0.00005 },
    });

    const created = await createTrainer(session, {
      mode: "sample",
      fromCheckpoint: "ckpt_1",
      maxCostUsd: 1.5,
      idleTimeoutS: 300,
    });
    expect(requests[1]?.body).toEqual({
      mode: "sample",
      from_checkpoint: "ckpt_1",
      max_cost_usd: 1.5,
      idle_timeout_s: 300,
    });
    expect(created.maxSeqLen).toBe(512);

    const fetched = await getTrainer(session, "trn_1");
    expect(fetched.nextSeq).toBe(22);

    const closed = await closeTrainer(session, "trn_1", { abort: true });
    expect(requests[3]?.body).toEqual({ abort: true });
    expect(closed.status).toBe("closed");
  });

  it("lists ops/snapshots, releases snapshots, lists artifacts, and patches checkpoints preserving metadata keys", async () => {
    const { session, requests } = mockSession((url, init) => {
      if (url.includes("/ops")) {
        return Response.json({ data: [], next_cursor: null });
      }
      if (url.endsWith("/snapshots")) {
        return Response.json({
          data: [
            {
              trainer_id: "trn_1",
              seq: 10,
              step: 5,
              status: "live",
              created_at: "2026-11-26T10:00:00Z",
              last_sample_at: null,
              released_at: null,
            },
          ],
        });
      }
      if (url.endsWith("/snapshots/10") && init?.method === "DELETE") {
        return Response.json({
          trainer_id: "trn_1",
          seq: 10,
          step: 5,
          status: "released",
        });
      }
      if (url.includes("/v1/artifacts")) {
        return Response.json({
          data: [
            {
              id: "support-dpo@2026-11-24-1",
              base_model: "qwen3-8b",
              format: "peft_lora",
            },
          ],
          next_cursor: null,
        });
      }
      return Response.json({
        id: "ckpt_1",
        expires_at: null,
        metadata: { eval_tag: "best_run" },
      });
    });

    await listTrainerOps(session, "trn_1", { limit: 20 });
    const snaps = await listTrainerSnapshots(session, "trn_1");
    expect(snaps.data[0]?.trainerId).toBe("trn_1");

    const released = await releaseTrainerSnapshot(session, "trn_1", 10);
    expect(released.status).toBe("released");

    const arts = await listArtifacts(session, { limit: 50 });
    expect(arts.data[0]).toMatchObject({
      id: "support-dpo@2026-11-24-1",
      baseModel: "qwen3-8b",
      format: "peft_lora",
    });

    const updated = await updateCheckpoint(session, "ckpt_1", {
      ttlS: null,
      metadata: { eval_tag: "best_run", camelKey: 1 },
    });
    expect(requests.at(-1)?.body).toEqual({
      ttl_s: null,
      metadata: { eval_tag: "best_run", camelKey: 1 },
    });
    expect(updated.metadata).toEqual({ eval_tag: "best_run" });
  });

  it("classifies 410 checkpoint_expired and 409 seq_conflict errors and keeps trainer keys under GRAD_KEY", async () => {
    const expired = new GradHttpError({
      status: 410,
      code: "checkpoint_expired",
      detail: "Checkpoint expired",
    });
    const conflict = new GradHttpError({
      status: 409,
      code: "seq_conflict",
      detail: "Expected seq 5",
    });

    expect(isCheckpointExpiredError(expired)).toBe(true);
    expect(isSeqConflictError(conflict)).toBe(true);
    expect(isSeqConflictError(expired)).toBe(false);

    expect(isGradKey(gradKeys.trainers("ws-1"))).toBe(true);
    expect(isGradKey(gradKeys.trainer("ws-1", "trn_1"))).toBe(true);
    expect(isGradKey(gradKeys.trainerOps("ws-1", "trn_1"))).toBe(true);
    expect(isGradKey(gradKeys.trainerSnapshots("ws-1", "trn_1"))).toBe(true);
    expect(isGradKey(gradKeys.artifacts("ws-1"))).toBe(true);
    expect(GRAD_KEY[0]).toBe("grad");
  });
});

describe("trainer domain helpers", () => {
  it("computes busy/ended state, GPU busy fraction, durations, and adapter labels", () => {
    expect(isEndedTrainer(closedTrainer)).toBe(true);
    expect(isEndedTrainer(readyTrainer)).toBe(false);
    expect(isBusyTrainer(readyTrainer)).toBe(true);
    expect(isBusyTrainer(sampleTrainer)).toBe(false);

    expect(busyFraction({ trainS: 15, sampleS: 5, readyS: 40 })).toBe(0.5);
    expect(busyFraction({ trainS: 50, sampleS: 50, readyS: 40 })).toBe(1);
    expect(busyFraction({ trainS: 0, sampleS: 0, readyS: 0 })).toBeNull();

    expect(formatSecs(0)).toBe("0s");
    expect(formatSecs(3.46)).toBe("3.5s");
    expect(formatSecs(125)).toBe("2m 5s");
    expect(formatComputeMs(420)).toBe("420ms");
    expect(formatComputeMs(1820)).toBe("1.82s");
    expect(formatTtl(300)).toBe("5 min");
    expect(formatTtl(45)).toBe("45 s");
    expect(adapterLabel(readyTrainer)).toBe("LoRA r32 α64");
    expect(trainerStatusNote(readyTrainer)).toBe("1 pending · 3 sample");
    expect(trainerStatusNote(sampleTrainer)).toBe("Idle, no GPU held");
  });

  it("summarizes op outcomes across op types, errors, and large result URLs", () => {
    const ops = trainerOps[readyTrainer.id] ?? [];
    expect(opOutcome(ops[0]!)).toContain("checkpoint ckpt_trn_ready_120");
    expect(opOutcome(ops[0]!)).toContain("1 metadata key");
    expect(opOutcome(ops[1]!)).toContain("step 120 · grad_norm 0.42");
    expect(opOutcome(ops[2]!)).toContain("loss 0.318");
    expect(opOutcome(ops[2]!)).toContain("kl 0.012");
    expect(opOutcome(ops[2]!)).toContain("clip 8%");

    const failedOp: TrainerOp = {
      ...ops[0]!,
      status: "failed",
      result: undefined,
      error: { code: "trainer_closed", message: "Aborted on close" },
    };
    expect(opOutcome(failedOp)).toBe("trainer_closed: Aborted on close");

    const largeOp: TrainerOp = {
      ...ops[0]!,
      status: "done",
      result: undefined,
      resultUrl: "https://storage.example.com/result.json",
    };
    expect(opOutcome(largeOp)).toBe("Large result (fetch with SDK)");
  });

  it("validates checkpoint metadata JSON and custom TTL bounds", () => {
    expect(validateMetadataJson('{"tag":"best"}')).toMatchObject({
      ok: true,
      value: { tag: "best" },
    });
    expect(validateMetadataJson("[1,2]").ok).toBe(false);
    expect(validateMetadataJson("{bad").ok).toBe(false);
    expect(
      validateMetadataJson(JSON.stringify({ big: "x".repeat(17_000) })).ok,
    ).toBe(false);

    expect(parseCustomTtl("300")).toEqual({ ok: true, seconds: 300 });
    expect(parseCustomTtl("299").ok).toBe(false);
    expect(parseCustomTtl("7776001").ok).toBe(false);
    expect(parseCustomTtl("300.5").ok).toBe(false);
  });
});

describe("trainer components", () => {
  it("renders TrainersTable with status, mode, model, step, and spend", () => {
    const html = renderToStaticMarkup(
      createElement(TrainersTable, { trainers, loading: false }),
    );

    expect(html).toContain("support-grpo-loop");
    expect(html).toContain("playground-a");
    expect(html).toContain("triage-sft-custom");
    expect(html).toContain("qwen3-8b");
    expect(html).toContain("LoRA r32 α64");
    expect(html).toContain("sample");
    expect(html).toContain("$9.60");
    expect(html).toContain("of $25.00");
  });

  it("renders TrainerSnapshotsCard and TrainerOpsTable with release, edit TTL, and playground actions", () => {
    const snapsHtml = renderToStaticMarkup(
      createElement(TrainerSnapshotsCard, {
        trainer: readyTrainer,
        snapshots: trainerSnapshots[readyTrainer.id] ?? [],
        loading: false,
        onRelease: () => {},
      }),
    );

    expect(snapsHtml).toContain("@240");
    expect(snapsHtml).toContain("Live");
    expect(snapsHtml).toContain("Release");
    expect(snapsHtml).toContain("1 active of 4 max");

    const opsHtml = renderToStaticMarkup(
      createElement(TrainerOpsTable, {
        ops: trainerOps[readyTrainer.id] ?? [],
        loading: false,
        onEditCheckpoint: () => {},
      }),
    );

    expect(opsHtml).toContain("save_state");
    expect(opsHtml).toContain("optim_step");
    expect(opsHtml).toContain("forward_backward");
    expect(opsHtml).toContain("Edit TTL");
    expect(opsHtml).toContain(
      "/training/playground?checkpoint=ckpt_trn_ready_120",
    );
    expect(opsHtml).toContain("1.82s");
  });

  it("renders status badges for trainers, ops, and snapshots", () => {
    expect(
      renderToStaticMarkup(
        createElement(TrainerStatusBadge, { status: "parked" }),
      ),
    ).toContain("Parked");
    expect(
      renderToStaticMarkup(
        createElement(TrainerOpStatusBadge, { status: "running" }),
      ),
    ).toContain("Running");
    expect(
      renderToStaticMarkup(
        createElement(SnapshotStatusBadge, { status: "live" }),
      ),
    ).toContain("Live");
  });
});
