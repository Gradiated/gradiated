import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  emptyPlaygroundSlot,
  ReplyCard,
  TargetSlotCard,
  TokenInspector,
} from "@/components/training/playground-views";
import {
  buildMessages,
  buildPythonSnippet,
  canShareWarmSession,
  clampPlaygroundMaxTokens,
  decodeSampleTokens,
  decodeTensor,
  formatPlaygroundTargetLabel,
  isHotSwappedTarget,
  isTrainerPending,
  isTrainerReadyForSample,
  resolveSampleOp,
  resolveTargetBaseModel,
  resolveTurnTargetLabel,
  runSharedCompareTurn,
  splitThinking,
  submitSampleWithResync,
  targetWeights,
  uploadAttachment,
  validateAttachment,
  waitForTrainerReady,
  type ChatTurn,
  type PlaygroundSession,
  type SlotReply,
} from "@/lib/grad/playground";
import {
  fetchExternalSampleResult,
  safeHttpUrl,
  streamSampleOp,
} from "@/lib/grad/trainer-stream";
import type { TrainerOp, TrainerSample } from "@/lib/grad/types";
import { artifact, baseModels, readyTrainer } from "@/stories/grad-fixtures";

const encodeInt32 = (values: number[]): string => {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setInt32(i * 4, v, true));
  return Buffer.from(buf).toString("base64");
};

const encodeFloat32 = (values: number[]): string => {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return Buffer.from(buf).toString("base64");
};

const sampleOp = (patch: Partial<TrainerOp> = {}): TrainerOp => ({
  id: "op_sample_1",
  trainerId: readyTrainer.id,
  seq: 1,
  lane: "train",
  snapshotSeq: null,
  requestKey: null,
  type: "sample",
  status: "running",
  resultUrl: null,
  error: null,
  usage: { tokens: 12, costUsd: 0.001, sampledTokens: 2 },
  computeMs: 42,
  createdAt: "2026-11-26T12:00:00Z",
  startedAt: "2026-11-26T12:00:00Z",
  finishedAt: null,
  ...patch,
});

const sseResponse = (chunks: string[]) => {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
};

const mockSession = (
  overrides: Partial<PlaygroundSession["api"]> = {},
  fetchImpl: typeof fetch = vi.fn(),
): PlaygroundSession => ({
  baseURL: "https://grad.example.com",
  fetch: fetchImpl,
  api: {
    getTrainer: vi.fn().mockResolvedValue(readyTrainer),
    getTrainerOp: vi.fn().mockResolvedValue(sampleOp({ status: "done" })),
    trainerSample: vi.fn().mockResolvedValue(sampleOp()),
    uploadMedia: vi.fn().mockResolvedValue({
      id: "med_123",
      kind: "image",
      mime: "image/png",
      sizeBytes: 16,
      sha256: "a".repeat(64),
      createdAt: "2026-11-26T12:00:00Z",
    }),
    ...overrides,
  },
});

