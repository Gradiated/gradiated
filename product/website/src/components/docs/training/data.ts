/* Facts the training widgets compute with. Each block names the grad source it
   mirrors, so a change there has one obvious place to land here. */

export const SDK_LANGUAGES = [
  "Python",
  "TypeScript",
  "Go",
  "Rust",
  "CLI",
] as const;

export type SdkLanguage = (typeof SDK_LANGUAGES)[number];

export const isSdkLanguage = (value: unknown): value is SdkLanguage =>
  SDK_LANGUAGES.includes(value as SdkLanguage);

/* grad server/api/src/catalog.ts (BUILTIN_MODELS). Prices are placeholders. */
export type CatalogModel = {
  id: string;
  price: number;
  maxContext: number;
  /* The recipes it trains (its calibrated_lrs); none: eval and judge only. */
  recipes: RecipeKind[];
  defaultFor: RecipeKind[];
  /* min_gpu_memory_gb. */
  gpuGb: number | null;
  template: string;
};

export type RecipeKind =
  | "sft"
  | "dpo"
  | "grpo"
  | "router"
  | "decision"
  | "cartridge"
  | "embedding"
  | "distill"
  | "reward";

const QWEN3_SMALL: RecipeKind[] = [
  "sft",
  "dpo",
  "grpo",
  "decision",
  "distill",
  "reward",
];
const QWEN3_LARGE: RecipeKind[] = [
  "sft",
  "dpo",
  "grpo",
  "cartridge",
  "distill",
  "reward",
];
const MULTIMODAL_RECIPES: RecipeKind[] = [
  "sft",
  "dpo",
  "grpo",
  "distill",
  "reward",
];

const model = (
  id: string,
  price: number,
  maxContext: number,
  gpuGb: number | null,
  template: string,
  recipes: RecipeKind[],
  defaultFor: RecipeKind[] = [],
): CatalogModel => ({
  id,
  price,
  maxContext,
  recipes,
  defaultFor,
  gpuGb,
  template,
});

// prettier-ignore
export const CATALOG: CatalogModel[] = [
  model("qwen/qwen3-0.6b", 0.15, 32_768, 8, "qwen3@3", QWEN3_SMALL),
  model("qwen/qwen3-1.7b", 0.22, 32_768, 12, "qwen3@3", QWEN3_SMALL),
  model("qwen/qwen3-4b", 0.3, 32_768, 20, "qwen3@3", QWEN3_LARGE, ["distill"]),
  model("qwen/qwen3-8b", 0.4, 32_768, 36, "qwen3@3", QWEN3_LARGE, ["sft", "dpo", "grpo", "cartridge", "reward"]),
  model("qwen/qwen3-14b", 0.7, 32_768, 56, "qwen3@3", QWEN3_LARGE),
  model("qwen/qwen3-32b", 1.2, 32_768, 96, "qwen3@3", []),
  model("qwen/qwen3.5-0.8b", 0.15, 262_144, 12, "qwen3.5@1", MULTIMODAL_RECIPES),
  model("qwen/qwen3.5-2b", 0.22, 262_144, 16, "qwen3.5@1", [...MULTIMODAL_RECIPES, "router"], ["router"]),
  model("qwen/qwen3.5-4b", 0.3, 262_144, 28, "qwen3.5@1", MULTIMODAL_RECIPES),
  model("qwen/qwen3.5-9b", 0.45, 262_144, 40, "qwen3.5@1", MULTIMODAL_RECIPES),
  model("qwen/qwen3.8-27b", 1.0, 262_144, 76, "qwen3.8@1", MULTIMODAL_RECIPES),
  model("qwen/qwen3.6-35b-a3b", 1.2, 262_144, 76, "qwen3.6@1", MULTIMODAL_RECIPES),
  model("google/gemma-4-e2b-it", 0.22, 131_072, 24, "gemma4-e@1", MULTIMODAL_RECIPES),
  model("google/gemma-4-e4b-it", 0.3, 131_072, 32, "gemma4-e@1", MULTIMODAL_RECIPES),
  model("google/gemma-4-12b-it", 0.6, 262_144, 48, "gemma4@1", MULTIMODAL_RECIPES),
  model("google/gemma-4-26b-a4b-it", 0.9, 262_144, 68, "gemma4@1", MULTIMODAL_RECIPES),
  model("google/gemma-4-31b-it", 1.2, 262_144, 96, "gemma4@1", []),
  model("gradiated/linden-1", 0.2, 16_384, null, "systemone@1", ["decision"], ["decision"]),
  model("baai/bge-small-en-v1.5", 0.08, 512, 4, "bge@1", ["embedding"], ["embedding"]),
  model("baai/bge-base-en-v1.5", 0.1, 512, 4, "bge@1", ["embedding"]),
  model("baai/bge-large-en-v1.5", 0.15, 512, 8, "bge@1", ["embedding"]),
  model("baai/bge-m3", 0.2, 8_192, 16, "bge@1", ["embedding"]),
  model("nomic-ai/nomic-embed-text-v1.5", 0.1, 8_192, 8, "nomic@1", ["embedding"]),
  model("qwen/qwen3-embedding-0.6b", 0.2, 32_768, 16, "qwen3-embedding@1", ["embedding"]),
];

