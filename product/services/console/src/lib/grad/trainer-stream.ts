import type { SampleResult, TrainerOp, TrainerOpError } from "@/lib/grad/types";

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
  | { kind: "error"; error: TrainerOpError }
  | { kind: "incomplete" };

export interface StreamFetchSession {
  baseURL: string;
  fetch: typeof globalThis.fetch;
}

const snakeToCamel = (key: string): string =>
  key.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());

/** Recursively converts snake_case wire objects (e.g. SSE done frames or S3 JSON) to camelCase. */
export const decodeWire = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(decodeWire);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextKey = snakeToCamel(k);
      // Preserve user-defined metadata/calibratedLrs/metrics keys verbatim.
      if (
        nextKey === "metadata" ||
        nextKey === "calibratedLrs" ||
        nextKey === "defaultSpec"
      ) {
        out[nextKey] = v;
      } else {
        out[nextKey] = decodeWire(v);
      }
    }
    return out;
  }
  return value;
};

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
  session: StreamFetchSession,
  trainerId: string,
  opId: string,
  onDelta: (delta: SampleStreamDelta) => void,
  options?: { signal?: AbortSignal | undefined; idleTimeoutMs?: number },
): Promise<SampleStreamOutcome> => {
  const signal = options?.signal;
  const idleTimeoutMs = options?.idleTimeoutMs ?? 90_000;
  const base = session.baseURL.replace(/\/+$/, "");

  let response: Response;
  try {
    response = await session.fetch(
      `${base}/v1/trainers/${encodeURIComponent(trainerId)}/ops/${encodeURIComponent(opId)}/stream`,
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
