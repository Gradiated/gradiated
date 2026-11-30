import type { Artifact } from "@/lib/grad/types";
import type {
  CloseTrainerRequest,
  CreateTrainerRequest,
  MediaKind,
  MediaMime,
  MediaObject,
  PageResult,
  SampleRequest,
  SampleResult,
  SampleStreamDelta,
  SampleStreamOutcome,
  Snapshot,
  Trainer,
  TrainerCheckpoint,
  TrainerOp,
  UpdateCheckpointRequest,
} from "@/lib/grad/trainer-types";

export interface GradApiSession {
  baseURL: string;
  fetch: typeof globalThis.fetch;
}

export interface RequestOpts {
  signal?: AbortSignal | undefined;
}

export class GradHttpError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly detail: string | undefined;
  readonly title: string | undefined;

  constructor({
    status,
    code,
    detail,
    title,
  }: {
    status: number;
    code?: string | undefined;
    detail?: string | undefined;
    title?: string | undefined;
  }) {
    super(detail || title || `Request failed with status ${status}.`);
    this.name = "GradHttpError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.title = title;
  }
}

export const isSeqConflictError = (error: unknown): boolean => {
  if (error instanceof GradHttpError) {
    return error.status === 409 || error.code === "seq_conflict";
  }
  if (typeof error === "object" && error !== null) {
    const status =
      "status" in error && typeof error.status === "number"
        ? error.status
        : undefined;
    const code =
      "code" in error && typeof error.code === "string"
        ? error.code
        : undefined;
    return status === 409 || code === "seq_conflict";
  }
  return false;
};

export const isDefiniteClientError = (error: unknown): boolean => {
  const status =
    error instanceof GradHttpError
      ? error.status
      : typeof error === "object" &&
          error !== null &&
          "status" in error &&
          typeof error.status === "number"
        ? error.status
        : undefined;
  return (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
};

// Keys whose object values are arbitrary user/dynamic maps and must not have
// their child keys renamed between snake_case and camelCase.
const PASSTHROUGH_MAP_KEYS = new Set([
  "metadata",
  "calibrated_lrs",
  "calibratedLrs",
  "manifest",
  "scores",
  "eval_metrics",
  "evalMetrics",
  "pass_at_k",
  "passAtK",
  "recipe_params",
  "recipeParams",
  "filters",
  "tools",
  "content",
  "tool_calls",
  "toolCalls",
]);

const snakeToCamelKey = (key: string): string =>
  key.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

const camelToSnakeKey = (key: string): string =>
  key.replace(/[A-Z]/g, (ch) => `_${ch.toLowerCase()}`);

export const decodeWire = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(decodeWire);
  if (value === null || typeof value !== "object") return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const camel = snakeToCamelKey(k);
    out[camel] = PASSTHROUGH_MAP_KEYS.has(k) ? v : decodeWire(v);
  }
  return out;
};

export const encodeWire = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(encodeWire);
  if (value === null || typeof value !== "object") return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    const snake = camelToSnakeKey(k);
    out[snake] = PASSTHROUGH_MAP_KEYS.has(k) ? v : encodeWire(v);
  }
  return out;
};

const apiUrl = (
  baseURL: string,
  path: string,
  query?: Record<string, string | number | undefined>,
): string => {
  const base = baseURL.replace(/\/+$/, "");
  const url = new URL(`${base}${path}`);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url.toString();
};

const readErrorBody = async (
  response: Response,
): Promise<{ code?: string; detail?: string; title?: string }> => {
  const body = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!body || typeof body !== "object") return {};
  return {
    ...(typeof body.code === "string" ? { code: body.code } : {}),
    ...(typeof body.detail === "string"
      ? { detail: body.detail }
      : typeof body.message === "string"
        ? { detail: body.message }
        : {}),
    ...(typeof body.title === "string" ? { title: body.title } : {}),
  };
};

const requestJson = async <T>(
  session: GradApiSession,
  {
    method,
    path,
    query,
    body,
    signal,
  }: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    path: string;
    query?: Record<string, string | number | undefined> | undefined;
    body?: unknown;
    signal?: AbortSignal | undefined;
  },
): Promise<T> => {
  const headers: Record<string, string> = { Accept: "application/json" };
  let payload: string | undefined;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(encodeWire(body));
  }

  const response = await session.fetch(apiUrl(session.baseURL, path, query), {
    method,
    headers,
    ...(payload !== undefined ? { body: payload } : {}),
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    const parsed = await readErrorBody(response);
    throw new GradHttpError({ status: response.status, ...parsed });
  }

  const raw: unknown = await response.json();
  return decodeWire(raw) as T;
};

export const listTrainers = (
  session: GradApiSession,
  params: { limit?: number; cursor?: string; q?: string } = {},
  opts?: RequestOpts,
): Promise<PageResult<Trainer>> =>
  requestJson<PageResult<Trainer>>(session, {
    method: "GET",
    path: "/v1/trainers",
    query: {
      limit: params.limit,
      cursor: params.cursor,
      q: params.q,
    },
    signal: opts?.signal,
  });