const FALLBACK = CATALOG[3];

export const catalogModel = (id: string): CatalogModel =>
  CATALOG.find((entry) => entry.id === id) ?? FALLBACK;

export const defaultModelFor = (kind: RecipeKind): CatalogModel =>
  CATALOG.find((entry) => entry.defaultFor.includes(kind)) ?? FALLBACK;

/* A port of grad's server/api/src/render.ts (templates.py render_chat): the
   same text and trained spans for each template revision, without a record's
   `tools` list. Spans also say which message they belong to, for the widget. */
export const estimateTextTokens = (text: string, charsPerToken = 4): number => {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  return Math.max(1, Math.ceil(trimmed.length / charsPerToken));
};

export const TEMPLATE_REVISIONS = [
  "qwen3@3",
  "qwen3.5@1",
  "qwen3.6@1",
  "qwen3.8@1",
  "gemma4@1",
  "gemma4-e@1",
] as const;

export type TemplateRevision = (typeof TEMPLATE_REVISIONS)[number];

export type ToolCall = {
  id?: string;
  type?: "function";
  function: { name: string; arguments: Record<string, unknown> | string };
};

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  train?: boolean;
  reasoning_content?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
};

export type RenderOptions = {
  template?: TemplateRevision;
  train_on: "last" | "all_assistant";
  thinking: "auto" | "on" | "off";
  preserve_thinking: boolean;
  /* The base's catalog chars_per_token (default 4), as plans use. */
  charsPerToken?: number;
};

/* A header opens a message; a frame is template text no message wrote. */
export type RenderedSpan = {
  text: string;
  trained: boolean;
  tokens: number;
  kind: "header" | "body" | "frame";
  message: number;
  stripped?: string;
};

export type Rendered =
  | {
      ok: true;
      spans: RenderedSpan[];
      totalTokens: number;
      trainedTokens: number;
    }
  | { ok: false; error: string };

class RenderConflict extends Error {}

const HEADER_TOKENS = 3;

const stripNewlines = (text: string, end: "start" | "end" | "both"): string => {
  let out = text;
  if (end !== "end") out = out.replace(/^\n+/, "");
  if (end !== "start") out = out.replace(/\n+$/, "");

  return out;
};

/* (reasoning, answer, what the answer lost): `reasoning_content`, else what
   comes before a </think>. */
const splitReasoning = (message: ChatMessage): [string, string, string] => {
  const { content } = message;
  if (typeof message.reasoning_content === "string") {
    return [message.reasoning_content, content, ""];
  }
  if (!content.includes("</think>")) return ["", content, ""];

  const [head] = content.split("</think>") as [string];
  const before = stripNewlines(head, "end");
  const answer = stripNewlines(content.split("</think>").at(-1) ?? "", "start");

  return [
    stripNewlines(before.split("<think>").at(-1) ?? "", "start"),
    answer,
    content.slice(0, content.length - answer.length),
  ];
};

