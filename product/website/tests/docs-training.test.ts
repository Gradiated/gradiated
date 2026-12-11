import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import {
  CATALOG,
  SDK_LANGUAGES,
  compact,
  defaultModelFor,
  estimatePlan,
  illustrativeRouterPrompts,
  operatingPoint,
  renderMessages,
  routerCurve,
  usd,
} from "../src/components/docs/training/data";
import type {
  ChatMessage,
  RecipeKind,
  TemplateRevision,
} from "../src/components/docs/training/data";
import {
  RECIPES,
  recipeSnippet,
} from "../src/components/docs/training/recipes";
import recording from "../src/components/docs/training/run-replay.json";

const { parseMeta } = createRequire(import.meta.url)(
  "../scripts/docs-code-meta.cjs",
) as { parseMeta(meta: string): { title?: string; lines: Set<number> } };

const chat = [
  { role: "user" as const, content: "Is 391 prime?" },
  { role: "assistant" as const, content: "<think>17 x 23</think>No." },
  { role: "user" as const, content: "And 397?" },
  { role: "assistant" as const, content: "<think>no factor</think>Yes." },
];
const defaults = {
  train_on: "last" as const,
  thinking: "auto" as const,
  preserve_thinking: false,
};

describe("renderMessages, ported from grad's render.ts", () => {
  const trainedText = (rendered: ReturnType<typeof renderMessages>) => {
    if (!rendered.ok) throw new Error(rendered.error);
    return rendered.spans
      .filter((span) => span.trained)
      .map((span) => span.text)
      .join("");
  };

  it("trains only the last assistant turn, up to <|im_end|>", () => {
    const rendered = renderMessages("r", chat, defaults);
    if (!rendered.ok) throw new Error(rendered.error);

    expect(
      new Set(rendered.spans.filter((s) => s.trained).map((s) => s.message)),
    ).toEqual(new Set([3]));
    expect(trainedText(rendered)).toBe(
      "<think>\nno factor\n</think>\n\nYes.<|im_end|>",
    );
    expect(rendered.spans.filter((s) => s.kind === "header")).toHaveLength(4);
  });

  it("drops reasoning before the last user turn unless preserve_thinking", () => {
    const stripped = renderMessages("r", chat, defaults);
    const kept = renderMessages("r", chat, {
      ...defaults,
      preserve_thinking: true,
    });
    if (!stripped.ok || !kept.ok) throw new Error("render failed");

    const first = stripped.spans.filter((s) => s.message === 1);
    expect(first.map((s) => s.text).join("")).toBe(
      "<|im_start|>assistant\nNo.<|im_end|>\n",
    );
    expect(first.find((s) => s.stripped)?.stripped).toBe(
      "<think>17 x 23</think>",
    );
    expect(
      kept.spans
        .filter((s) => s.message === 1)
        .map((s) => s.text)
        .join(""),
    ).toContain("<think>\n17 x 23\n</think>");
  });

  it("gives the final answer an empty think block, which is no reasoning", () => {
    const plain = [
      { role: "user" as const, content: "hi" },
      { role: "assistant" as const, content: "<think></think>hello" },
    ];
    expect(trainedText(renderMessages("r", plain, defaults))).toBe(
      "hello<|im_end|>",
    );
    expect(
      renderMessages("r_2", plain, { ...defaults, thinking: "on" }),
    ).toEqual({
      ok: false,
      error:
        "Record 'r_2' message 1 has no <think> reasoning but thinking='on'.",
    });
  });

  it("refuses reasoning with thinking='off'", () => {
    expect(
      renderMessages("r_1", chat, { ...defaults, thinking: "off" }),
    ).toEqual({
      ok: false,
      error: "Record 'r_1' message 3 contains reasoning but thinking='off'.",
    });
  });

  it("renders tool results inside one user turn", () => {
    const rendered = renderMessages(
      "r",
      [
        { role: "user", content: "q" },
        { role: "assistant", content: "call" },
        { role: "tool", content: "a" },
        { role: "tool", content: "b" },
        { role: "assistant", content: "done" },
      ],
      defaults,
    );
    if (!rendered.ok) throw new Error(rendered.error);

    expect(rendered.spans.map((s) => s.text).join("")).toContain(
      "<|im_start|>user\n<tool_response>\na\n</tool_response>\n<tool_response>\nb\n</tool_response><|im_end|>\n",
    );
  });

  it("lets an assistant message's own train field win, and refuses it elsewhere", () => {
    const rendered = renderMessages(
      "r",
      [
        { role: "user", content: "a" },
        { role: "assistant", content: "b", train: false },
      ],
      defaults,
    );
    if (!rendered.ok) throw new Error(rendered.error);
    expect(rendered.trainedTokens).toBe(0);

    expect(
      renderMessages(
        "r",
        [
          { role: "user", content: "a", train: true },
          { role: "assistant", content: "b" },
        ],
        defaults,
      ),
    ).toEqual({
      ok: false,
      error:
        "Record 'r': only assistant turns can be trained (message 0 is 'user').",
    });
  });
});

