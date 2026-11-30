import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  emptyPlaygroundSlot,
  ReplyCard,
  TargetSlotCard,
  TokenInspector,
} from "@/components/training/playground-views";
import { authorizedFetch } from "@/lib/grad/authorized-fetch";
import {
  buildMessages,
  buildPythonSnippet,
  canShareWarmSession,
  clampPlaygroundMaxTokens,
  decodeSampleTokens,
  isHotSwappedTarget,
  resolveSampleOp,
  resolveTargetBaseModel,
  runSharedCompareTurn,
  splitThinking,
  submitSampleWithResync,
  targetWeights,
  uploadAttachment,
  validateAttachment,
  type ChatTurn,
  type CheckpointOption,
  type SlotReply,
} from "@/lib/grad/playground";
import { streamSampleOp, type GradApiSession } from "@/lib/grad/trainer-api";
import type {
  SampleStreamDelta,
  Tensor,
  Trainer,
  TrainerOp,
  TrainerSample,
} from "@/lib/grad/trainer-types";
import {
  baseModels,
  playgroundArtifacts,
  readyTrainer,
} from "@/stories/grad-fixtures";

const API = "https://api.gradiated.test";

const encodeInt32 = (values: number[]): Tensor => {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setInt32(i * 4, v, true));
  const bytes = new Uint8Array(buf);
  return { dtype: "int32", b64: Buffer.from(bytes).toString("base64") };
};

const encodeFloat32 = (values: number[]): Tensor => {
  const buf = new ArrayBuffer(values.length * 4);
  const view = new DataView(buf);
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  const bytes = new Uint8Array(buf);
  return { dtype: "float32", b64: Buffer.from(bytes).toString("base64") };
};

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

const makeSession = (
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) => {
  const calls: Array<{
    url: string;
    method: string;
    authorization: string | null;
    accept: string | null;
    body: unknown;
  }> = [];

  const session: GradApiSession = {
    baseURL: API,
    fetch: authorizedFetch({
      apiOrigin: API,
      token: async () => "pg-jwt-token",
      fetch: async (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        const headers = new Headers(init?.headers);
        const rawBody = typeof init?.body === "string" ? init.body : undefined;
        calls.push({
          url,
          method: init?.method ?? "GET",
          authorization: headers.get("Authorization"),
          accept: headers.get("Accept"),
          body: rawBody ? (JSON.parse(rawBody) as unknown) : undefined,
        });
        return handler(url, init);
      },
    }),
  };

  return { session, calls };
};

const samplePayload = (text: string): TrainerSample => ({
  tokens: encodeInt32([101, 202]),
  logprobs: encodeFloat32([-0.1, -0.5]),
  topLogprobs: [
    [
      { tokenId: 101, logprob: -0.1, text: "Hello" },
      { tokenId: 102, logprob: -2.4, text: "Hi" },
    ],
    [{ tokenId: 202, logprob: -0.5, text: " world" }],
  ],
  tokenTexts: ["Hello", " world"],
  text,
  finishReason: "stop",
  message: { role: "assistant", content: text },
  parsed: true,
});

const checkpoints: CheckpointOption[] = [
  {
    id: "ckpt_qwen8b_1",
    label: "grpo · step 120 (qwen3-8b)",
    source: "trainer",
    model: "qwen3-8b",
  },
  {
    id: "ckpt_qwen17b_1",
    label: "sft · step 400 (qwen3-1.7b)",
    source: "run",
    model: "qwen3-1.7b",
  },
];

describe("clampPlaygroundMaxTokens", () => {
  it("clamps requested maxTokens for small-context trainers (512 ctx) so Turn 1 never fails", () => {
    expect(clampPlaygroundMaxTokens(512, 512)).toBe(256);
    expect(clampPlaygroundMaxTokens(1024, 512)).toBe(256);
    expect(clampPlaygroundMaxTokens(128, 512)).toBe(128);
    expect(clampPlaygroundMaxTokens(512, 8192)).toBe(512);
    expect(clampPlaygroundMaxTokens(20_000, null)).toBe(8192);
    expect(clampPlaygroundMaxTokens(0, 512)).toBe(1);
  });
});

