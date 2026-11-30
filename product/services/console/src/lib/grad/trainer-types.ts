import type { Artifact, Checkpoint } from "@/lib/grad/types";

export type Modality = "text" | "image" | "audio";
export type MediaKind = "image" | "audio";
export type MediaMime = "image/png" | "image/jpeg" | "image/webp" | "audio/wav";

export interface MediaObject {
  id: string;
  kind: MediaKind;
  mime: MediaMime;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
}

export interface MediaItem {
  kind: MediaKind;
  mime: MediaMime;
  data?: string | undefined;
  mediaId?: string | undefined;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | Array<Record<string, unknown>> | null;
  name?: string | undefined;
  toolCallId?: string | undefined;
  toolCalls?: Array<Record<string, unknown>> | undefined;
}

export interface Tensor {
  dtype: "int32" | "float32";
  b64: string;
}

export interface TopLogprob {
  tokenId: number;
  logprob: number;
  text?: string | undefined;
}

export type TrainerMode = "train" | "sample";

export type TrainerStatus =
  "queued" | "loading" | "ready" | "parked" | "closed" | "failed";

export interface TrainerAdapter {
  kind: "lora";
  rank: number;
  alpha: number;
  trainMultimodalProjector?: boolean | undefined;
}

export interface TrainerUsage {
  tokens: number;
  costUsd: number;
  promptTokens?: number | undefined;
  sampledTokens?: number | undefined;
}

export interface TrainerUtilization {
  trainS: number;
  sampleS: number;
  readyS: number;
}

export interface Trainer {
  id: string;
  name: string;
  model: string;
  modalities: Modality[];
  mode: TrainerMode;
  adapter: TrainerAdapter;
  status: TrainerStatus;
  step: number;
  nextSeq: number;
  pendingOps: number;
  closing: boolean;
  maxSnapshots: number;
  snapshotTtlS: number;
  checkpointTtlS?: number | null | undefined;
  sampleQueue: {
    queued: number;
    running: number;
  };
  utilization: TrainerUtilization;
  usage: TrainerUsage;
  maxCostUsd: number;
  reservedCostUsd: number;
  pricePerMillionTokens: number;
  calibratedLrs: Record<string, number>;
  idleTimeoutS: number;
  maxSeqLen: number;
  tokenizer: {
    repo: string | null;
    revision: string | null;
  } | null;
  templateRevision: string | null;
  stopTokenIds: number[] | null;
  queueMessage: string | null;
  fromArtifact: string | null;
  fromCheckpoint: string | null;
  lastCheckpoint: string | null;
  error: string | null;
  createdAt: string;
  closedAt: string | null;
  consoleUrl?: string | null | undefined;
}

export interface CreateTrainerRequest {
  model?: string | undefined;
  mode?: TrainerMode | undefined;
  fromArtifact?: string | undefined;
  fromCheckpoint?: string | undefined;
  adapter?: Partial<TrainerAdapter> | undefined;
  maxCostUsd: number;
  idleTimeoutS?: number | undefined;
  name?: string | undefined;
  autosaveEvery?: number | undefined;
  maxSnapshots?: number | undefined;
  snapshotTtlS?: number | undefined;
  checkpointTtlS?: number | undefined;
}

export interface CloseTrainerRequest {
  abort?: boolean | undefined;
}

export type SnapshotStatus = "pending" | "live" | "released";

export interface Snapshot {
  trainerId: string;
  seq: number;
  step: number | null;
  status: SnapshotStatus;
  createdAt: string;
  lastSampleAt: string | null;
  releasedAt: string | null;
}

export type TrainerOpLane = "train" | "sample";
export type TrainerOpStatus = "queued" | "running" | "done" | "failed";
export type TrainerOpType =
  | "forward_backward"
  | "forward"
  | "optim_step"
  | "sample"
  | "save_state"
  | "export"
  | "render"
  | "snapshot";

export interface TrainerOpError {
  code: string;
  message: string;
  [key: string]: unknown;
}

export interface TrainerLossMetrics {
  tokens: number;
  trainedTokens: number;
  tokenAccuracy: number;
  truncated?: number | undefined;
  klSampleTrain?: number | undefined;
  klSampleTrainV2?: number | undefined;
  sampleTrainMaxDiff?: number | undefined;
  entropy?: number | undefined;
  ratioMean?: number | undefined;
  ratioMax?: number | undefined;
  clipFraction?: number | undefined;
}