/* tool_calls and their arguments as the template's `tojson` writes them. */
const toJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(toJson).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);

    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${toJson(v)}`).join(", ")}}`;
  }

  return JSON.stringify(value) ?? "null";
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isToolResponse = (text: string): boolean =>
  text.startsWith("<tool_response>") && text.endsWith("</tool_response>");

/* The last user turn that isn't a tool response (the template's last_query_index). */
const lastQueryIndex = (messages: readonly ChatMessage[]): number => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message.role === "user" && !isToolResponse(message.content)) return i;
  }

  return -1;
};

/* The spans and their token estimates. `piece` estimates its parts as one
   text, like each of grad's emit() calls, and gives the last part the rest. */
const spanWriter = (charsPerToken?: number) => {
  const spans: RenderedSpan[] = [];
  const special =
    /<\|[a-z_"]*\|?>|<[a-z_]+\|>|<bos>|<\/?think>|<\/?tool_call>|<\/?tool_response>/g;
  const estimate = (text: string) =>
    (text.match(special)?.length ?? 0) +
    estimateTextTokens(text.replace(special, ""), charsPerToken);

  type Part = { text: string; kind?: RenderedSpan["kind"]; stripped?: string };
  const piece = (
    message: number,
    parts: Part[],
    trained = false,
    tokens = estimate(parts.map((part) => part.text).join("")),
  ) => {
    let left = tokens;
    parts.forEach((part, i) => {
      // An empty header still marks where its message starts.
      if (!part.text && !part.stripped && part.kind !== "header") return;
      const own =
        i === parts.length - 1 ? left : Math.min(left, estimate(part.text));
      left -= own;
      spans.push({
        text: part.text,
        trained,
        tokens: own,
        kind: message < 0 ? "frame" : (part.kind ?? "body"),
        message,
        ...(part.stripped ? { stripped: part.stripped } : {}),
      });
    });
  };
  const header = (message: number, text: string, tokens?: number) =>
    piece(message, [{ text, kind: "header" }], false, tokens);
  const body = (
    message: number,
    text: string,
    trained = false,
    stripped?: string,
    tokens?: number,
  ) => piece(message, [{ text, stripped }], trained, tokens);

  return { spans, piece, header, body };
};

type Writer = ReturnType<typeof spanWriter>;

type Turn = {
  trained: boolean;
  reasoning: string;
  content: string;
  stripped: string;
};

/* Python's str.strip() (Jinja's trim): its whitespace set, not JavaScript's. */
const pyStrip = (text: string): string =>
  text.replace(
    /^[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\t\n\v\f\r\x1c-\x1f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g,
    "",
  );

/* Jinja's |string of a JSON value: Python's str (True, None). */
const pyString = (value: unknown): string =>
  typeof value === "string"
    ? value
    : value === true
      ? "True"
      : value === false
        ? "False"
        : value === null || value === undefined
          ? "None"
          : String(value);

/* Every assistant message's reasoning, content and whether it trains (templates.py _assistant_turns). */
const assistantTurns = (
  recordId: string,
  messages: readonly ChatMessage[],
  options: RenderOptions,
): Map<number, Turn> => {
  let last = -1;
  messages.forEach((message, i) => {
    if (message.role === "assistant") last = i;
  });
  const turns = new Map<number, Turn>();
  messages.forEach((message, i) => {
    if (message.role !== "assistant") {
      if (message.train === true) {
        throw new RenderConflict(
          `Record '${recordId}': only assistant turns can be trained (message ${i} is '${message.role}').`,
        );
      }
      return;
    }
    const trained =
      message.train ?? (options.train_on === "all_assistant" || i === last);
    const [raw, content, stripped] = splitReasoning(message);
    const reasoning = pyStrip(raw);
    if (trained && options.thinking === "off" && reasoning) {
      throw new RenderConflict(
        `Record '${recordId}' message ${i} contains reasoning but thinking='off'.`,
      );
    }
    if (trained && options.thinking === "on" && !reasoning) {
      throw new RenderConflict(
        `Record '${recordId}' message ${i} has no <think> reasoning but thinking='on'.`,
      );
    }
    turns.set(i, {
      trained,
      reasoning,
      content: pyStrip(content),
      stripped: stripped || (raw ? `<think>${raw}</think>` : ""),
    });
  });

  return turns;
};

/* The served request's enable_thinking: on when a trained answer reasons (auto) or thinking is on. */
const enableThinking = (
  turns: Map<number, Turn>,
  options: RenderOptions,
): boolean =>
  options.thinking === "auto"
    ? [...turns.values()].some((turn) => turn.trained && turn.reasoning)
    : options.thinking === "on";

const toolCallParts = (recordId: string, call: ToolCall): [string, unknown] => {
  if (!isRecord(call)) {
    throw new RenderConflict(
      `Record '${recordId}': tool_calls entries must be objects.`,
    );
  }
  const fn = (call.function ?? call) as Record<string, unknown>;
  let args = fn.arguments;
  if (typeof args === "string" && args.trim()) {
    try {
      args = JSON.parse(args);
    } catch {
      throw new RenderConflict(
        `Record '${recordId}': tool call arguments are not JSON.`,
      );
    }
  }

  return [String(fn.name ?? ""), args];
};

/* The Qwen3 template (qwen3@3). */
const renderQwen3 = (
  recordId: string,
  messages: readonly ChatMessage[],
  options: RenderOptions,
  out: Writer,
): void => {
  const lastQuery = lastQueryIndex(messages);
  const queryIndex = lastQuery < 0 ? messages.length - 1 : lastQuery;
  let lastAssistant = -1;
  messages.forEach((message, index) => {
    if (message.role === "assistant") lastAssistant = index;
  });
  const n = messages.length;

  for (const [i, message] of messages.entries()) {
    const { role } = message;
    if (message.train === true && role !== "assistant") {
      throw new RenderConflict(
        `Record '${recordId}': only assistant turns can be trained (message ${i} is '${role}').`,
      );
    }

    if (role === "tool") {
      if (i === 0 || messages[i - 1].role !== "tool") {
        out.header(i, "<|im_start|>user", 2);
      }
      out.body(
        i,
        `\n<tool_response>\n${message.content}\n</tool_response>`,
        false,
        undefined,
        estimateTextTokens(message.content, options.charsPerToken) + 5,
      );
      if (i === n - 1 || messages[i + 1].role !== "tool") {
        out.body(i, "<|im_end|>\n", false, undefined, 2);
      }
      continue;
    }

    out.header(i, `<|im_start|>${role}\n`, HEADER_TOKENS);
    if (role !== "assistant") {
      out.body(
        i,
        `${message.content}<|im_end|>\n`,
        false,
        undefined,
        estimateTextTokens(message.content, options.charsPerToken) + 2,
      );
      continue;
    }

    const trained =
      message.train ??
      (options.train_on === "all_assistant" || i === lastAssistant);
    const [reasoning, content, block] = splitReasoning(message);
    const hasReasoning = reasoning.trim().length > 0;
    if (trained && options.thinking === "off" && hasReasoning) {
      throw new RenderConflict(
        `Record '${recordId}' message ${i} contains reasoning but thinking='off'.`,
      );
    }
    if (trained && options.thinking === "on" && !hasReasoning) {
      throw new RenderConflict(
        `Record '${recordId}' message ${i} has no <think> reasoning but thinking='on'.`,
      );
    }

    const showThink =
      (i > queryIndex && (i === n - 1 || reasoning.length > 0)) ||
      (options.preserve_thinking && hasReasoning);
    if (showThink) {
      const think = stripNewlines(reasoning, "both");
      out.body(
        i,
        `<think>\n${think}\n</think>\n\n`,
        trained && hasReasoning,
        undefined,
        4 + estimateTextTokens(think, options.charsPerToken),
      );
    }
    const calls = (message.tool_calls ?? [])
      .map((call, k) => {
        if (!isRecord(call)) {
          throw new RenderConflict(
            `Record '${recordId}': tool_calls entries must be objects.`,
          );
        }
        const fn = (call.function ?? call) as Record<string, unknown>;
        const args = fn.arguments ?? {};
        const text = `<tool_call>\n{"name": "${String(fn.name ?? "")}", "arguments": ${typeof args === "string" ? args : toJson(args)}}\n</tool_call>`;

        return (k === 0 && content) || k > 0 ? `\n${text}` : text;
      })
      .join("");
    const answer = `${content}${calls}`;
    out.body(
      i,
      `${answer}<|im_end|>`,
      trained,
      !showThink && block ? block : undefined,
      estimateTextTokens(answer, options.charsPerToken) + 1,
    );
    out.body(i, "\n", false, undefined, 1);
  }
};

const QWEN38_REASONING =
  "Reasoning effort is set to xhigh. Please think carefully through the task, validate key assumptions, consider " +
  "plausible alternatives, and prioritize correctness, consistency, and clarity in the final answer.";

/* templates.py _render_qwen35: Qwen3.5 / 3.6 / 3.8's chat_template.jinja. */
const renderQwen35 = (
  recordId: string,
  messages: readonly ChatMessage[],
  options: RenderOptions,
  version: number,
  out: Writer,
): void => {
  const turns = assistantTurns(recordId, messages, options);
  const text = messages.map((message) => pyStrip(message.content));
  const instructions =
    version >= 38 && enableThinking(turns, options) ? QWEN38_REASONING : "";
  const firstIsSystem = messages[0]?.role === "system";
  const system = firstIsSystem ? text[0] : "";
  const owner = firstIsSystem ? 0 : -1;
  if ((version < 38 && firstIsSystem) || system || instructions) {
    out.piece(owner, [
      { text: "<|im_start|>system\n", kind: "header" },
      {
        text: instructions && system ? `${instructions}\n\n` : instructions,
        kind: "frame",
      },
      { text: `${system}<|im_end|>\n` },
    ]);
  }

  const lastQuery = lastQueryIndex(
    messages.map((message, i) => ({ ...message, content: text[i] })),
  );
  if (lastQuery < 0) {
    throw new RenderConflict(`Record '${recordId}' has no user message.`);
  }
  const n = messages.length;
  messages.forEach((message, i) => {
    const { role } = message;
    if (role === "system") {
      if (i !== 0) {
        throw new RenderConflict(
          `Record '${recordId}': a system message must come first (message ${i}).`,
        );
      }
    } else if (role === "user") {
      out.piece(i, [
        { text: "<|im_start|>user\n", kind: "header" },
        { text: `${text[i]}<|im_end|>\n` },
      ]);
    } else if (role === "tool") {
      if (i > 0 && messages[i - 1].role !== "tool") {
        out.header(i, "<|im_start|>user");
      }
      out.body(i, `\n<tool_response>\n${text[i]}\n</tool_response>`);
      if (i === n - 1 || messages[i + 1].role !== "tool") {
        out.body(i, "<|im_end|>\n");
      }
    } else {
      const turn = turns.get(i) as Turn;
      out.header(i, "<|im_start|>assistant\n");
      const showThink =
        i > lastQuery || options.preserve_thinking || version >= 38;
      if (showThink) {
        out.body(
          i,
          `<think>\n${turn.reasoning}\n</think>\n\n`,
          turn.trained && turn.reasoning.length > 0,
        );
      }
      const calls = (message.tool_calls ?? []).map((call, k) => {
        const [name, args] = toolCallParts(recordId, call);
        const head = k === 0 ? (turn.content ? "\n\n" : "") : "\n";
        const params = isRecord(args)
          ? Object.entries(args)
              .map(([key, value]) => {
                const shown =
                  typeof value === "string"
                    ? value
                    : version >= 36 ||
                        (typeof value === "object" && value !== null)
                      ? toJson(value)
                      : pyString(value);

                return `<parameter=${key}>\n${shown}\n</parameter>\n`;
              })
              .join("")
          : "";

        return `${head}<tool_call>\n<function=${name}>\n${params}</function>\n</tool_call>`;
      });
      out.body(
        i,
        `${turn.content}${calls.join("")}<|im_end|>`,
        turn.trained,
        !showThink && turn.reasoning ? turn.stripped : undefined,
      );
      out.body(i, "\n");
    }
  });
};

/* Jinja's dictsort: by key, case-insensitively. */
const dictsort = (value: Record<string, unknown>): Array<[string, unknown]> =>
  Object.entries(value).sort(([a], [b]) => {
    const x = a.toLowerCase();
    const y = b.toLowerCase();

    return x < y ? -1 : x > y ? 1 : 0;
  });

const Q = '<|"|>';

/* Gemma 4's format_argument macro. */
const gemmaArg = (value: unknown, escapeKeys = true): string => {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return `${Q}${value}${Q}`;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) {
    return `[${value.map((v) => gemmaArg(v, escapeKeys)).join(",")}]`;
  }
  if (isRecord(value)) {
    return `{${dictsort(value)
      .map(
        ([k, v]) =>
          `${escapeKeys ? `${Q}${k}${Q}` : k}:${gemmaArg(v, escapeKeys)}`,
      )
      .join(",")}}`;
  }

  return String(value);
};

const gemmaStripThinking = (text: string): string =>
  pyStrip(
    text
      .split("<channel|>")
      .map((part) =>
        part.includes("<|channel>") ? part.split("<|channel>")[0] : part,
      )
      .join(""),
  );

/* templates.py _render_gemma4: Gemma 4's chat_template.jinja. */
const renderGemma4 = (
  recordId: string,
  messages: readonly ChatMessage[],
  options: RenderOptions,
  small: boolean,
  out: Writer,
): void => {
  const turns = assistantTurns(recordId, messages, options);
  const thinkingOn = enableThinking(turns, options);
  out.body(-1, "<bos>");
  const firstIsSystem = messages[0]?.role === "system";
  if (thinkingOn || firstIsSystem) {
    out.piece(firstIsSystem ? 0 : -1, [
      { text: "<|turn>system\n", kind: "header" },
      { text: thinkingOn ? "<|think|>\n" : "", kind: "frame" },
      {
        text: `${firstIsSystem ? pyStrip(messages[0].content) : ""}<turn|>\n`,
      },
    ]);
  }
  const loop = messages
    .map((message, index) => ({ message, index }))
    .slice(firstIsSystem ? 1 : 0);
  let lastUser = -1;
  loop.forEach(({ message }, k) => {
    if (message.role === "user") lastUser = k;
  });
  let finalTrained = -1;
  turns.forEach((turn, i) => {
    if (turn.trained) finalTrained = Math.max(finalTrained, i);
  });
  let prevRole: string | null = null;
  loop.forEach(({ message, index }, k) => {
    const { role } = message;
    if (role === "tool") return;
    if (role === "system") {
      throw new RenderConflict(
        `Record '${recordId}': a system message must come first (message ${index}).`,
      );
    }
    let prevType: string | null = null;
    const turn = turns.get(index);
    const trained = turn?.trained ?? false;
    // A model message right after another continues its turn: no header of its own.
    out.header(
      index,
      role === "assistant" && prevRole === "assistant"
        ? ""
        : `<|turn>${role === "assistant" ? "model" : role}\n`,
    );
    const calls = role === "assistant" ? (message.tool_calls ?? []) : [];
    let stripped: string | undefined;
    if (turn) {
      if (
        turn.reasoning &&
        (k > lastUser || (options.preserve_thinking && calls.length > 0))
      ) {
        out.body(
          index,
          `<|channel>thought\n${turn.reasoning}\n<channel|>`,
          trained,
        );
      } else if (
        index === finalTrained &&
        !turn.reasoning &&
        !small &&
        prevRole !== "assistant"
      ) {
        out.body(index, "<|channel>thought\n<channel|>");
      } else if (turn.reasoning) {
        stripped = turn.stripped;
      }
    }
    const names: Array<[unknown, string]> = [];
    if (calls.length > 0) {
      const text = calls.map((call) => {
        const [name, args] = toolCallParts(recordId, call);
        names.push([call.id, name]);
        if (args !== null && args !== undefined && !isRecord(args)) {
          throw new RenderConflict(
            `Record '${recordId}': tool call arguments must be a JSON object.`,
          );
        }
        const fields = dictsort(isRecord(args) ? args : {})
          .map(([key, v]) => `${key}:${gemmaArg(v, false)}`)
          .join(",");

        return `<|tool_call>call:${name}{${fields}}<tool_call|>`;
      });
      out.body(index, text.join(""), trained, stripped);
      stripped = undefined;
      prevType = "tool_call";
    }
    let answered = false;
    if (calls.length > 0) {
      for (let j = index + 1; j < messages.length; j += 1) {
        const follow = messages[j];
        if (follow.role !== "tool") break;
        let name = follow.name || "unknown";
        for (const [id, callName] of names) {
          if (id === follow.tool_call_id) name = callName;
        }
        out.body(index, "<|tool_response>", trained);
        out.body(
          j,
          `response:${name}{value:${gemmaArg(follow.content, false)}}<tool_response|>`,
        );
        answered = true;
        prevType = "tool_response";
      }
    }
    const content = turn
      ? gemmaStripThinking(turn.content)
      : pyStrip(message.content);
    const nextRole =
      loop.slice(k + 1).find(({ message: m }) => m.role !== "tool")?.message
        .role ?? null;
    const continues =
      role === "assistant" &&
      nextRole === "assistant" &&
      (calls.length === 0 || answered);
    out.body(index, content, trained, stripped);
    if (prevType === "tool_call" && !answered) {
      out.body(index, "<|tool_response>", trained);
    } else if (!continues && !(answered && !content && nextRole === null)) {
      out.body(index, "<turn|>", trained);
      out.body(index, "\n");
    }
    prevRole = role;
  });
};

const QWEN35_VERSIONS: Partial<Record<TemplateRevision, number>> = {
  "qwen3.5@1": 35,
  "qwen3.6@1": 36,
  "qwen3.8@1": 38,
};

export const renderMessages = (
  recordId: string,
  messages: readonly ChatMessage[],
  options: RenderOptions,
): Rendered => {
  const template = options.template ?? "qwen3@3";
  const out = spanWriter(options.charsPerToken);
  try {
    const version = QWEN35_VERSIONS[template];
    if (version !== undefined) {
      renderQwen35(recordId, messages, options, version, out);
    } else if (template === "gemma4@1" || template === "gemma4-e@1") {
      renderGemma4(recordId, messages, options, template === "gemma4-e@1", out);
    } else {
      renderQwen3(recordId, messages, options, out);
    }
  } catch (error) {
    if (error instanceof RenderConflict)
      return { ok: false, error: error.message };
    throw error;
  }

  const { spans } = out;
  const totalTokens = spans.reduce((sum, span) => sum + span.tokens, 0);
  const trainedTokens = spans.reduce(
    (sum, span) => sum + (span.trained ? span.tokens : 0),
    0,
  );

  return { ok: true, spans, totalTokens, trainedTokens };
};

/* grad server/api/src/planner.ts: split, steps, tokens and cost. */
export type PlanInput = {
  records: number;
  tokensPerRecord: number;
  epochs: number;
  batchSize: number;
  evalFraction: number;
  price: number;
  maxCostUsd: number | null;
};

export type PlanEstimate = {
  trainRecords: number;
  evalRecords: number;
  steps: number;
  tokens: number;
  costUsd: number;
  warnings: string[];
};

export const estimatePlan = (input: PlanInput): PlanEstimate => {
  // Like the planner's split, at least one record always trains.
  const evalRecords = Math.min(
    Math.round(input.records * input.evalFraction),
    Math.max(input.records - 1, 0),
  );
  const trainRecords = Math.max(input.records - evalRecords, 1);
  const steps = Math.max(
    1,
    Math.ceil((trainRecords * input.epochs) / input.batchSize),
  );
  const tokens = trainRecords * input.tokensPerRecord * input.epochs;
  const costUsd = Number(((tokens / 1_000_000) * input.price).toFixed(4));
  const warnings: string[] = [];

  if (steps < 100) {
    const suggested = Math.max(
      1,
      Math.floor((trainRecords * input.epochs) / 100),
    );
    warnings.push(
      `${steps} steps is below the 100 we recommend; use batch_size=${suggested} or more epochs/data.`,
    );
  }
  if (evalRecords === 0) {
    warnings.push(
      "The eval split is empty; eval metrics will be unavailable. Add records or raise split.eval_fraction.",
    );
  }
  if (input.maxCostUsd !== null && costUsd > input.maxCostUsd) {
    warnings.push(
      `Estimated cost ($${costUsd.toFixed(2)}) exceeds max_cost_usd ($${input.maxCostUsd.toFixed(2)}); the run will stop early with status stopped_budget.`,
    );
  }

  return { trainRecords, evalRecords, steps, tokens, costUsd, warnings };
};

/* grad cli/src/output.rs: thousands, compact and usd. */
export const thousands = (value: number): string =>
  Math.round(value).toLocaleString("en-US");

export const compact = (value: number): string => {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return String(Math.round(value));
};

export const usd = (value: number): string =>
  value !== 0 && Math.abs(value) < 0.01
    ? `$${value.toFixed(4)}`
    : `$${value.toFixed(2)}`;

/* A deterministic illustration for the router page, not a measurement. */
export type RouterPrompt = { p: number; smallOk: boolean; largeOk: boolean };

const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const illustrativeRouterPrompts = (count = 200): RouterPrompt[] => {
  const random = mulberry32(7);

  return Array.from({ length: count }, () => {
    const difficulty = random();
    const smallChance = Math.max(0.04, 0.98 - difficulty * 1.05);
    const largeChance = Math.max(0.55, 0.97 - difficulty * 0.3);
    const p = Math.min(
      0.99,
      Math.max(0.01, smallChance + (random() - 0.5) * 0.25),
    );

    return {
      p,
      smallOk: random() < smallChance,
      largeOk: random() < largeChance,
    };
  });
};

export type RouterPoint = {
  threshold: number;
  offload: number;
  quality: number;
  relativeCost: number;
};

export const routerPoint = (
  prompts: readonly RouterPrompt[],
  threshold: number,
  smallCost: number,
  largeCost: number,
): RouterPoint => {
  let offloaded = 0;
  let correct = 0;

  for (const prompt of prompts) {
    const small = prompt.p >= threshold;
    if (small) offloaded += 1;
    if (small ? prompt.smallOk : prompt.largeOk) correct += 1;
  }

  const offload = offloaded / prompts.length;
  const cost = offload * smallCost + (1 - offload) * largeCost;

  return {
    threshold,
    offload,
    quality: correct / prompts.length,
    relativeCost: cost / largeCost,
  };
};

export const routerCurve = (
  prompts: readonly RouterPrompt[],
  smallCost: number,
  largeCost: number,
): RouterPoint[] =>
  Array.from({ length: 101 }, (_, i) =>
    routerPoint(prompts, 1 - i / 100, smallCost, largeCost),
  );

/* The operating point RouterRecipe picks: the most offload whose quality
   stays within max_quality_drop of always calling the fallback. */
export const operatingPoint = (
  curve: readonly RouterPoint[],
  maxQualityDrop: number,
): RouterPoint => {
  const fallback = curve[0];
  const admissible = curve.filter(
    (point) => fallback.quality - point.quality <= maxQualityDrop + 1e-9,
  );

  return admissible.reduce(
    (best, point) => (point.offload > best.offload ? point : best),
    fallback,
  );
};