describe("Playground SSE streaming, polling fallback, and resync", () => {
  it("streams Valkey stream-id deltas, deduplicates repeats, and returns done op", async () => {
    const doneWire = {
      id: "op_sample_1",
      trainer_id: readyTrainer.id,
      seq: 1,
      lane: "train",
      snapshot_seq: null,
      request_key: null,
      type: "sample",
      status: "done",
      result_url: null,
      error: null,
      usage: { tokens: 12, cost_usd: 0.001, sampled_tokens: 2 },
      compute_ms: 40,
      created_at: "2026-11-26T12:00:00Z",
      started_at: "2026-11-26T12:00:00Z",
      finished_at: "2026-11-26T12:00:01Z",
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      sseResponse([
        `id: 1700000000000-0\nevent: delta\ndata: {"index":0,"delta_text":"Hel","delta_tokens":[1]}\n\n`,
        // duplicate stream id must be ignored
        `id: 1700000000000-0\nevent: delta\ndata: {"index":0,"delta_text":"DUP","delta_tokens":[1]}\n\n`,
        `id: 1700000000000-1\nevent: delta\ndata: {"index":0,"delta_text":"lo!","delta_tokens":[2]}\n\n`,
        `event: done\ndata: ${JSON.stringify(doneWire)}\n\n`,
      ]),
    );

    const deltas: string[] = [];
    const outcome = await streamSampleOp(
      { baseURL: "https://grad.example.com", fetch: fetchMock },
      readyTrainer.id,
      "op_sample_1",
      (d) => deltas.push(d.deltaText),
    );

    expect(deltas).toEqual(["Hel", "lo!"]);
    expect(outcome.kind).toBe("done");
    if (outcome.kind === "done") {
      expect(outcome.op.status).toBe("done");
      expect(outcome.op.usage.sampledTokens).toBe(2);
    }
  });

  it("falls back to long-poll getTrainerOp when SSE returns 503", async () => {
    const finalSample: TrainerSample = {
      tokens: { dtype: "int32", b64: encodeInt32([10, 20]) },
      logprobs: { dtype: "float32", b64: encodeFloat32([-0.1, -0.2]) },
      text: "Hello world",
      finishReason: "stop",
      message: { role: "assistant", content: "Hello world" },
      parsed: true,
    };

    const session = mockSession(
      {
        getTrainerOp: vi.fn().mockResolvedValue(
          sampleOp({
            status: "done",
            result: {
              type: "sample",
              results: [
                {
                  promptTokens: { dtype: "int32", b64: encodeInt32([1]) },
                  reset: false,
                  samples: [finalSample],
                },
              ],
            },
          }),
        ),
      },
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 503 })),
    );

    const updates: SlotReply[] = [];
    const res = await resolveSampleOp({
      session,
      trainerId: readyTrainer.id,
      initialOp: sampleOp({ status: "running" }),
      onReply: (updater) => {
        const next =
          typeof updater === "function" ? updater(updates.at(-1)) : updater;
        updates.push(next);
      },
    });

    expect(session.api.getTrainerOp).toHaveBeenCalledWith(
      readyTrainer.id,
      "op_sample_1",
      { wait: 20 },
      undefined,
    );
    expect(res.tokenCount).toBe(2);
    expect(updates.at(-1)?.content).toBe("Hello world");
    expect(updates.at(-1)?.tokens).toHaveLength(2);
  });

  it("clamps maxTokens for small contexts and retries once on 409 seq_conflict", async () => {
    expect(clampPlaygroundMaxTokens(1024, 512)).toBe(256);
    expect(clampPlaygroundMaxTokens(256, 512)).toBe(256);
    expect(clampPlaygroundMaxTokens(20_000, null)).toBe(8192);

    const conflictErr = Object.assign(new Error("seq conflict"), {
      status: 409,
      code: "seq_conflict",
    });
    const trainerSampleMock = vi
      .fn()
      .mockRejectedValueOnce(conflictErr)
      .mockResolvedValueOnce(sampleOp({ seq: 7 }));
    const getTrainerMock = vi
      .fn()
      .mockResolvedValue({ ...readyTrainer, nextSeq: 7 });

    const session = mockSession({
      trainerSample: trainerSampleMock,
      getTrainer: getTrainerMock,
    });

    let seq = 3;
    const op = await submitSampleWithResync({
      session,
      trainer: { id: readyTrainer.id, maxSeqLen: 512 },
      messages: [{ role: "user", content: "Hi" }],
      maxTokens: 1024,
      temperature: 0.7,
      topP: 0.95,
      weights: "artifact:support-dpo@2026-11-24-1",
      getSeq: () => seq,
      setSeq: (n) => {
        seq = n;
      },
    });

    expect(op.seq).toBe(7);
    expect(seq).toBe(8);
    expect(trainerSampleMock).toHaveBeenCalledTimes(2);
    expect(trainerSampleMock.mock.calls[0]?.[1]).toMatchObject({
      seq: 3,
      maxTokens: 256,
      weights: "artifact:support-dpo@2026-11-24-1",
    });
    expect(trainerSampleMock.mock.calls[1]?.[1]).toMatchObject({ seq: 7 });
  });

  it("validates external sample result URLs and decodes snake_case JSON", async () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("https://s3.example.com/res.json")).toBe(
      "https://s3.example.com/res.json",
    );

    const fetchExt = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: "sample",
          results: [
            {
              prompt_tokens: { dtype: "int32", b64: "" },
              reset: false,
              samples: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const decoded = await fetchExternalSampleResult(
      "https://s3.example.com/res.json",
      undefined,
      fetchExt,
    );
    expect(decoded?.type).toBe("sample");
    expect(decoded?.results[0]?.promptTokens).toBeDefined();
  });
});