describe("renderMessages on the newer templates", () => {
  const text = (rendered: ReturnType<typeof renderMessages>) => {
    if (!rendered.ok) throw new Error(rendered.error);
    return [
      rendered.spans.map((span) => span.text).join(""),
      rendered.spans
        .filter((span) => span.trained)
        .map((span) => span.text)
        .join(""),
    ];
  };

  // grad server/trainer/tests/fixtures/render_parity.json, which is checked
  // against each model's published chat_template.jinja.
  const twoTurns: ChatMessage[] = [
    { role: "system", content: "Be brief." },
    { role: "user", content: "What is 2+2?" },
    { role: "assistant", content: "<think>add</think>4" },
    { role: "user", content: "And 3+3?" },
    { role: "assistant", content: "6", reasoning_content: "add again" },
  ];
  it.each([
    [
      "qwen3.5@1",
      "<|im_start|>system\nBe brief.<|im_end|>\n<|im_start|>user\nWhat is 2+2?<|im_end|>\n<|im_start|>assistant\n4<|im_end|>\n<|im_start|>user\nAnd 3+3?<|im_end|>\n<|im_start|>assistant\n<think>\nadd again\n</think>\n\n6<|im_end|>\n",
      "<think>\nadd again\n</think>\n\n6<|im_end|>",
    ],
    [
      "qwen3.6@1",
      "<|im_start|>system\nBe brief.<|im_end|>\n<|im_start|>user\nWhat is 2+2?<|im_end|>\n<|im_start|>assistant\n4<|im_end|>\n<|im_start|>user\nAnd 3+3?<|im_end|>\n<|im_start|>assistant\n<think>\nadd again\n</think>\n\n6<|im_end|>\n",
      "<think>\nadd again\n</think>\n\n6<|im_end|>",
    ],
    [
      "qwen3.8@1",
      "<|im_start|>system\nReasoning effort is set to xhigh. Please think carefully through the task, validate key assumptions, consider plausible alternatives, and prioritize correctness, consistency, and clarity in the final answer.\n\nBe brief.<|im_end|>\n<|im_start|>user\nWhat is 2+2?<|im_end|>\n<|im_start|>assistant\n<think>\nadd\n</think>\n\n4<|im_end|>\n<|im_start|>user\nAnd 3+3?<|im_end|>\n<|im_start|>assistant\n<think>\nadd again\n</think>\n\n6<|im_end|>\n",
      "<think>\nadd again\n</think>\n\n6<|im_end|>",
    ],
    [
      "gemma4@1",
      "<bos><|turn>system\n<|think|>\nBe brief.<turn|>\n<|turn>user\nWhat is 2+2?<turn|>\n<|turn>model\n4<turn|>\n<|turn>user\nAnd 3+3?<turn|>\n<|turn>model\n<|channel>thought\nadd again\n<channel|>6<turn|>\n",
      "<|channel>thought\nadd again\n<channel|>6<turn|>",
    ],
    [
      "gemma4-e@1",
      "<bos><|turn>system\n<|think|>\nBe brief.<turn|>\n<|turn>user\nWhat is 2+2?<turn|>\n<|turn>model\n4<turn|>\n<|turn>user\nAnd 3+3?<turn|>\n<|turn>model\n<|channel>thought\nadd again\n<channel|>6<turn|>\n",
      "<|channel>thought\nadd again\n<channel|>6<turn|>",
    ],
  ] as Array<[TemplateRevision, string, string]>)(
    "%s renders like its published template",
    (template, rendered, trained) => {
      expect(
        text(renderMessages("r", twoTurns, { ...defaults, template })),
      ).toEqual([rendered, trained]);
    },
  );

  const toolTurn: ChatMessage[] = [
    { role: "user", content: "Signups?" },
    {
      role: "assistant",
      content: "",
      tool_calls: [
        { id: "c", function: { name: "sql", arguments: { query: "q" } } },
      ],
    },
    { role: "tool", tool_call_id: "c", content: "412" },
    { role: "assistant", content: "412." },
  ];

  it("trains a Gemma 4 tool call up to <|tool_response>, not the result", () => {
    const rendered = renderMessages("r", toolTurn, {
      ...defaults,
      train_on: "all_assistant",
      template: "gemma4@1",
    });
    expect(text(rendered)).toEqual([
      '<bos><|turn>user\nSignups?<turn|>\n<|turn>model\n<|tool_call>call:sql{query:<|"|>q<|"|>}<tool_call|><|tool_response>response:sql{value:<|"|>412<|"|>}<tool_response|>412.<turn|>\n',
      '<|tool_call>call:sql{query:<|"|>q<|"|>}<tool_call|><|tool_response>412.<turn|>',
    ]);
    if (!rendered.ok) throw new Error(rendered.error);
    // The answer continues the tool call's model turn, so it gets an empty header.
    expect(
      rendered.spans
        .filter((span) => span.kind === "header")
        .map((span) => [span.message, span.text]),
    ).toEqual([
      [0, "<|turn>user\n"],
      [1, "<|turn>model\n"],
      [3, ""],
    ]);
  });

  it("writes Qwen3.5 tool calls as XML and needs a user message", () => {
    expect(
      text(
        renderMessages("r", toolTurn, { ...defaults, template: "qwen3.5@1" }),
      )[0],
    ).toContain(
      "<|im_start|>assistant\n<think>\n\n</think>\n\n<tool_call>\n<function=sql>\n<parameter=query>\nq\n</parameter>\n</function>\n</tool_call><|im_end|>\n<|im_start|>user\n<tool_response>\n412\n</tool_response><|im_end|>\n",
    );
    expect(
      renderMessages("r", [{ role: "assistant", content: "hi" }], {
        ...defaults,
        template: "qwen3.6@1",
      }),
    ).toEqual({ ok: false, error: "Record 'r' has no user message." });
  });

  it("marks template text no message wrote as a frame", () => {
    const rendered = renderMessages("r", chat, {
      ...defaults,
      template: "qwen3.8@1",
    });
    if (!rendered.ok) throw new Error(rendered.error);
    const frame = rendered.spans.filter((span) => span.kind === "frame");
    expect(frame.map((span) => span.message)).toEqual([-1, -1, -1]);
    expect(frame.map((span) => span.text).join("")).toBe(
      "<|im_start|>system\nReasoning effort is set to xhigh. Please think carefully through the task, validate key assumptions, consider plausible alternatives, and prioritize correctness, consistency, and clarity in the final answer.<|im_end|>\n",
    );
  });

  it("estimates tokens with the base's chars_per_token, like grad render", () => {
    const long = "word ".repeat(400);
    const prose = [
      { role: "user" as const, content: long },
      { role: "assistant" as const, content: long },
    ];
    const total = (template: TemplateRevision, charsPerToken?: number) => {
      const rendered = renderMessages("r", prose, {
        ...defaults,
        template,
        charsPerToken,
      });
      if (!rendered.ok) throw new Error(rendered.error);
      return rendered.totalTokens;
    };
    expect(total("qwen3@3")).toBe(total("qwen3@3", 4));
    const dense = total("gemma4@1", 4.5);
    expect(dense).toBeLessThan(total("gemma4@1") * 0.95);
    expect(dense).toBeGreaterThan(total("gemma4@1") * 0.85);
  });
});