describe("live SSE streaming, opaque Valkey/Redis Stream IDs, cancel, and polling fallback", () => {
  it("streams token deltas with Valkey/Redis Stream IDs and deduplicates replays", async () => {
    const doneOp = {
      id: "op_stream_1",
      trainer_id: "trn_1",
      seq: 1,
      lane: "train",
      snapshot_seq: null,
      request_key: null,
      type: "sample",
      status: "done",
      result: {
        type: "sample",
        results: [
          {
            prompt_tokens: encodeInt32([1]),
            reset: false,
            samples: [
              {
                tokens: encodeInt32([101, 202]),
                logprobs: encodeFloat32([-0.1, -0.5]),
                text: "Hello world",
                finish_reason: "stop",
                message: { role: "assistant", content: "Hello world" },
                parsed: true,
              },
            ],
          },
        ],
      },
      result_url: null,
      error: null,
      usage: { tokens: 12, cost_usd: 0.0001, sampled_tokens: 2 },
      compute_ms: 85,
      created_at: "2026-11-26T11:00:00Z",
      started_at: "2026-11-26T11:00:00Z",
      finished_at: "2026-11-26T11:00:01Z",
    };

    const { session, calls } = makeSession(() =>
      sseResponse([
        'id: 1712345678901-0\nevent: delta\ndata: {"index":0,"delta_text":"Hello","delta_tokens":[101],"delta_logprobs":[-0.1],"done":false}\n\n',
        // Replay of the exact same Valkey stream ID must be ignored.
        'id: 1712345678901-0\nevent: delta\ndata: {"index":0,"delta_text":"Hello","delta_tokens":[101],"delta_logprobs":[-0.1],"done":false}\n\n',
        // Older stream ID must also be ignored.
        'id: 1712345678900-9\nevent: delta\ndata: {"index":0,"delta_text":"OLD","delta_tokens":[999],"delta_logprobs":[-1],"done":false}\n\n',
        // Split across chunk boundary with CRLF.
        'id: 1712345678901-1\r\nevent: delta\r\ndata: {"index":0,"delta_text":" world",',
        '"delta_tokens":[202],"delta_logprobs":[-0.5],"done":true}\r\n\r\n',
        `id: 1712345678901-2\nevent: done\ndata: ${JSON.stringify(doneOp)}\n\n`,
      ]),
    );

    const deltas: SampleStreamDelta[] = [];
    const outcome = await streamSampleOp(
      session,
      "trn_1",
      "op_stream_1",
      (delta) => deltas.push(delta),
    );

    expect(calls[0]).toMatchObject({
      url: `${API}/v1/trainers/trn_1/ops/op_stream_1/stream`,
      authorization: "Bearer pg-jwt-token",
      accept: "text/event-stream",
    });
    expect(calls[0]?.url).not.toContain("token");
    expect(deltas.map((d) => d.deltaText)).toEqual(["Hello", " world"]);
    expect(deltas.map((d) => d.seq)).toEqual([1, 2]);
    expect(outcome.kind).toBe("done");
    if (outcome.kind === "done") {
      expect(outcome.op.id).toBe("op_stream_1");
      expect(outcome.op.computeMs).toBe(85);
    }
  });

  it("handles opaque non-numeric SSE IDs and falls back to op polling when SSE drops", async () => {
    let pollCount = 0;
    const { session, calls } = makeSession((url) => {
      if (url.endsWith("/stream")) {
        // Stream emits one opaque-ID delta and then closes prematurely without `done`.
        return sseResponse([
          'id: opaque-evt-a\nevent: delta\ndata: {"index":0,"delta_text":"Part","delta_tokens":[101],"delta_logprobs":[-0.1],"done":false}\n\n',
          'id: opaque-evt-a\nevent: delta\ndata: {"index":0,"delta_text":"DUP","delta_tokens":[101],"delta_logprobs":[-0.1],"done":false}\n\n',
        ]);
      }
      pollCount += 1;
      return Response.json({
        id: "op_poll_1",
        trainer_id: "trn_1",
        seq: 1,
        lane: "train",
        snapshot_seq: null,
        request_key: null,
        type: "sample",
        status: "done",
        result: {
          type: "sample",
          results: [
            {
              prompt_tokens: encodeInt32([1]),
              reset: false,
              samples: [
                {
                  tokens: encodeInt32([101, 202]),
                  logprobs: encodeFloat32([-0.1, -0.5]),
                  text: "<think>step 1</think>Part two",
                  finish_reason: "stop",
                  message: {
                    role: "assistant",
                    content: "<think>step 1</think>Part two",
                  },
                  parsed: true,
                },
              ],
            },
          ],
        },
        result_url: null,
        error: null,
        usage: { tokens: 10, cost_usd: 0.0001, sampled_tokens: 2 },
        compute_ms: 120,
        created_at: "2026-11-26T11:00:00Z",
        started_at: "2026-11-26T11:00:00Z",
        finished_at: "2026-11-26T11:00:01Z",
      });
    });

    let reply: SlotReply | undefined;
    const updates: SlotReply[] = [];
    const initialOp: TrainerOp = {
      id: "op_poll_1",
      trainerId: "trn_1",
      seq: 1,
      lane: "train",
      snapshotSeq: null,
      requestKey: null,
      type: "sample",
      status: "running",
      resultUrl: null,
      error: null,
      usage: { tokens: 0, costUsd: 0 },
      computeMs: null,
      createdAt: "2026-11-26T11:00:00Z",
      startedAt: null,
      finishedAt: null,
    };

    const resolved = await resolveSampleOp({
      session,
      trainerId: "trn_1",
      initialOp,
      onReply: (updater) => {
        reply = typeof updater === "function" ? updater(reply) : updater;
        updates.push(reply);
      },
    });

    expect(pollCount).toBe(1);
    expect(calls[1]?.url).toBe(
      `${API}/v1/trainers/trn_1/ops/op_poll_1?wait=20`,
    );
    expect(updates[0]).toMatchObject({
      streaming: true,
      content: "Part",
      sampledTokens: 1,
    });
    expect(reply).toMatchObject({
      loading: false,
      streaming: false,
      content: "Part two",
      thinking: "step 1",
      finishReason: "stop",
    });
    expect(reply?.tokens).toHaveLength(2);
    expect(resolved.tokenCount).toBe(2);
  });

  it("aborts cleanly on Stop/Cancel and marks partial streamed reply as stopped", async () => {
    const ctrl = new AbortController();
    const encoder = new TextEncoder();

    const { session } = makeSession(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'id: 1\nevent: delta\ndata: {"index":0,"delta_text":"Partial","delta_tokens":[101],"delta_logprobs":[-0.2],"done":false}\n\n',
                ),
              );
              setTimeout(() => ctrl.abort(), 10);
            },
          }),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        ),
    );

    let reply: SlotReply | undefined;
    const initialOp: TrainerOp = {
      id: "op_stop_1",
      trainerId: "trn_1",
      seq: 1,
      lane: "train",
      snapshotSeq: null,
      requestKey: null,
      type: "sample",
      status: "running",
      resultUrl: null,
      error: null,
      usage: { tokens: 0, costUsd: 0 },
      computeMs: null,
      createdAt: "2026-11-26T11:00:00Z",
      startedAt: null,
      finishedAt: null,
    };

    await resolveSampleOp({
      session,
      trainerId: "trn_1",
      initialOp,
      signal: ctrl.signal,
      onReply: (updater) => {
        reply = typeof updater === "function" ? updater(reply) : updater;
      },
    });

    expect(reply).toMatchObject({
      loading: false,
      streaming: false,
      stopped: true,
      content: "Partial",
    });
  });
});