describe("Playground warm LoRA hot-swap, single-GPU Compare A/B, multimodal, and logprobs", () => {
  it("computes hot-swap weights and shares one GPU session when A and B share a base model", async () => {
    const ckpts = [
      {
        id: "ckpt_1",
        label: "ckpt_1",
        source: "trainer" as const,
        model: "qwen3-8b",
      },
    ];
    expect(targetWeights({ kind: "model", id: "qwen3-8b" })).toBe("base");
    expect(targetWeights({ kind: "artifact", id: artifact.id })).toBe(
      `artifact:${artifact.id}`,
    );
    expect(targetWeights({ kind: "checkpoint", id: "ckpt_1" })).toBe(
      "checkpoint:ckpt_1",
    );

    expect(
      resolveTargetBaseModel(
        { kind: "artifact", id: artifact.id },
        [artifact],
        ckpts,
      ),
    ).toBe("qwen3-8b");

    expect(
      isHotSwappedTarget({ kind: "artifact", id: artifact.id }, readyTrainer),
    ).toBe(true);

    expect(
      canShareWarmSession(
        true,
        { kind: "artifact", id: artifact.id },
        { kind: "model", id: "qwen3-8b" },
        [artifact],
        ckpts,
        readyTrainer,
      ),
    ).toBe(true);

    const order: string[] = [];
    await runSharedCompareTurn({
      targets: {
        A: { kind: "artifact", id: artifact.id },
        B: { kind: "model", id: "qwen3-8b" },
      },
      submitSlot: async (slotKey, weights) => {
        order.push(`submit:${slotKey}:${weights}`);
        return sampleOp({ id: `op_${slotKey}`, seq: slotKey === "A" ? 1 : 2 });
      },
      resolveSlot: async (slotKey, op) => {
        order.push(`resolve:${slotKey}:${op.id}`);
        return { op, tokenCount: 5 };
      },
      onSubmitError: () => {},
    });

    expect(order.slice(0, 2)).toEqual([
      `submit:A:artifact:${artifact.id}`,
      "submit:B:base",
    ]);
  });

  it("validates and uploads multimodal attachments via POST /v1/media with fallback on 501", async () => {
    expect(
      validateAttachment({ name: "photo.png", type: "image/png", size: 1024 }),
    ).toEqual({ ok: true, kind: "image", mime: "image/png" });
    expect(
      validateAttachment({ name: "clip.wav", type: "audio/wav", size: 2048 }),
    ).toEqual({ ok: true, kind: "audio", mime: "audio/wav" });
    expect(
      validateAttachment({
        name: "doc.pdf",
        type: "application/pdf",
        size: 100,
      }).ok,
    ).toBe(false);

    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "pic.png", {
      type: "image/png",
    });

    const session = mockSession();
    const uploaded = await uploadAttachment(session, pngFile);
    expect(uploaded.mediaId).toBe("med_123");
    expect(uploaded.part).toEqual({
      type: "image_url",
      image_url: { url: "grad://media/med_123" },
    });

    const fallbackSession = mockSession({
      uploadMedia: vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error("unavailable"), { status: 501 }),
        ),
    });
    const inline = await uploadAttachment(fallbackSession, pngFile);
    expect(inline.mediaId).toBeUndefined();
    expect(
      (inline.part.image_url as { url: string }).url.startsWith(
        "data:image/png;base64,",
      ),
    ).toBe(true);
  });

  it("decodes tensors, token logprobs, thinking blocks, messages, and Python snippets", () => {
    const intArr = decodeTensor({
      dtype: "int32",
      b64: encodeInt32([42, 99]),
    });
    expect([...intArr]).toEqual([42, 99]);

    const tokens = decodeSampleTokens({
      tokens: { dtype: "int32", b64: encodeInt32([10, 20]) },
      logprobs: { dtype: "float32", b64: encodeFloat32([-0.05, -0.7]) },
      topLogprobs: [
        [
          { tokenId: 10, logprob: -0.05 },
          { tokenId: 11, logprob: -2.5 },
        ],
      ],
      text: "Hello world",
      finishReason: "stop",
      message: { role: "assistant", content: "Hello world" },
      parsed: true,
    });
    expect(tokens).toHaveLength(2);
    // Without exact server tokenTexts, never fabricate text boundaries from sample.text.
    expect(tokens[0]).toMatchObject({
      index: 0,
      tokenId: 10,
      text: "#10",
      hasText: false,
    });
    expect(tokens[1]).toMatchObject({
      index: 1,
      tokenId: 20,
      text: "#20",
      hasText: false,
    });
    expect(tokens[0]?.topLogprobs).toHaveLength(2);
    expect(tokens[0]?.topLogprobs[0]?.text).toBeUndefined();

    const exactTokens = decodeSampleTokens({
      tokens: { dtype: "int32", b64: encodeInt32([10, 20]) },
      logprobs: { dtype: "float32", b64: encodeFloat32([-0.05, -0.7]) },
      topLogprobs: [[{ tokenId: 10, logprob: -0.05 }]],
      tokenTexts: ["Hello", " world"],
      text: "Hello world",
      finishReason: "stop",
      message: { role: "assistant", content: "Hello world" },
      parsed: true,
    } as TrainerSample);
    expect(exactTokens[0]).toMatchObject({ text: "Hello", hasText: true });
    expect(exactTokens[0]?.topLogprobs[0]?.text).toBe("Hello");
    expect(exactTokens[1]).toMatchObject({ text: " world", hasText: true });

    expect(splitThinking("<think>step 1</think>Answer")).toEqual({
      thinking: "step 1",
      answer: "Answer",
    });

    const turns: ChatTurn[] = [
      {
        id: "t1",
        userText: "Hi",
        attachments: [],
        userContent: "Hi",
        replies: {
          A: {
            loading: false,
            content: "Hello!",
            thinking: null,
            tokens,
            sampledTokens: 2,
          },
        },
      },
    ];
    expect(buildMessages("Be brief.", turns, "A", "Next?")).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello!" },
      { role: "user", content: "Next?" },
    ]);

    const py = buildPythonSnippet({
      target: { kind: "artifact", id: artifact.id },
      baseModel: "qwen3-8b",
      hotSwapWeights: `artifact:${artifact.id}`,
      systemPrompt: "Be concise.",
      turns,
      draft: "Explain LoRA",
      temperature: 0.7,
      topP: 0.95,
      topK: "40",
      maxTokens: 512,
      topLogprobs: 5,
      maxCostUsd: 1,
      idleTimeoutS: 300,
    });
    expect(py).toContain('client.open_sampler("qwen3-8b"');
    expect(py).toContain(`weights="artifact:${artifact.id}"`);
    expect(py).toContain("top_logprobs=5");
    expect(py).not.toContain("Bearer");
  });

  it("renders TargetSlotCard (linking to /training/trainers/$trainerId) and ReplyCard", () => {
    const slotHtml = renderToStaticMarkup(
      createElement(TargetSlotCard, {
        slotKey: "A",
        title: "Target",
        state: {
          ...emptyPlaygroundSlot({ kind: "artifact", id: artifact.id }),
          trainer: readyTrainer,
        },
        hotSwapped: true,
        activeWeights: `artifact:${artifact.id}`,
        loadingTargets: false,
        models: baseModels,
        artifacts: [artifact],
        checkpoints: [],
        onChangeTarget: () => {},
        onStart: () => {},
        onClose: () => {},
        onConfirmSwitch: () => {},
        onCancelSwitch: () => {},
      }),
    );
    expect(slotHtml).toContain("Warm hot-swap");
    expect(slotHtml).toContain(`/training/trainers/${readyTrainer.id}`);

    const replyHtml = renderToStaticMarkup(
      createElement(ReplyCard, {
        label: "Slot A",
        targetSummary: `artifact: ${artifact.id}`,
        reply: {
          loading: false,
          content: "42",
          thinking: "compute 6 * 7",
          finishReason: "stop",
          sampledTokens: 4,
          computeMs: 95,
          tokens: [
            {
              index: 0,
              tokenId: 42,
              text: "#42",
              hasText: false,
              logprob: -0.02,
              prob: 0.98,
              topLogprobs: [],
            },
          ],
        },
      }),
    );
    expect(replyHtml).toContain("42");
    expect(replyHtml).toContain("Reasoning");
    expect(replyHtml).toContain("Inspect logprobs");

    const inspectorHtml = renderToStaticMarkup(
      createElement(TokenInspector, {
        tokens: [
          {
            index: 0,
            tokenId: 42,
            text: "#42",
            hasText: false,
            logprob: -0.02,
            prob: 0.98,
            topLogprobs: [],
          },
        ],
      }),
    );
    expect(inspectorHtml).toContain("#42");
    expect(inspectorHtml).toContain("Showing exact token IDs and logprobs");
  });

  it("preserves each turn's snapshotted target label even after the active slot switches targets", () => {
    const turn: ChatTurn = {
      id: "turn_1",
      userText: "Hi",
      attachments: [],
      userContent: "Hi",
      targetLabels: {
        A: formatPlaygroundTargetLabel({ kind: "model", id: "qwen3-8b" }),
        B: formatPlaygroundTargetLabel({ kind: "artifact", id: artifact.id }),
      },
      replies: {},
    };

    const switchedA = { kind: "checkpoint" as const, id: "ckpt_later" };
    const switchedB = { kind: "model" as const, id: "llama3-70b" };
    expect(resolveTurnTargetLabel(turn, "A", switchedA)).toBe(
      "model: qwen3-8b",
    );
    expect(resolveTurnTargetLabel(turn, "B", switchedB)).toBe(
      `artifact: ${artifact.id}`,
    );

    const legacyTurn: ChatTurn = {
      id: "turn_legacy",
      userText: "Hi",
      attachments: [],
      userContent: "Hi",
      replies: {},
    };
    expect(resolveTurnTargetLabel(legacyTurn, "A", switchedA)).toBe(
      "checkpoint: ckpt_later",
    );
  });

  it("waitForTrainerReady keeps polling past 300 iterations until ready, respects abort, and throws on timeout instead of returning queued", async () => {
    expect(isTrainerPending({ ...readyTrainer, status: "queued" })).toBe(true);
    expect(isTrainerPending({ ...readyTrainer, status: "loading" })).toBe(true);
    expect(isTrainerPending({ ...readyTrainer, status: "ready" })).toBe(false);
    expect(isTrainerReadyForSample({ ...readyTrainer, status: "ready" })).toBe(
      true,
    );
    expect(isTrainerReadyForSample({ ...readyTrainer, status: "parked" })).toBe(
      true,
    );
    expect(isTrainerReadyForSample({ ...readyTrainer, status: "queued" })).toBe(
      false,
    );
    expect(
      isTrainerReadyForSample({ ...readyTrainer, status: "loading" }),
    ).toBe(false);

    // 1. Long queue (> 300 polls, e.g. 350 polls = 140s) eventually transitions queued -> loading -> ready
    let nowMs = 0;
    let pollCount = 0;
    const updates: string[] = [];
    const queuedInitial = { ...readyTrainer, status: "queued" as const };
    const result = await waitForTrainerReady({
      initial: queuedInitial,
      pollMs: 400,
      now: () => nowMs,
      sleep: async (ms) => {
        nowMs += ms;
      },
      getTrainer: async () => {
        pollCount += 1;
        if (pollCount < 320) return { ...readyTrainer, status: "queued" };
        if (pollCount < 350) return { ...readyTrainer, status: "loading" };
        return { ...readyTrainer, status: "ready", nextSeq: 7 };
      },
      onUpdate: (t) => updates.push(t.status),
    });
    expect(pollCount).toBe(350);
    expect(result?.status).toBe("ready");
    expect(result?.nextSeq).toBe(7);
    expect(updates.at(-1)).toBe("ready");

    // 2. Abort signal cancels cleanly and returns null (never returns queued trainer)
    const ctrl = new AbortController();
    let abortPolls = 0;
    const abortedResult = await waitForTrainerReady({
      initial: queuedInitial,
      pollMs: 400,
      signal: ctrl.signal,
      sleep: async () => {
        abortPolls += 1;
        if (abortPolls === 2) ctrl.abort();
      },
      getTrainer: async () => ({ ...readyTrainer, status: "queued" }),
    });
    expect(abortedResult).toBeNull();
    expect(abortPolls).toBe(2);

    // 3. Exhausting maxWaitMs while still queued/loading throws a clear timeout error
    let timeoutNow = 0;
    await expect(
      waitForTrainerReady({
        initial: queuedInitial,
        pollMs: 400,
        maxWaitMs: 1_000,
        now: () => timeoutNow,
        sleep: async (ms) => {
          timeoutNow += ms;
        },
        getTrainer: async () => ({ ...readyTrainer, status: "loading" }),
      }),
    ).rejects.toThrow(/Timed out waiting for GPU allocation.*loading/);
  });
});