describe("estimatePlan", () => {
  it("matches the planner's arithmetic", () => {
    const plan = estimatePlan({
      records: 14_200,
      tokensPerRecord: 2_973,
      epochs: 1,
      batchSize: 128,
      evalFraction: 0.1,
      price: 0.4,
      maxCostUsd: null,
    });

    expect(plan.trainRecords).toBe(12_780);
    expect(plan.steps).toBe(100);
    expect(plan.warnings).toEqual([]);
    expect(compact(plan.tokens)).toBe("38.0M");
    expect(usd(plan.costUsd)).toBe("$15.20");
  });

  it("warns about too few steps and a low cap, as runs.plan does", () => {
    const plan = estimatePlan({
      records: 400,
      tokensPerRecord: 100,
      epochs: 1,
      batchSize: 128,
      evalFraction: 0.1,
      price: 1.2,
      maxCostUsd: 0.01,
    });

    expect(plan.warnings[0]).toBe(
      "3 steps is below the 100 we recommend; use batch_size=3 or more epochs/data.",
    );
    expect(plan.warnings[1]).toContain("status stopped_budget");
  });

  it("never holds out more records than exist", () => {
    const plan = estimatePlan({
      records: 1,
      tokensPerRecord: 100,
      epochs: 1,
      batchSize: 1,
      evalFraction: 0.5,
      price: 1,
      maxCostUsd: null,
    });

    expect(plan.evalRecords + plan.trainRecords).toBe(1);
    expect(plan.trainRecords).toBe(1);
  });

  it("formats money like the CLI", () => {
    expect(usd(0.165)).toBe("$0.17");
    expect(usd(0.0096)).toBe("$0.0096");
    expect(usd(0)).toBe("$0.00");
  });
});