describe("warm LoRA hot-swap and shared single-GPU Compare A/B", () => {
  it("computes wire weights and detects warm hot-swap vs shared single-GPU compare", () => {
    expect(targetWeights({ kind: "model", id: "qwen3-8b" })).toBe("base");
    expect(
      targetWeights({ kind: "artifact", id: "support-dpo@2026-11-24-1" }),
    ).toBe("artifact:support-dpo@2026-11-24-1");
    expect(targetWeights({ kind: "checkpoint", id: "ckpt_qwen8b_1" })).toBe(
      "checkpoint:ckpt_qwen8b_1",
    );

    const warmTrainer: Trainer = {
      ...readyTrainer,
      mode: "sample",
      status: "ready",
      model: "qwen3-8b",
      fromArtifact: "support-dpo@2026-11-24-1",
      fromCheckpoint: null,
    };

    expect(
      resolveTargetBaseModel(
        { kind: "artifact", id: "support-rl@2026-11-26-1" },
        playgroundArtifacts,
        checkpoints,
        warmTrainer,
      ),
    ).toBe("qwen3-8b");

    // Same artifact -> not hot-swapped; different artifact or base -> hot-swapped.
    expect(
      isHotSwappedTarget(
        { kind: "artifact", id: "support-dpo@2026-11-24-1" },
        warmTrainer,
      ),
    ).toBe(false);
    expect(
      isHotSwappedTarget(
        { kind: "artifact", id: "support-rl@2026-11-26-1" },
        warmTrainer,
      ),
    ).toBe(true);
    expect(
      isHotSwappedTarget({ kind: "model", id: "qwen3-8b" }, warmTrainer),
    ).toBe(true);

    // Compare A/B shares 1 warm GPU when both resolve to qwen3-8b.
    expect(
      canShareWarmSession(
        true,
        { kind: "model", id: "qwen3-8b" },
        { kind: "artifact", id: "support-dpo@2026-11-24-1" },
        playgroundArtifacts,
        checkpoints,
        warmTrainer,
      ),
    ).toBe(true);

    // Different base models cannot share a GPU session.
    expect(
      canShareWarmSession(
        true,
        { kind: "model", id: "qwen3-8b" },
        { kind: "checkpoint", id: "ckpt_qwen17b_1" },
        playgroundArtifacts,
        checkpoints,
        warmTrainer,
      ),
    ).toBe(false);
  });

  it("submits shared Compare A/B ops sequentially in seq order with distinct weights and resolves both concurrently", async () => {
    const order: string[] = [];
    const submittedWeights: Array<{
      slot: string;
      weights: string;
      seq: number;
    }> = [];
    let seq = 1;

    const settled = await runSharedCompareTurn({
      targets: {
        A: { kind: "model", id: "qwen3-8b" },
        B: { kind: "artifact", id: "support-dpo@2026-11-24-1" },
      },
      submitSlot: async (slotKey, weights) => {
        const currentSeq = seq++;
        order.push(`submit:${slotKey}:${currentSeq}`);
        submittedWeights.push({ slot: slotKey, weights, seq: currentSeq });
        return {
          id: `op_${slotKey}`,
          trainerId: "trn_shared",
          seq: currentSeq,
          lane: "train",
          snapshotSeq: null,
          requestKey: null,
          type: "sample",
          status: "done",
          resultUrl: null,
          error: null,
          usage: { tokens: 10, costUsd: 0.001 },
          computeMs: 50,
          createdAt: "2026-11-26T11:00:00Z",
          startedAt: null,
          finishedAt: null,
        };
      },
      resolveSlot: async (slotKey, op) => {
        order.push(`resolve:${slotKey}`);
        return { op, tokenCount: 5 };
      },
      onSubmitError: vi.fn(),
    });

    expect(submittedWeights).toEqual([
      { slot: "A", weights: "base", seq: 1 },
      { slot: "B", weights: "artifact:support-dpo@2026-11-24-1", seq: 2 },
    ]);
    // Both submits finish before either resolve starts so seq never collides.
    expect(order.slice(0, 2)).toEqual(["submit:A:1", "submit:B:2"]);
    expect(settled).toHaveLength(2);
  });
});