export const getTrainer = (
  session: GradApiSession,
  id: string,
  opts?: RequestOpts,
): Promise<Trainer> =>
  requestJson<Trainer>(session, {
    method: "GET",
    path: `/v1/trainers/${encodeURIComponent(id)}`,
    signal: opts?.signal,
  });

export const createTrainer = (
  session: GradApiSession,
  body: CreateTrainerRequest,
  opts?: RequestOpts,
): Promise<Trainer> =>
  requestJson<Trainer>(session, {
    method: "POST",
    path: "/v1/trainers",
    body,
    signal: opts?.signal,
  });

export const closeTrainer = (
  session: GradApiSession,
  id: string,
  body: CloseTrainerRequest = {},
  opts?: RequestOpts,
): Promise<Trainer> =>
  requestJson<Trainer>(session, {
    method: "POST",
    path: `/v1/trainers/${encodeURIComponent(id)}/close`,
    body,
    signal: opts?.signal,
  });

export const listTrainerOps = (
  session: GradApiSession,
  id: string,
  params: { limit?: number; cursor?: string } = {},
  opts?: RequestOpts,
): Promise<PageResult<TrainerOp>> =>
  requestJson<PageResult<TrainerOp>>(session, {
    method: "GET",
    path: `/v1/trainers/${encodeURIComponent(id)}/ops`,
    query: { limit: params.limit, cursor: params.cursor },
    signal: opts?.signal,
  });

export const getTrainerOp = (
  session: GradApiSession,
  id: string,
  opId: string,
  params: { wait?: number } = {},
  opts?: RequestOpts,
): Promise<TrainerOp> =>
  requestJson<TrainerOp>(session, {
    method: "GET",
    path: `/v1/trainers/${encodeURIComponent(id)}/ops/${encodeURIComponent(opId)}`,
    query: { wait: params.wait },
    signal: opts?.signal,
  });

export const trainerSample = (
  session: GradApiSession,
  id: string,
  body: SampleRequest,
  opts?: RequestOpts,
): Promise<TrainerOp> =>
  requestJson<TrainerOp>(session, {
    method: "POST",
    path: `/v1/trainers/${encodeURIComponent(id)}/sample`,
    body,
    signal: opts?.signal,
  });

export const listTrainerSnapshots = (
  session: GradApiSession,
  id: string,
  opts?: RequestOpts,
): Promise<{ data: Snapshot[] }> =>
  requestJson<{ data: Snapshot[] }>(session, {
    method: "GET",
    path: `/v1/trainers/${encodeURIComponent(id)}/snapshots`,
    signal: opts?.signal,
  });

export const releaseTrainerSnapshot = (
  session: GradApiSession,
  id: string,
  seq: number,
  opts?: RequestOpts,
): Promise<Snapshot> =>
  requestJson<Snapshot>(session, {
    method: "DELETE",
    path: `/v1/trainers/${encodeURIComponent(id)}/snapshots/${encodeURIComponent(String(seq))}`,
    signal: opts?.signal,
  });

export const updateCheckpoint = (
  session: GradApiSession,
  id: string,
  body: UpdateCheckpointRequest,
  opts?: RequestOpts,
): Promise<TrainerCheckpoint> =>
  requestJson<TrainerCheckpoint>(session, {
    method: "PATCH",
    path: `/v1/checkpoints/${encodeURIComponent(id)}`,
    body,
    signal: opts?.signal,
  });

export const uploadMedia = (
  session: GradApiSession,
  body: { kind: MediaKind; mime: MediaMime; data: string },
  opts?: RequestOpts,
): Promise<MediaObject> =>
  requestJson<MediaObject>(session, {
    method: "POST",
    path: "/v1/media",
    body,
    signal: opts?.signal,
  });

export const listArtifacts = (
  session: GradApiSession,
  params: { limit?: number; cursor?: string } = {},
  opts?: RequestOpts,
): Promise<PageResult<Artifact>> =>
  requestJson<PageResult<Artifact>>(session, {
    method: "GET",
    path: "/v1/artifacts",
    query: { limit: params.limit, cursor: params.cursor },
    signal: opts?.signal,
  });

export const safeHttpUrl = (url: string | null | undefined): string | null => {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
};

export const fetchExternalSampleResult = async (
  url: string | null | undefined,
  signal?: AbortSignal,
  fetchImpl: typeof globalThis.fetch = (input, init) =>
    globalThis.fetch(input, init),
): Promise<SampleResult | undefined> => {
  const target = safeHttpUrl(url);
  if (!target) return undefined;
  const response = await fetchImpl(target, {
    credentials: "omit",
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) return undefined;
  return decodeWire(await response.json()) as SampleResult;
};

// ------------------------------------------------------------ SSE streaming

interface ParsedSseMessage {
  id?: string;
  event?: string;
  data: string;
}

const parseSseFrame = (frame: string): ParsedSseMessage | null => {
  let id: string | undefined;
  let event: string | undefined;
  const dataLines: string[] = [];

  for (const line of frame.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon >= 0 ? line.slice(0, colon) : line;
    const value = colon >= 0 ? line.slice(colon + 1).replace(/^ /, "") : "";

    if (field === "id") id = value;
    else if (field === "event") event = value;
    else if (field === "data") dataLines.push(value);
  }

  if (dataLines.length === 0) return null;
  return {
    ...(id !== undefined ? { id } : {}),
    ...(event !== undefined ? { event } : {}),
    data: dataLines.join("\n"),
  };
};

const readWithTimeout = <T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> => {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason ?? new DOMException("Aborted", "AbortError"),
    );
  }

  return new Promise<T>((resolve, reject) => {
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            cleanup();
            reject(new Error("SSE idle timeout"));
          }, timeoutMs)
        : undefined;

    const onAbort = () => {
      cleanup();
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };

    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (error: unknown) => {
        cleanup();
        reject(error);
      },
    );
  });
};