describe("recipe snippets", () => {
  it("has one for every recipe in every SDK language", () => {
    for (const kind of Object.keys(RECIPES) as RecipeKind[]) {
      for (const language of SDK_LANGUAGES) {
        const { code } = recipeSnippet(kind, language);
        const recipe = RECIPES[kind];
        expect(code).toContain(recipe.name);
        if (language === "Python") expect(code).toContain(recipe.className);
        if (language === "CLI")
          expect(code).toContain(`--recipe ${recipe.cli}`);
      }
    }
  });

  it("keeps every trainable base under the 79 GB an 80 GB GPU reports", () => {
    for (const model of CATALOG) {
      if (model.recipes.length > 0 && model.gpuGb !== null) {
        expect(model.gpuGb).toBeLessThanOrEqual(79);
      }
    }
  });

  it("only names catalog models", () => {
    const ids = new Set(CATALOG.map((model) => model.id));
    expect([...ids]).toEqual([
      "qwen/qwen3.5-0.8b",
      "qwen/qwen3.5-2b",
      "qwen/qwen3.5-4b",
      "qwen/qwen3.5-9b",
      "qwen/qwen3.8-27b",
      "gradiated/linden-1",
    ]);
    expect(
      CATALOG.find((model) => model.id === "qwen/qwen3.5-2b")?.defaultFor,
    ).toContain("router");
    expect(
      CATALOG.find((model) => model.id === "gradiated/linden-1")?.defaultFor,
    ).toContain("decision");
    for (const recipe of Object.values(RECIPES)) {
      if (recipe.model) {
        const entry = CATALOG.find((model) => model.id === recipe.model);
        expect(entry).toBeDefined();
        expect(entry?.recipes).toContain(recipe.kind);
      }
    }
    expect(defaultModelFor("embedding")).toBeUndefined();
    expect(defaultModelFor("cartridge")).toBeUndefined();
    expect(defaultModelFor("sft")?.id).toBe("qwen/qwen3.5-9b");
    expect(defaultModelFor("router")?.id).toBe("qwen/qwen3.5-2b");
    expect(defaultModelFor("decision")?.id).toBe("gradiated/linden-1");
  });
});

describe("router illustration", () => {
  it("picks the most offload within the allowed drop", () => {
    const curve = routerCurve(illustrativeRouterPrompts(), 1, 6);
    const chosen = operatingPoint(curve, 0.02);

    expect(curve[0].offload).toBe(0);
    expect(curve[0].quality - chosen.quality).toBeLessThanOrEqual(0.02 + 1e-9);
    for (const point of curve) {
      if (curve[0].quality - point.quality <= 0.02) {
        expect(point.offload).toBeLessThanOrEqual(chosen.offload);
      }
    }
  });
});

describe("recorded run", () => {
  it("keeps every frame the size the renderer drew", () => {
    const rows = recording.rows as unknown as Array<Array<[string, string]>>;
    const width = (id: number) =>
      [...rows[id].map(([text]) => text).join("")].length;

    for (const frame of [...recording.frames, ...recording.interrupt]) {
      expect(frame.wide).toHaveLength(30);
      expect(frame.narrow).toHaveLength(18);
      for (const id of frame.wide) expect(width(id)).toBeLessThanOrEqual(100);
    }
    expect(recording.frames.at(-1)?.label).toBe("completed");
  });
});

describe("code fence meta", () => {
  it("reads a title and highlighted line ranges", () => {
    const meta = parseMeta('title="train.py" {1,3-4}');
    expect(meta.title).toBe("train.py");
    expect([...meta.lines]).toEqual([1, 3, 4]);
  });
});