describe("409 seq_conflict auto-resync and single retry", () => {
  it("resyncs nextSeq via GET /v1/trainers/{id} on 409 seq_conflict and retries once with clamped max_tokens", async () => {
    let sampleAttempts = 0;
    const { session, calls } = makeSession((url, init) => {
      if (url.endsWith("/sample") && init?.method === "POST") {
        sampleAttempts += 1;
        if (sampleAttempts === 1) {
          return Response.json(
            {
              code: "seq_conflict",
              detail: "Expected seq 7, got 1",
            },
            { status: 409 },
          );
        }
        return Response.json({
          id: "op_retry_ok",
          trainer_id: "trn_512",
          seq: 7,
          lane: "train",
          snapshot_seq: null,
          request_key: null,
          type: "sample",
          status: "queued",
          result_url: null,
          error: null,
          usage: { tokens: 0, cost_usd: 0 },
          compute_ms: null,
          created_at: "2026-11-26T11:00:00Z",
          started_at: null,
          finished_at: null,
        });
      }
      return Response.json({ id: "trn_512", next_seq: 7, max_seq_len: 512 });
    });

    let seq = 1;
    const op = await submitSampleWithResync({
      session,
      trainer: { id: "trn_512", maxSeqLen: 512 },
      messages: [{ role: "user", content: "Hello" }],
      maxTokens: 512,
      temperature: 0.7,
      topP: 0.95,
      weights: "checkpoint:ckpt_qwen8b_1",
      getSeq: () => seq,
      setSeq: (next) => {
        seq = next;
      },
    });

    expect(sampleAttempts).toBe(2);
    expect(calls[0]?.body).toMatchObject({
      seq: 1,
      max_tokens: 256,
      stream: true,
      weights: "checkpoint:ckpt_qwen8b_1",
    });
    expect(calls[1]?.url).toBe(`${API}/v1/trainers/trn_512`);
    expect(calls[2]?.body).toMatchObject({
      seq: 7,
      max_tokens: 256,
      stream: true,
      weights: "checkpoint:ckpt_qwen8b_1",
    });
    expect(op.id).toBe("op_retry_ok");
    expect(seq).toBe(8);
  });

  it("does not advance seq on a definite 422 error", async () => {
    const { session, calls } = makeSession(() =>
      Response.json(
        { code: "unsupported_modality", detail: "Text only model" },
        { status: 422 },
      ),
    );

    let seq = 3;
    await expect(
      submitSampleWithResync({
        session,
        trainer: { id: "trn_1", maxSeqLen: 4096 },
        messages: [{ role: "user", content: "Hi" }],
        maxTokens: 256,
        temperature: 0.7,
        topP: 0.95,
        getSeq: () => seq,
        setSeq: (next) => {
          seq = next;
        },
      }),
    ).rejects.toMatchObject({ status: 422, code: "unsupported_modality" });

    expect(seq).toBe(3);
    expect(calls).toHaveLength(1);
  });
});

