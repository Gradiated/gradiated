import type { EvalMessage } from "@gradiated/contracts";

import type { DatasetRecord } from "@/lib/grad/types";

type Message = NonNullable<DatasetRecord["messages"]>[number];
type ToolCall = NonNullable<EvalMessage["tool_calls"]>[number];

const PREVIEW_CHARS = 280;

const clip = (text: string) =>
  text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1)}…` : text;

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  return content
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      if (typeof part !== "object" || part === null) return "";
      const record = part as Record<string, unknown>;
      if (typeof record.text === "string") return record.text;
      if (record.type === "image_url" || record.type === "image") {
        return "[image]";
      }
      if (record.type === "audio" || record.type === "input_audio") {
        return "[audio]";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
};

const lastOf = (
  messages: readonly Message[] | undefined,
  role: Message["role"],
) =>
  textOf(
    [...(messages ?? [])].reverse().find((message) => message.role === role)
      ?.content,
  );

const fieldText = (value: string | readonly Message[] | undefined) =>
  typeof value === "string"
    ? value
    : lastOf(value, "assistant") || lastOf(value, "user");

export interface RecordPreview {
  input: string;
  output: string;
}

export const recordPreview = (record: DatasetRecord): RecordPreview => {
  const messages = record.messages ?? record.input?.messages;
  const turns = record.output?.turns;

  const input =
    lastOf(messages, "user") || fieldText(record.prompt) || record.query || "";
  const output =
    lastOf(turns, "assistant") ||
    lastOf(messages, "assistant") ||
    fieldText(record.completion) ||
    fieldText(record.chosen) ||
    record.positive ||
    "";

  return { input: clip(input.trim()), output: clip(output.trim()) };
};

export const recordScores = (record: DatasetRecord) =>
  Object.entries(record.scores ?? {}).map(
    ([name, value]) =>
      `${name} ${Number.isInteger(value) ? value : value.toFixed(2)}`,
  );

const normalizeRole = (role: unknown): EvalMessage["role"] => {
  if (
    role === "system" ||
    role === "user" ||
    role === "assistant" ||
    role === "tool"
  ) {
    return role;
  }
  if (role === "developer") return "system";
  if (role === "function") return "tool";
  return "assistant";
};

const stringifyArgs = (args: unknown): string => {
  if (typeof args === "string") return args;
  if (args === undefined || args === null) return "{}";
  try {
    return JSON.stringify(args);
  } catch {
    return String(args);
  }
};

const normalizeToolCalls = (
  rawCalls: unknown,
  msgIndex: number,
): ToolCall[] | undefined => {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined;
  const out: ToolCall[] = [];
  rawCalls.forEach((raw, idx) => {
    if (typeof raw !== "object" || raw === null) return;
    const item = raw as Record<string, unknown>;
    const fn =
      typeof item.function === "object" && item.function !== null
        ? (item.function as Record<string, unknown>)
        : item;
    const name = typeof fn.name === "string" && fn.name ? fn.name : "tool";
    const id =
      typeof item.id === "string" && item.id
        ? item.id
        : `call_${msgIndex}_${idx}`;
    out.push({
      id,
      type: "function",
      function: {
        name,
        arguments: stringifyArgs(fn.arguments),
      },
    });
  });
  return out.length > 0 ? out : undefined;
};

const toEvalMessage = (raw: unknown, index: number): EvalMessage | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  const role = normalizeRole(m.role);
  const contentText = textOf(m.content);
  const content = contentText ? contentText : null;

  const reasoningRaw = m.reasoning ?? m.reasoning_content ?? m.reasoningContent;
  const reasoning =
    typeof reasoningRaw === "string" && reasoningRaw.trim()
      ? reasoningRaw
      : undefined;

  const toolCalls = normalizeToolCalls(m.tool_calls ?? m.toolCalls, index);
  const toolCallIdRaw = m.tool_call_id ?? m.toolCallId;
  const toolCallId =
    typeof toolCallIdRaw === "string" && toolCallIdRaw
      ? toolCallIdRaw
      : undefined;
  const name = typeof m.name === "string" && m.name ? m.name : undefined;
  const isError = m.is_error === true || m.isError === true ? true : undefined;

  return {
    role,
    content,
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(toolCalls !== undefined ? { tool_calls: toolCalls } : {}),
    ...(toolCallId !== undefined ? { tool_call_id: toolCallId } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(isError !== undefined ? { is_error: isError } : {}),
  };
};

const coerceMessages = (
  value: string | readonly unknown[] | undefined,
  defaultRole: EvalMessage["role"],
  untrained?: Set<EvalMessage>,
): EvalMessage[] => {
  if (typeof value === "string") {
    return value.trim() ? [{ role: defaultRole, content: value }] : [];
  }
  if (!Array.isArray(value)) return [];
  const out: EvalMessage[] = [];
  value.forEach((entry, idx) => {
    const msg = toEvalMessage(entry, idx);
    if (!msg) return;

    out.push(msg);
    if ((entry as { train?: unknown }).train === false) untrained?.add(msg);
  });
  return out;
};

export type RecordTraceView =
  | { kind: "trace"; messages: EvalMessage[]; untrained: Set<EvalMessage> }
  | {
      kind: "preference";
      chosen: EvalMessage[];
      rejected: EvalMessage[];
      untrained: Set<EvalMessage>;
    }
  | {
      kind: "retrieval";
      query: string;
      positive: string | null;
      negatives: string[];
    };

/**
 * Converts any `grad` DatasetRecord (agentic chat trajectories with tool calls/reasoning,
 * input/output turns, prompt+completion, query+positive, or chosen/rejected preference pairs)
 * into structured `EvalMessage[]` for Console's `TraceView`.
 */
export const recordToTraceView = (record: DatasetRecord): RecordTraceView => {
  const untrained = new Set<EvalMessage>();
  const promptPrefix = [
    ...coerceMessages(record.messages, "user", untrained),
    ...coerceMessages(record.input?.messages, "user", untrained),
    ...coerceMessages(record.prompt, "user", untrained),
  ];

  if (record.chosen !== undefined || record.rejected !== undefined) {
    return {
      kind: "preference",
      chosen: [
        ...promptPrefix,
        ...coerceMessages(record.chosen, "assistant", untrained),
      ],
      rejected: [
        ...promptPrefix,
        ...coerceMessages(record.rejected, "assistant", untrained),
      ],
      untrained,
    };
  }

  const messages: EvalMessage[] = [...promptPrefix];
  if (record.output?.turns?.length) {
    messages.push(
      ...coerceMessages(record.output.turns, "assistant", untrained),
    );
  }
  if (record.completion !== undefined) {
    messages.push(...coerceMessages(record.completion, "assistant", untrained));
  }
  if (messages.length === 0 && record.query) {
    return {
      kind: "retrieval",
      query: record.query,
      positive: record.positive ?? null,
      negatives: record.negatives ?? [],
    };
  }

  return { kind: "trace", messages, untrained };
};

export interface RecordDetails {
  scores: [string, number][];
  metrics: [string, number][];
  expectedOutput: string | null;
  tools: { name: string; description: string | null }[];
}

const asText = (value: unknown): string | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
};

const toolOf = (raw: Record<string, unknown>) => {
  const fn =
    typeof raw.function === "object" && raw.function !== null
      ? (raw.function as Record<string, unknown>)
      : raw;

  return {
    name: typeof fn.name === "string" && fn.name ? fn.name : "tool",
    description:
      typeof fn.description === "string" && fn.description
        ? fn.description
        : null,
  };
};

export const recordDetails = (record: DatasetRecord): RecordDetails => ({
  scores: Object.entries(record.scores ?? {}),
  metrics: Object.entries(record.metrics ?? {}),
  expectedOutput: asText(record.expectedOutput),
  tools: [...(record.tools ?? []), ...(record.input?.tools ?? [])].map(toolOf),
});

export interface RecordStats {
  kind: "trace" | "preference";
  turns: number;
  toolCalls: number;
  hasReasoning: boolean;
}

/** Summarizes structural properties of a record (tool calls, turns, preference pair) for row badges. */
export const recordStats = (record: DatasetRecord): RecordStats => {
  const view = recordToTraceView(record);
  if (view.kind === "retrieval") {
    return { kind: "trace", turns: 0, toolCalls: 0, hasReasoning: false };
  }

  const allMessages =
    view.kind === "preference"
      ? [...view.chosen, ...view.rejected]
      : view.messages;
  let toolCalls = 0;
  let hasReasoning = false;
  for (const msg of allMessages) {
    if (msg.tool_calls?.length) toolCalls += msg.tool_calls.length;
    if (msg.reasoning) hasReasoning = true;
  }
  return {
    kind: view.kind,
    turns:
      view.kind === "preference"
        ? Math.max(view.chosen.length, view.rejected.length)
        : view.messages.length,
    toolCalls,
    hasReasoning,
  };
};
