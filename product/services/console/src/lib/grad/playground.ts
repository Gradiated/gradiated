import type { ApiClient } from "@gradiated/grad";

import { httpStatus } from "@/lib/errors";
import {
  gradErrorMessage,
  isDefiniteClientError,
  isSeqConflictError,
} from "@/lib/grad/errors";
import { formatBytes } from "@/lib/grad/format";
import {
  fetchExternalSampleResult,
  streamSampleOp,
  type StreamFetchSession,
} from "@/lib/grad/trainer-stream";
import type {
  Artifact,
  ChatMessage,
  MediaMime,
  SampleResult,
  Tensor,
  TopLogprob,
  Trainer,
  TrainerOp,
  TrainerSample,
} from "@/lib/grad/types";

export interface PlaygroundSession extends StreamFetchSession {
  api: Pick<
    ApiClient,
    "getTrainer" | "getTrainerOp" | "trainerSample" | "uploadMedia"
  >;
}

export type TargetKind = "checkpoint" | "artifact" | "model";

export interface PlaygroundTarget {
  kind: TargetKind;
  id: string;
}

export interface CheckpointOption {
  id: string;
  label: string;
  source: "trainer" | "run";
  model?: string | undefined;
}

export interface PlaygroundAttachment {
  id: string;
  kind: "image" | "audio";
  mime?: MediaMime | undefined;
  name: string;
  size: number;
  previewUrl?: string | undefined;
  mediaId?: string | undefined;
  part: Record<string, unknown>;
}

export interface TopLogprobEntry {
  tokenId: number;
  logprob: number;
  prob: number;
  text?: string | undefined;
}

export interface TokenEntry {
  index: number;
  tokenId: number;
  text: string;
  /** True when `text` came from exact server-provided per-token decoded strings; false when displaying `#<tokenId>`. */
  hasText: boolean;
  logprob: number;
  prob: number;
  topLogprobs: TopLogprobEntry[];
}

export interface SlotReply {
  loading: boolean;
  streaming?: boolean | undefined;
  stopped?: boolean | undefined;
  error?: string | undefined;
  content: string;
  thinking: string | null;
  finishReason?: TrainerSample["finishReason"] | undefined;
  tokens: TokenEntry[];
  sampledTokens?: number | undefined;
  computeMs?: number | null | undefined;
}

export interface ChatTurn {
  id: string;
  userText: string;
  attachments: PlaygroundAttachment[];
  userContent: string | Array<Record<string, unknown>>;
  /** Snapshotted display labels for each slot at the moment the turn was submitted. */
  targetLabels?: Partial<Record<"A" | "B", string>> | undefined;
  replies: Partial<Record<"A" | "B", SlotReply>>;
}

/** Formats a Playground target as a display label (e.g. `checkpoint: ckpt_123`). */
export const formatPlaygroundTargetLabel = (
  target: PlaygroundTarget,
): string => (target.id ? `${target.kind}: ${target.id}` : target.kind);

/** Resolves the target label for a historical turn reply, preferring the snapshotted label. */
export const resolveTurnTargetLabel = (
  turn: Pick<ChatTurn, "targetLabels">,
  slot: "A" | "B",
  fallbackTarget: PlaygroundTarget,
): string =>
  turn.targetLabels?.[slot] ?? formatPlaygroundTargetLabel(fallbackTarget);

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AUDIO_MIMES = new Set([
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/vnd.wave",
]);

/** Validates a local image (PNG/JPEG/WebP <= 5 MiB) or audio (WAV <= 10 MiB) attachment. */
export const validateAttachment = (
  file: Pick<File, "name" | "type" | "size">,
):
  | { ok: true; kind: "image" | "audio"; mime: MediaMime }
  | { ok: false; error: string } => {
  const lower = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  const opaqueMime = !mime || mime === "application/octet-stream";
  const isImage =
    IMAGE_MIMES.has(mime) || (opaqueMime && /\.(png|jpe?g|webp)$/.test(lower));
  const isAudio = AUDIO_MIMES.has(mime) || (opaqueMime && /\.wav$/.test(lower));

  if (file.size <= 0) {
    return { ok: false, error: `${file.name} is empty.` };
  }

  if (isImage) {
    if (file.size > MAX_IMAGE_BYTES) {
      return {
        ok: false,
        error: `${file.name} is ${formatBytes(file.size)}; images must be at most 5 MB.`,
      };
    }
    const resolved: MediaMime = IMAGE_MIMES.has(mime)
      ? (mime as MediaMime)
      : lower.endsWith(".png")
        ? "image/png"
        : lower.endsWith(".webp")
          ? "image/webp"
          : "image/jpeg";
    return { ok: true, kind: "image", mime: resolved };
  }

  if (isAudio) {
    if (file.size > MAX_AUDIO_BYTES) {
      return {
        ok: false,
        error: `${file.name} is ${formatBytes(file.size)}; WAV audio must be at most 10 MB.`,
      };
    }
    return { ok: true, kind: "audio", mime: "audio/wav" };
  }

  return {
    ok: false,
    error: `${file.name}: unsupported file type. Choose PNG, JPEG, WebP, or WAV.`,
  };
};

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