/**
 * Streams incremental token deltas from `GET /v1/trainers/{id}/ops/{op_id}/stream`
 * using `session.fetch` (so `Authorization: Bearer ...` stays in headers, never query strings).
 * Handles Valkey/Redis Stream IDs (`<ms>-<seq>`), plain integer IDs, and opaque string IDs.
 * Returns `{ kind: "incomplete" }` if SSE drops or is unavailable so callers fall back to polling.
 */
export const streamSampleOp = async (
  session: GradApiSession,
  trainerId: string,
  opId: string,
  onDelta: (delta: SampleStreamDelta) => void,
  options?: { signal?: AbortSignal | undefined; idleTimeoutMs?: number },
): Promise<SampleStreamOutcome> => {
  const signal = options?.signal;
  const idleTimeoutMs = options?.idleTimeoutMs ?? 90_000;

  let response: Response;
  try {
    response = await session.fetch(
      apiUrl(
        session.baseURL,
        `/v1/trainers/${encodeURIComponent(trainerId)}/ops/${encodeURIComponent(opId)}/stream`,
      ),
      {
        method: "GET",
        headers: { Accept: "text/event-stream" },
        ...(signal ? { signal } : {}),
      },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "incomplete" };
  }

  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    return { kind: "incomplete" };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastSeq = 0;
  let lastStreamId: readonly [number, number] | undefined;
  let lastEventId: string | undefined;

  const handleFrame = (frame: string): SampleStreamOutcome | null => {
    const msg = parseSseFrame(frame);
    if (!msg || !msg.data) return null;

    let raw: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(msg.data);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return null;
      }
      raw = parsed as Record<string, unknown>;
    } catch {
      return null;
    }

    const ev = msg.event || "delta";
    if (ev === "delta" || ev === "message") {
      const rawId = msg.id?.trim() ?? "";
      let seq: number;
      const streamMatch = /^(\d+)-(\d+)$/.exec(rawId);
      if (streamMatch) {
        const cur: readonly [number, number] = [
          Number(streamMatch[1]),
          Number(streamMatch[2]),
        ];
        if (
          lastStreamId &&
          (cur[0] < lastStreamId[0] ||
            (cur[0] === lastStreamId[0] && cur[1] <= lastStreamId[1]))
        ) {
          return null;
        }
        lastStreamId = cur;
        lastEventId = rawId;
        seq = lastSeq + 1;
      } else if (rawId && /^\d+$/.test(rawId)) {
        seq = Number(rawId);
        if (seq <= lastSeq) return null;
        lastEventId = rawId;
      } else {
        if (rawId && rawId === lastEventId) return null;
        if (rawId) lastEventId = rawId;
        seq = lastSeq + 1;
      }
      lastSeq = seq;
      onDelta({
        seq,
        index: Number(raw.index ?? 0),
        deltaText: typeof raw.delta_text === "string" ? raw.delta_text : "",
        deltaTokens: Array.isArray(raw.delta_tokens)
          ? raw.delta_tokens.map(Number)
          : [],
        deltaLogprobs: Array.isArray(raw.delta_logprobs)
          ? raw.delta_logprobs.map(Number)
          : [],
        done: Boolean(raw.done),
      });
      return null;
    }

    if (ev === "done") {
      return { kind: "done", op: decodeWire(raw) as TrainerOp };
    }

    if (ev === "error") {
      const nested =
        raw.error && typeof raw.error === "object" && !Array.isArray(raw.error)
          ? (raw.error as Record<string, unknown>)
          : raw;
      return {
        kind: "error",
        error: {
          code: typeof nested.code === "string" ? nested.code : "op_failed",
          message:
            typeof nested.message === "string"
              ? nested.message
              : "Sample op failed.",
        },
      };
    }

    return null;
  };

  try {
    for (;;) {
      const { value, done } = await readWithTimeout(
        reader.read(),
        idleTimeoutMs,
        signal,
      );
      if (done) {
        buffer += decoder.decode();
        break;
      }

      buffer = (buffer + decoder.decode(value, { stream: true })).replaceAll(
        "\r\n",
        "\n",
      );
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const outcome = handleFrame(frame);
        if (outcome) return outcome;
      }
    }

    if (buffer.trim()) {
      const outcome = handleFrame(buffer);
      if (outcome) return outcome;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "incomplete" };
  } finally {
    void reader.cancel().catch(() => {});
  }

  return { kind: "incomplete" };
};