describe("multimodal uploads, logprobs decoding, and Python snippet", () => {
  it("uploads image via POST /v1/media returning grad://media/<id> and validates limits", async () => {
    expect(
      validateAttachment({
        name: "doc.pdf",
        type: "application/pdf",
        size: 100,
      }).ok,
    ).toBe(false);
    expect(
      validateAttachment({
        name: "huge.png",
        type: "image/png",
        size: 6 * 1024 * 1024,
      }).ok,
    ).toBe(false);

    const { session, calls } = makeSession(() =>
      Response.json({
        id: "med_0123456789abcdef01234567",
        kind: "image",
        mime: "image/png",
        size_bytes: 4,
        sha256: "a".repeat(64),
        created_at: "2026-11-26T11:00:00Z",
      }),
    );

    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", {
      type: "image/png",
    });
    const att = await uploadAttachment(session, file);

    expect(calls[0]).toMatchObject({
      url: `${API}/v1/media`,
      method: "POST",
      body: { kind: "image", mime: "image/png", data: "iVBORw==" },
    });
    expect(att.mediaId).toBe("med_0123456789abcdef01234567");
    expect(att.part).toEqual({
      type: "image_url",
      image_url: { url: "grad://media/med_0123456789abcdef01234567" },
    });
  });

  it("decodes token logprobs, splits <think> blocks, builds messages, and generates Python snippets without secrets", () => {
    const tokens = decodeSampleTokens(samplePayload("Hello world"));
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toMatchObject({
      index: 0,
      tokenId: 101,
      text: "Hello",
    });
    expect(tokens[0]!.prob).toBeCloseTo(Math.exp(-0.1), 3);
    expect(tokens[0]!.topLogprobs).toHaveLength(2);

    expect(splitThinking("<think>reason</think>Final answer")).toEqual({
      thinking: "reason",
      answer: "Final answer",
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
            tokens: [],
          },
        },
      },
    ];
    expect(buildMessages("Be concise", turns, "A", "Next?")).toEqual([
      { role: "system", content: "Be concise" },
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello!" },
      { role: "user", content: "Next?" },
    ]);

    const snippet = buildPythonSnippet({
      target: { kind: "checkpoint", id: "ckpt_qwen8b_1" },
      baseModel: "qwen3-8b",
      hotSwapWeights: "checkpoint:ckpt_qwen8b_1",
      systemPrompt: "Be concise",
      turns,
      draft: "Next?",
      temperature: 0.7,
      topP: 0.95,
      topK: "40",
      maxTokens: 256,
      topLogprobs: 5,
      maxCostUsd: 1,
      idleTimeoutS: 300,
    });
    expect(snippet).toContain('client.open_sampler("qwen3-8b"');
    expect(snippet).toContain('weights="checkpoint:ckpt_qwen8b_1"');
    expect(snippet).toContain("top_k=40");
    expect(snippet).toContain("top_logprobs=5");
    expect(snippet).not.toContain("pg-jwt-token");
  });
});