/** Reads a validated File into an OpenAI-compatible multimodal content part. */
export const readAttachment = async (
  file: File,
): Promise<PlaygroundAttachment> => {
  const check = validateAttachment(file);
  if (!check.ok) throw new Error(check.error);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const base64 = bytesToBase64(bytes);
  const id = `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  if (check.kind === "image") {
    const normalizedUrl = `data:${check.mime};base64,${base64}`;
    return {
      id,
      kind: "image",
      mime: check.mime,
      name: file.name,
      size: file.size,
      previewUrl: normalizedUrl,
      part: { type: "image_url", image_url: { url: normalizedUrl } },
    };
  }

  return {
    id,
    kind: "audio",
    mime: check.mime,
    name: file.name,
    size: file.size,
    part: { type: "input_audio", input_audio: { data: base64, format: "wav" } },
  };
};

const inlineBase64Of = (att: PlaygroundAttachment): string => {
  if (att.kind === "image") {
    const url = (att.part.image_url as { url?: unknown } | undefined)?.url;
    if (typeof url === "string") {
      const comma = url.indexOf(",");
      return comma >= 0 ? url.slice(comma + 1) : "";
    }
    return "";
  }
  const data = (att.part.input_audio as { data?: unknown } | undefined)?.data;
  return typeof data === "string" ? data : "";
};

/**
 * Validates, reads, and uploads a local image/WAV attachment once via `POST /v1/media`,
 * returning a compact `grad://media/<id>` or `media_id` content part. Falls back to inline
 * base64 when the upload endpoint is unavailable on the server.
 */
export const uploadAttachment = async (
  session: PlaygroundSession,
  file: File,
  signal?: AbortSignal,
): Promise<PlaygroundAttachment> => {
  const att = await readAttachment(file);
  const base64 = inlineBase64Of(att);
  const mime: MediaMime =
    att.mime ?? (att.kind === "audio" ? "audio/wav" : "image/png");
  if (!base64) return att;

  try {
    const media = await session.api.uploadMedia(
      { kind: att.kind, mime, data: base64 },
      signal ? { signal } : undefined,
    );
    if (att.kind === "image") {
      return {
        ...att,
        mediaId: media.id,
        part: {
          type: "image_url",
          image_url: { url: `grad://media/${media.id}` },
        },
      };
    }
    return {
      ...att,
      mediaId: media.id,
      part: {
        type: "input_audio",
        input_audio: { media_id: media.id, format: "wav" },
      },
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    const status = httpStatus(error);
    if (status === 400 || status === 413 || status === 422) {
      throw error;
    }
    return att;
  }
};

/** Separates `<think>...</think>` blocks or explicit `reasoningContent` from the visible assistant reply. */
export const splitThinking = (
  content: string,
  reasoningContent?: string | null,
): { thinking: string | null; answer: string } => {
  const parts: string[] = [];
  if (reasoningContent && reasoningContent.trim()) {
    parts.push(reasoningContent.trim());
  }

  let answer = content;
  const thinkRe = /<think>([\s\S]*?)(?:<\/think>|$)/gi;
  let match: RegExpExecArray | null;
  let found = false;
  while ((match = thinkRe.exec(content)) !== null) {
    found = true;
    const inner = (match[1] ?? "").trim();
    if (inner) parts.push(inner);
  }
  if (found) {
    answer = content.replace(thinkRe, "").trimStart();
  }
  return {
    thinking: parts.length > 0 ? parts.join("\n\n") : null,
    answer,
  };
};

/** Browser-safe little-endian base64 tensor decoder (int32 / float32). */
export const decodeTensor = (tensor: Tensor): Int32Array | Float32Array => {
  const bin = atob(tensor.b64);
  if (bin.length % 4 !== 0) {
    throw new Error(`Invalid ${tensor.dtype} tensor byte length ${bin.length}`);
  }
  const rawBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) rawBytes[i] = bin.charCodeAt(i);
  const view = new DataView(rawBytes.buffer);
  const n = rawBytes.length / 4;
  if (tensor.dtype === "int32") {
    const out = new Int32Array(n);
    for (let i = 0; i < n; i++) out[i] = view.getInt32(i * 4, true);
    return out;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
};

type SampleWithOptionalTexts = TrainerSample & {
  tokenTexts?: string[];
  topLogprobs?: Array<Array<TopLogprob & { text?: string }>>;
};

/**
 * Decodes a TrainerSample's int32 tokens, float32 logprobs, and optional topLogprobs into inspector entries.
 * Never fabricates token-to-text boundaries: when exact `tokenTexts` are absent, each entry displays `#<tokenId>`.
 */
export const decodeSampleTokens = (sample: TrainerSample): TokenEntry[] => {
  if (!sample.tokens?.b64 || !sample.logprobs?.b64) return [];
  let ids: Int32Array;
  let lps: Float32Array;
  try {
    ids = decodeTensor(sample.tokens) as Int32Array;
    lps = decodeTensor(sample.logprobs) as Float32Array;
  } catch {
    return [];
  }
  const n = Math.min(ids.length, lps.length);
  if (n === 0) return [];

  const ext = sample as SampleWithOptionalTexts;
  const exactTexts =
    Array.isArray(ext.tokenTexts) && ext.tokenTexts.length >= n
      ? ext.tokenTexts
      : null;

  const out: TokenEntry[] = [];
  for (let i = 0; i < n; i++) {
    const tokenId = ids[i] ?? 0;
    const logprob = lps[i] ?? 0;
    const prob = Number.isFinite(logprob)
      ? Math.min(1, Math.max(0, Math.exp(logprob)))
      : 0;
    const rawAlts = (ext.topLogprobs?.[i] ?? []) as Array<
      TopLogprob & { text?: string }
    >;
    const exactLabel = exactTexts ? exactTexts[i] : undefined;
    const topLogprobs: TopLogprobEntry[] = rawAlts.map((alt) => ({
      tokenId: alt.tokenId,
      logprob: alt.logprob,
      prob: Number.isFinite(alt.logprob)
        ? Math.min(1, Math.max(0, Math.exp(alt.logprob)))
        : 0,
      text:
        alt.text ??
        (exactLabel !== undefined && alt.tokenId === tokenId
          ? exactLabel
          : undefined),
    }));
    out.push({
      index: i,
      tokenId,
      text: exactLabel ?? `#${tokenId}`,
      hasText: exactLabel !== undefined,
      logprob,
      prob,
      topLogprobs,
    });
  }
  return out;
};

/** Builds multi-turn ChatMessage array for one slot's conversation history plus the new user message. */
export const buildMessages = (
  systemPrompt: string,
  turns: readonly ChatTurn[],
  slot: "A" | "B",
  userContent: string | Array<Record<string, unknown>>,
): ChatMessage[] => {
  const messages: ChatMessage[] = [];
  if (systemPrompt.trim()) {
    messages.push({ role: "system", content: systemPrompt.trim() });
  }
  for (const t of turns) {
    const reply = t.replies[slot];
    if (!reply || reply.loading || reply.error) continue;
    messages.push({ role: "user", content: t.userContent });
    messages.push({ role: "assistant", content: reply.content });
  }
  messages.push({ role: "user", content: userContent });
  return messages;
};

export interface PlaygroundExample {
  label: string;
  prompt: string;
  compare?: boolean;
}

export const PLAYGROUND_EXAMPLES: readonly PlaygroundExample[] = [
  {
    label: "Reasoning / Math",
    prompt:
      "Solve step by step: A train travels 180 km in 2.5 hours, then 120 km in 1.5 hours. What is its average speed?",
  },
  {
    label: "JSON Output",
    prompt:
      "Extract name, role, and skills as valid JSON only from: 'Maya Chen is a Staff ML Engineer specializing in PyTorch, Triton, and RLHF.'",
  },
  {
    label: "Explain Code",
    prompt:
      "Explain what this Python decorator does and list one edge case:\ndef once(fn):\n    done, val = False, None\n    def wrap(*a, **kw):\n        nonlocal done, val\n        if not done:\n            done, val = True, fn(*a, **kw)\n        return val\n    return wrap",
  },
  {
    label: "Compare A vs B",
    prompt:
      "Summarize the trade-offs between LoRA rank 8 and rank 64 in 3 concise bullet points.",
    compare: true,
  },
];

/** Resolves the base catalog model id for a model, artifact, or checkpoint target when known. */
export const resolveTargetBaseModel = (
  target: PlaygroundTarget,
  artifacts: readonly Pick<Artifact, "id" | "baseModel">[],
  checkpoints: readonly CheckpointOption[],
  trainer?: Pick<Trainer, "model" | "fromArtifact" | "fromCheckpoint"> | null,
): string | null => {
  const id = target.id.trim();
  if (!id) return null;
  if (target.kind === "model") return id;
  if (target.kind === "artifact") {
    const fromList = artifacts.find((a) => a.id === id)?.baseModel;
    if (fromList) return fromList;
    return trainer && trainer.fromArtifact === id ? trainer.model : null;
  }
  const fromList = checkpoints.find((c) => c.id === id)?.model;
  if (fromList) return fromList;
  return trainer && trainer.fromCheckpoint === id ? trainer.model : null;
};

/** Wire `weights` selector for a Playground target (`"base"`, `"checkpoint:<id>"`, or `"artifact:<id>"`). */
export const targetWeights = (target: PlaygroundTarget): string => {
  const id = target.id.trim();
  if (target.kind === "checkpoint") return `checkpoint:${id}`;
  if (target.kind === "artifact") return `artifact:${id}`;
  return "base";
};

export const isSessionActive = (
  trainer: Pick<Trainer, "status"> | null | undefined,
): boolean =>
  Boolean(
    trainer && trainer.status !== "closed" && trainer.status !== "failed",
  );

/** True while a trainer is still waiting on GPU allocation or model loading. */
export const isTrainerPending = (
  trainer: Pick<Trainer, "status"> | null | undefined,
): boolean =>
  Boolean(
    trainer && (trainer.status === "queued" || trainer.status === "loading"),
  );

/** True when a trainer is ready to accept sample ops (including parked, which resumes on demand). */
export const isTrainerReadyForSample = (
  trainer: Pick<Trainer, "status"> | null | undefined,
): boolean =>
  Boolean(
    trainer && (trainer.status === "ready" || trainer.status === "parked"),
  );

export const DEFAULT_TRAINER_READY_POLL_MS = 400;
/** Generous 30-minute ceiling for queued/loading GPU allocation before surfacing a timeout error. */
export const DEFAULT_TRAINER_READY_TIMEOUT_MS = 30 * 60 * 1000;

export const sleepWithAbort = (
  ms: number,
  signal?: AbortSignal,
): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted || ms <= 0) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

export interface WaitForTrainerReadyOptions {
  initial: Trainer;
  getTrainer: (id: string, opts?: { signal?: AbortSignal }) => Promise<Trainer>;
  pollMs?: number | undefined;
  /** Wall-clock timeout in ms (defaults to 30 minutes; `null` polls until ready, terminal, or aborted). */
  maxWaitMs?: number | null | undefined;
  signal?: AbortSignal | undefined;
  isStale?: (() => boolean) | undefined;
  onUpdate?: ((trainer: Trainer) => void) | undefined;
  now?: (() => number) | undefined;
  sleep?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

/**
 * Polls `getTrainer` while a trainer is `queued` or `loading` until it reaches a ready or
 * terminal state (`ready`, `parked`, `failed`, `closed`).
 *
 * Returns `null` when aborted or stale, and throws a user-facing timeout Error if `maxWaitMs`
 * elapses while the trainer is still `queued` or `loading` so callers never send `trainerSample`
 * to an unready session.
 */
export const waitForTrainerReady = async ({
  initial,
  getTrainer,
  pollMs = DEFAULT_TRAINER_READY_POLL_MS,
  maxWaitMs = DEFAULT_TRAINER_READY_TIMEOUT_MS,
  signal,
  isStale,
  onUpdate,
  now = Date.now,
  sleep = sleepWithAbort,
}: WaitForTrainerReadyOptions): Promise<Trainer | null> => {
  let current = initial;
  const startedAt = now();

  while (isTrainerPending(current)) {
    if (signal?.aborted || isStale?.()) return null;

    if (maxWaitMs != null) {
      const elapsed = now() - startedAt;
      if (elapsed >= maxWaitMs) {
        throw new Error(
          `Timed out waiting for GPU allocation while session stayed ${current.status}. Try again or check Runs for queue status.`,
        );
      }
      await sleep(Math.min(pollMs, maxWaitMs - elapsed), signal);
    } else {
      await sleep(pollMs, signal);
    }

    if (signal?.aborted || isStale?.()) return null;

    current = await getTrainer(current.id, signal ? { signal } : undefined);
    if (signal?.aborted || isStale?.()) return null;
    onUpdate?.(current);
  }

  return current;
};

/**
 * Clamps `maxTokens` below the trainer's `maxSeqLen` when known so small-context
 * models (e.g. `max_seq_len: 512`) always leave room for the prompt on Turn 1.
 */
export const clampPlaygroundMaxTokens = (
  requested: number,
  maxSeqLen?: number | null,
): number => {
  const bounded = Math.max(1, Math.min(8192, Math.round(requested)));
  if (!maxSeqLen || maxSeqLen <= 1 || bounded < maxSeqLen) return bounded;
  return Math.max(1, Math.min(8192, Math.floor(maxSeqLen / 2)));
};

/** True when `target` differs from the warm session's initially loaded weights (requires `weights` hot-swap). */
export const isHotSwappedTarget = (
  target: PlaygroundTarget,
  trainer:
    | Pick<Trainer, "status" | "fromCheckpoint" | "fromArtifact">
    | null
    | undefined,
): boolean => {
  if (!trainer || !isSessionActive(trainer)) return false;
  const id = target.id.trim();
  if (!id) return false;
  if (target.kind === "checkpoint") return trainer.fromCheckpoint !== id;
  if (target.kind === "artifact") return trainer.fromArtifact !== id;
  return Boolean(trainer.fromCheckpoint || trainer.fromArtifact);
};

/** True when Compare A/B targets resolve to the same base model and can share Slot A's single warm GPU session. */
export const canShareWarmSession = (
  compare: boolean,
  targetA: PlaygroundTarget,
  targetB: PlaygroundTarget,
  artifacts: readonly Pick<Artifact, "id" | "baseModel">[],
  checkpoints: readonly CheckpointOption[],
  trainerA:
    | Pick<Trainer, "model" | "fromArtifact" | "fromCheckpoint">
    | null
    | undefined,
): boolean => {
  if (!compare) return false;
  const baseA = resolveTargetBaseModel(
    targetA,
    artifacts,
    checkpoints,
    trainerA,
  );
  const baseB = resolveTargetBaseModel(targetB, artifacts, checkpoints, null);
  return Boolean(baseA && baseB && baseA === baseB);
};

export interface PythonSnippetInput {
  target: PlaygroundTarget;
  baseModel?: string | null | undefined;
  hotSwapWeights?: string | undefined;
  attachments?: readonly PlaygroundAttachment[] | undefined;
  systemPrompt: string;
  turns: readonly ChatTurn[];
  draft: string;
  temperature: number;
  topP: number;
  topK: string;
  maxTokens: number;
  topLogprobs: number;
  maxCostUsd: number;
  idleTimeoutS: number;
}

/** Builds a runnable Python snippet for the current Playground state; never embeds session credentials. */
export const buildPythonSnippet = (input: PythonSnippetInput): string => {
  const targetId = input.target.id.trim() || "qwen3-8b";
  const openBase =
    input.hotSwapWeights && input.baseModel ? input.baseModel : null;
  const targetArg = openBase
    ? JSON.stringify(openBase)
    : input.target.kind === "checkpoint"
      ? `checkpoint=${JSON.stringify(targetId)}`
      : JSON.stringify(targetId);

  const uploads: Array<{
    varName: string;
    kind: "image" | "audio";
    name: string;
  }> = [];
  const registerUpload = (
    att: Pick<PlaygroundAttachment, "kind" | "name">,
  ): string => {
    const idx = uploads.length + 1;
    const varName = att.kind === "image" ? `img_${idx}` : `aud_${idx}`;
    uploads.push({ varName, kind: att.kind, name: att.name });
    return varName;
  };

  const formatUserContent = (
    text: string,
    atts: readonly PlaygroundAttachment[],
  ): string => {
    if (atts.length === 0) return JSON.stringify(text);
    const parts: string[] = [];
    if (text) parts.push(`{"type": "text", "text": ${JSON.stringify(text)}}`);
    for (const att of atts) {
      parts.push(`${registerUpload(att)}.to_content_part()`);
    }
    return `[${parts.join(", ")}]`;
  };

  const messageLines: string[] = [];
  let hasUserMessage = false;
  if (input.systemPrompt.trim()) {
    messageLines.push(
      `{"role": "system", "content": ${JSON.stringify(input.systemPrompt.trim())}},`,
    );
  }
  for (const t of input.turns) {
    const reply = t.replies.A;
    if (!reply || reply.loading || reply.error) continue;
    hasUserMessage = true;
    messageLines.push(
      `{"role": "user", "content": ${formatUserContent(t.userText, t.attachments)}},`,
    );
    messageLines.push(
      `{"role": "assistant", "content": ${JSON.stringify(reply.content)}},`,
    );
  }
  const pendingAtts = input.attachments ?? [];
  if (input.draft.trim() || pendingAtts.length > 0 || !hasUserMessage) {
    messageLines.push(
      `{"role": "user", "content": ${formatUserContent(input.draft.trim() || (pendingAtts.length > 0 ? "" : "Hello!"), pendingAtts)}},`,
    );
  }

  const sampleArgs = [
    `max_tokens=${Math.max(1, Math.min(8192, Math.round(input.maxTokens)))}`,
    `temperature=${Number(input.temperature.toFixed(2))}`,
    `top_p=${Number(input.topP.toFixed(2))}`,
  ];
  const parsedTopK = input.topK.trim()
    ? Math.max(1, Math.min(1000, Math.round(Number(input.topK))))
    : undefined;
  if (parsedTopK !== undefined && Number.isFinite(parsedTopK)) {
    sampleArgs.push(`top_k=${parsedTopK}`);
  }
  if (input.topLogprobs > 0) {
    sampleArgs.push(`top_logprobs=${input.topLogprobs}`);
  }
  if (input.hotSwapWeights) {
    sampleArgs.push(`weights=${JSON.stringify(input.hotSwapWeights)}`);
  }

  const openLine = `    with client.open_sampler(${targetArg}, max_cost_usd=${Math.max(0.01, input.maxCostUsd)}, idle_timeout_s=${Math.min(900, Math.max(30, Math.round(input.idleTimeoutS)))}) as sampler:`;
  const streamLines = [
    `        with sampler.sample_stream([{"messages": messages}], ${sampleArgs.join(", ")}) as stream:`,
    "            for delta in stream:",
    '                print(delta.text, end="", flush=True)',
    "            print()",
    "            out = stream.result()",
  ];

  if (uploads.length > 0) {
    const uploadLines = uploads.map(
      (u) =>
        `    ${u.varName} = grad.${u.kind === "image" ? "Image" : "Audio"}.upload(client, ${JSON.stringify(u.name)})`,
    );
    const indentedMessages = messageLines
      .map((line) => `        ${line}`)
      .join("\n");
    return [
      "# Uses GRADIATED_API_KEY (or `grad login` credentials) — never hardcode secrets.",
      "import grad",
      "",
      "with grad.Grad() as client:",
      ...uploadLines,
      "    messages = [",
      indentedMessages,
      "    ]",
      openLine,
      ...streamLines,
    ].join("\n");
  }

  const indentedMessages = messageLines.map((line) => `    ${line}`).join("\n");
  return [
    "# Uses GRADIATED_API_KEY (or `grad login` credentials) — never hardcode secrets.",
    "import grad",
    "",
    "messages = [",
    indentedMessages,
    "]",
    "",
    "with grad.Grad() as client:",
    openLine,
    ...streamLines,
  ].join("\n");
};

// ------------------------------------------------------------ orchestration

export interface SubmitSampleParams {
  session: PlaygroundSession;
  trainer: Pick<Trainer, "id" | "maxSeqLen">;
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  topP: number;
  topK?: number | undefined;
  topLogprobs?: number | undefined;
  weights?: string | undefined;
  getSeq: () => number;
  setSeq: (next: number) => void;
  signal?: AbortSignal | undefined;
}

/**
 * Submits a streaming sample op with `clampPlaygroundMaxTokens`, advances `seq`
 * only after server acceptance, and auto-resyncs + performs a single retry on
 * `409 seq_conflict`.
 */
export const submitSampleWithResync = async ({
  session,
  trainer,
  messages,
  maxTokens,
  temperature,
  topP,
  topK,
  topLogprobs,
  weights,
  getSeq,
  setSeq,
  signal,
}: SubmitSampleParams): Promise<TrainerOp> => {
  const clampedMaxTokens = clampPlaygroundMaxTokens(
    maxTokens,
    trainer.maxSeqLen,
  );
  const sendWithSeq = (seq: number) =>
    session.api.trainerSample(
      trainer.id,
      {
        seq,
        prompts: [{ messages }],
        numSamples: 1,
        maxTokens: clampedMaxTokens,
        temperature,
        topP,
        stream: true,
        ...(weights ? { weights } : {}),
        ...(topK !== undefined && Number.isFinite(topK) ? { topK } : {}),
        ...(topLogprobs && topLogprobs > 0 ? { topLogprobs } : {}),
      },
      signal ? { signal } : undefined,
    );

  let seq = getSeq();
  try {
    const op = await sendWithSeq(seq);
    setSeq(Math.max(getSeq(), (op.seq ?? seq) + 1));
    return op;
  } catch (error) {
    if (signal?.aborted) throw error;
    if (isSeqConflictError(error)) {
      const fresh = await session.api
        .getTrainer(trainer.id, signal ? { signal } : undefined)
        .catch(() => null);
      if (fresh) {
        seq = fresh.nextSeq;
        setSeq(seq);
        const op = await sendWithSeq(seq);
        setSeq(Math.max(getSeq(), (op.seq ?? seq) + 1));
        return op;
      }
    }
    if (!isDefiniteClientError(error)) {
      const fresh = await session.api
        .getTrainer(trainer.id, signal ? { signal } : undefined)
        .catch(() => null);
      if (fresh) setSeq(fresh.nextSeq);
    }
    throw error;
  }
};

export interface ResolveSampleOpParams {
  session: PlaygroundSession;
  trainerId: string;
  initialOp: TrainerOp;
  onReply: (
    updater: SlotReply | ((prev: SlotReply | undefined) => SlotReply),
  ) => void;
  signal?: AbortSignal | undefined;
  idleTimeoutMs?: number | undefined;
  fetchExternal?: typeof globalThis.fetch | undefined;
  isStale?: (() => boolean) | undefined;
}

/**
 * Streams a sample op token-by-token via SSE, falls back gracefully to long-poll
 * `GET /v1/trainers/{id}/ops/{opId}?wait=20` when SSE drops/is unavailable,
 * handles Stop/Cancel via `signal`, and decodes final tokens/logprobs.
 */
export const resolveSampleOp = async ({
  session,
  trainerId,
  initialOp,
  onReply,
  signal,
  idleTimeoutMs,
  fetchExternal,
  isStale,
}: ResolveSampleOpParams): Promise<{
  op: TrainerOp | null;
  tokenCount: number;
}> => {
  let op = initialOp;
  let streamedText = "";
  let streamedTokens = 0;

  const markStopped = () => {
    if (isStale?.()) return;
    onReply((prev) => ({
      ...(prev ?? { loading: false, content: "", thinking: null, tokens: [] }),
      loading: false,
      streaming: false,
      stopped: true,
    }));
  };

  try {
    if (op.status === "queued" || op.status === "running") {
      const outcome = await streamSampleOp(
        session,
        trainerId,
        op.id,
        (delta) => {
          if (signal?.aborted || isStale?.() || delta.index !== 0) return;
          streamedText += delta.deltaText;
          streamedTokens +=
            delta.deltaTokens.length > 0
              ? delta.deltaTokens.length
              : delta.deltaText
                ? 1
                : 0;
          const { thinking, answer } = splitThinking(streamedText);
          onReply({
            loading: true,
            streaming: true,
            content: answer,
            thinking,
            tokens: [],
            sampledTokens: streamedTokens,
          });
        },
        {
          ...(signal ? { signal } : {}),
          ...(idleTimeoutMs !== undefined ? { idleTimeoutMs } : {}),
        },
      );

      if (signal?.aborted || isStale?.()) {
        if (signal?.aborted) markStopped();
        return { op: null, tokenCount: streamedTokens };
      }

      if (outcome.kind === "done") {
        op = outcome.op;
      } else if (outcome.kind === "error") {
        onReply({
          loading: false,
          streaming: false,
          content: "",
          thinking: null,
          tokens: [],
          error: `${outcome.error.code}: ${outcome.error.message}`,
        });
        return { op: null, tokenCount: 0 };
      } else {
        while (
          (op.status === "queued" || op.status === "running") &&
          !signal?.aborted &&
          !isStale?.()
        ) {
          op = await session.api.getTrainerOp(
            trainerId,
            op.id,
            { wait: 20 },
            signal ? { signal } : undefined,
          );
        }
      }
    }

    if (signal?.aborted || isStale?.()) {
      if (signal?.aborted) markStopped();
      return { op: null, tokenCount: streamedTokens };
    }

    if (op.status === "failed") {
      onReply({
        loading: false,
        streaming: false,
        content: "",
        thinking: null,
        tokens: [],
        error: op.error
          ? `${op.error.code}: ${op.error.message}`
          : "Sample op failed.",
      });
      return { op, tokenCount: 0 };
    }

    let sampleResult: SampleResult | undefined =
      op.result?.type === "sample" ? op.result : undefined;
    if (!sampleResult && op.resultUrl) {
      sampleResult = await fetchExternalSampleResult(
        op.resultUrl,
        signal,
        fetchExternal,
      );
    }

    if (signal?.aborted || isStale?.()) {
      if (signal?.aborted) markStopped();
      return { op: null, tokenCount: streamedTokens };
    }

    const first = sampleResult?.results[0]?.samples[0];
    if (!first) {
      onReply({
        loading: false,
        streaming: false,
        content: "",
        thinking: null,
        tokens: [],
        error: "No completion returned.",
      });
      return { op, tokenCount: 0 };
    }

    const { thinking, answer } = splitThinking(
      first.message?.content ?? first.text,
      first.message?.reasoningContent,
    );
    const tokens = decodeSampleTokens(first);
    onReply({
      loading: false,
      streaming: false,
      content: answer,
      thinking,
      finishReason: first.finishReason,
      tokens,
      sampledTokens: op.usage.sampledTokens ?? tokens.length,
      computeMs: op.computeMs,
    });
    return { op, tokenCount: tokens.length };
  } catch (error) {
    if (isStale?.()) return { op: null, tokenCount: 0 };
    if (signal?.aborted) {
      markStopped();
      return { op: null, tokenCount: streamedTokens };
    }
    onReply({
      loading: false,
      streaming: false,
      content: "",
      thinking: null,
      tokens: [],
      error: gradErrorMessage(error, "Sample request failed."),
    });
    return { op: null, tokenCount: 0 };
  }
};

/**
 * Runs a shared single-GPU Compare A/B turn: submits Slot A then Slot B
 * sequentially in `seq` order on the shared trainer (avoiding 409 seq_conflict),
 * then streams/resolves both SSE op streams concurrently.
 */
export const runSharedCompareTurn = async ({
  targets,
  submitSlot,
  resolveSlot,
  onSubmitError,
  signal,
}: {
  targets: Record<"A" | "B", PlaygroundTarget>;
  submitSlot: (slotKey: "A" | "B", weights: string) => Promise<TrainerOp>;
  resolveSlot: (
    slotKey: "A" | "B",
    op: TrainerOp,
  ) => Promise<{ op: TrainerOp | null; tokenCount: number }>;
  onSubmitError: (slotKey: "A" | "B", error: unknown) => void;
  signal?: AbortSignal | undefined;
}): Promise<Array<{ op: TrainerOp | null; tokenCount: number }>> => {
  const submitted: Array<{ slotKey: "A" | "B"; op: TrainerOp }> = [];
  for (const slotKey of ["A", "B"] as const) {
    if (signal?.aborted) break;
    try {
      const op = await submitSlot(slotKey, targetWeights(targets[slotKey]));
      submitted.push({ slotKey, op });
    } catch (error) {
      if (signal?.aborted) break;
      onSubmitError(slotKey, error);
    }
  }

  return Promise.all(
    submitted.map(({ slotKey, op }) => resolveSlot(slotKey, op)),
  );
};