export interface ForwardBackwardResult {
  type: "forward_backward";
  loss: number;
  lossSum: number;
  weightSum: number;
  metrics: TrainerLossMetrics;
}

export interface ForwardResult {
  type: "forward";
  logprobs: Tensor[];
  loss: number | null;
  lossSum: number | null;
  weightSum: number | null;
  metrics: TrainerLossMetrics | null;
}

export interface OptimStepResult {
  type: "optim_step";
  step: number;
  gradNorm: number | null;
  skipped: boolean;
  lr?: number | undefined;
}

export interface SampledAssistantMessage {
  role: "assistant";
  content: string;
  reasoningContent?: string | undefined;
  toolCalls?:
    | Array<{
        id: string;
        type: "function";
        function: {
          name: string;
          arguments: string;
        };
      }>
    | undefined;
}

export interface TrainerSample {
  tokens: Tensor;
  logprobs: Tensor;
  topLogprobs?: TopLogprob[][] | undefined;
  tokenTexts?: string[] | undefined;
  text: string;
  finishReason: "stop" | "length" | "context_full";
  message: SampledAssistantMessage;
  parsed: boolean;
}

export interface SampleResult {
  type: "sample";
  results: Array<{
    promptTokens: Tensor;
    promptLogprobs?: Tensor | undefined;
    reset: boolean;
    samples: TrainerSample[];
  }>;
}

export interface SaveStateResult {
  type: "save_state";
  checkpoint: {
    id: string;
    step: number;
    expiresAt?: string | null | undefined;
    metadata?: Record<string, unknown> | undefined;
  };
}

export interface ExportResult {
  type: "export";
  artifact: Artifact;
}

export interface RenderResult {
  type: "render";
  data: Array<{
    tokens: Tensor;
    weights: Tensor;
    truncated: boolean;
    media?: MediaItem[] | undefined;
  }>;
}

export interface SnapshotResult {
  type: "snapshot";
  snapshot: {
    seq: number;
    step: number;
  };
}

export type TrainerOpResult =
  | ForwardBackwardResult
  | ForwardResult
  | OptimStepResult
  | SampleResult
  | SaveStateResult
  | ExportResult
  | RenderResult
  | SnapshotResult;

export interface TrainerOp {
  id: string;
  trainerId: string;
  seq: number | null;
  lane: TrainerOpLane;
  snapshotSeq: number | null;
  requestKey: string | null;
  type: TrainerOpType;
  status: TrainerOpStatus;
  result?: TrainerOpResult | undefined;
  resultUrl: string | null;
  error: TrainerOpError | null;
  usage: TrainerUsage;
  computeMs: number | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export type SamplePrompt =
  | {
      tokens: Tensor;
      media?: MediaItem[] | undefined;
    }
  | {
      messages: ChatMessage[];
      tools?: Array<Record<string, unknown>> | undefined;
      thinking?: "auto" | "on" | "off" | undefined;
    };

export interface SampleRequest {
  seq: number;
  prompts: SamplePrompt[];
  numSamples?: number | undefined;
  maxTokens: number;
  temperature?: number | undefined;
  topP?: number | undefined;
  topK?: number | null | undefined;
  topLogprobs?: number | undefined;
  promptLogprobs?: boolean | undefined;
  stop?: Array<string | number> | undefined;
  seed?: number | undefined;
  stream?: boolean | undefined;
  weights?: string | undefined;
}

export interface UpdateCheckpointRequest {
  ttlS?: number | null | undefined;
  metadata?: Record<string, unknown> | undefined;
}

export interface PageResult<T> {
  data: T[];
  nextCursor: string | null;
}

export interface SampleStreamDelta {
  seq: number;
  index: number;
  deltaText: string;
  deltaTokens: number[];
  deltaLogprobs: number[];
  done: boolean;
}

export type SampleStreamOutcome =
  | { kind: "done"; op: TrainerOp }
  | { kind: "error"; error: { code: string; message: string } }
  | { kind: "incomplete" };

export type TrainerCheckpoint = Checkpoint & {
  trainerId?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
};