describe("playground components", () => {
  it("renders TargetSlotCard with warm hot-swap, shared 1-GPU compare badge, and pending switch confirmation", () => {
    const html = renderToStaticMarkup(
      createElement(TargetSlotCard, {
        slotKey: "B",
        title: "Target B",
        state: {
          ...emptyPlaygroundSlot({
            kind: "artifact",
            id: "support-dpo@2026-11-24-1",
          }),
          pendingSwitch: { kind: "model", id: "qwen3-1.7b" },
        },
        hotSwapped: false,
        sharedWithA: true,
        sharedTrainer: readyTrainer,
        activeWeights: "artifact:support-dpo@2026-11-24-1",
        loadingTargets: false,
        models: baseModels.filter((m) => m.family === "llm"),
        artifacts: playgroundArtifacts,
        checkpoints,
        onChangeTarget: () => {},
        onStart: () => {},
        onClose: () => {},
        onConfirmSwitch: () => {},
        onCancelSwitch: () => {},
      }),
    );

    expect(html).toContain("1 GPU · shared warm session");
    expect(html).toContain("artifact:support-dpo@2026-11-24-1");
    expect(html).toContain("Close &amp; switch");
  });

  it("renders ReplyCard and TokenInspector with streaming state, stats, and Top-5 alternatives", () => {
    const tokens = decodeSampleTokens(samplePayload("Hello world"));
    const replyHtml = renderToStaticMarkup(
      createElement(ReplyCard, {
        label: "Target A",
        targetSummary: "model: qwen3-8b",
        reply: {
          loading: false,
          streaming: false,
          content: "Hello world",
          thinking: "Thinking steps",
          finishReason: "stop",
          tokens,
          sampledTokens: 2,
          computeMs: 85,
        },
      }),
    );

    expect(replyHtml).toContain("Target A");
    expect(replyHtml).toContain("Hello world");
    expect(replyHtml).toContain("Reasoning");
    expect(replyHtml).toContain("Inspect logprobs");
    expect(replyHtml).toContain("85ms");

    const inspectorHtml = renderToStaticMarkup(
      createElement(TokenInspector, { tokens }),
    );
    expect(inspectorHtml).toContain("Token #1");
    expect(inspectorHtml).toContain("Top alternatives");
    expect(inspectorHtml).toContain("id=101");
  });
});
