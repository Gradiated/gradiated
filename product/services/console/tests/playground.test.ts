import { describe, expect, it } from "vitest";

import { serverSentEventData } from "@/api/inference";
import type { Model } from "@/api/queries";
import type { components } from "@/api/schema";
import {
  chatRequest,
  DEFAULT_SETTINGS,
  effectiveSettings,
  modelGroup,
  NO_CAPABILITIES,
  playgroundModels,
  replyStats,
  reasoningEfforts,
  requestSnippet,
  type ModelCapabilities,
  type ModelParameters,
  type PlaygroundMessage,
  type PlaygroundSettings,
} from "@/lib/playground";
import { ROUTER_MODEL_ID } from "@/lib/decision";
import type { TaskRow } from "@/store/fine-tuning-types";

const hosted = (
  id: string,
  patch: {
    status?: Model["status"];
    type?: "chat" | "decision";
    supportedUses?: components["schemas"]["ModelProperties"]["supported_uses"];
    parameters?: ModelParameters;
    defaults?: Model["properties"]["default_parameters"];
    reasoning?: Model["properties"]["reasoning"];
    requiresApproval?: boolean;
  } = {},
) =>
  ({
    id,
    name: id,
    status: patch.status ?? "available",
    properties: {
      type: patch.type ?? "chat",
      supported_uses: patch.supportedUses ?? ["serving"],
      ...(patch.requiresApproval ? { requires_approval: true } : {}),
      output_modalities: [
        {
          type: "text",
          default_length: { value: 4096, unit: "token" },
          max_length: { value: 131072, unit: "token" },
          supported_parameters: patch.parameters ?? {},
        },
      ],
      default_parameters: patch.defaults,
      reasoning: patch.reasoning,
    },
  }) as unknown as Model;

const task = (name: string, production: boolean): TaskRow => ({
  id: `${name}-id`,
  name,
  base_model_id: "z-ai/glm-5.3-flash",
  comparison_model_id: null,
  production_version_id: production ? `${name}-version` : null,
});

const settings: PlaygroundSettings = {
  ...DEFAULT_SETTINGS,
  model: "z-ai/glm-5.3-flash",
  capabilities: NO_CAPABILITIES,
};

const withCapabilities = (
  capabilities: Partial<ModelCapabilities>,
  patch: Partial<PlaygroundSettings> = {},
): PlaygroundSettings => ({
  ...settings,
  ...patch,
  capabilities: { ...NO_CAPABILITIES, ...capabilities },
});

const glm: Partial<ModelCapabilities> = {
  parameters: {
    temperature: { type: "range", min: 0, max: 2 },
    top_p: { type: "range", min: 0, max: 1 },
    reasoning_effort: { type: "enum", values: ["low", "high", "max"] },
  },
  outputTokens: { default: 4096, max: 131072 },
  defaults: { temperature: 1, top_p: 0.95 },
  reasoning: {
    supported_efforts: ["low", "high", "max"],
    default_effort: "max",
  },
};

const conversation: PlaygroundMessage[] = [
  { id: "1", role: "user", content: "Hi" },
  {
    id: "2",
    role: "assistant",
    content: "Hello!",
    reasoning: "Greet back.",
    status: "complete",
  },
  { id: "3", role: "user", content: "Retry this" },
  {
    id: "4",
    role: "assistant",
    content: "",
    reasoning: "",
    status: "failed",
    error: "Rejected",
  },
  { id: "5", role: "user", content: "Again" },
  {
    id: "6",
    role: "assistant",
    content: "",
    reasoning: "Started thinking",
    status: "stopped",
  },
];

describe("playgroundModels", () => {
  it("ignores report task context belonging to a different selected model", () => {
    const models = playgroundModels(
      [],
      [task("support-assistant", true), task("billing", true)],
      "acme",
      { task: "support-assistant", name: "acme/billing" },
    );

    expect(models.map(({ id }) => id)).toEqual([
      "acme/support-assistant",
      "acme/billing",
    ]);
  });
  it("keeps the exact version from a report link alongside the production task", () => {
    const models = playgroundModels(
      [hosted("z-ai/glm-5.3-flash")],
      [task("support-assistant", true)],
      "acme",
      { task: "support-assistant", name: "acme/support-assistant/v2" },
    );

    expect(models.map(({ id }) => id)).toEqual([
      "z-ai/glm-5.3-flash",
      "acme/support-assistant",
      "acme/support-assistant/v2",
    ]);
    expect(models[2]?.capabilities).toEqual(models[1]?.capabilities);
  });
  it("lists hosted chat models, then decision models, then tasks with a production version", () => {
    const models = playgroundModels(
      [
        hosted("z-ai/glm-5.3-flash"),
        hosted("jaredpalmer/kev-9b", { type: "decision" }),
        hosted("deepseek/deepseek-v4.1-flash-1017", { status: "unavailable" }),
        hosted("Qwen/Qwen3.5-9B", { supportedUses: ["training"] }),
      ],
      [task("support-assistant", true), task("untrained", false)],
      "acme",
    );

    expect(
      models.map(({ id, source, kind, available }) => [
        id,
        source,
        kind,
        available,
      ]),
    ).toEqual([
      ["z-ai/glm-5.3-flash", "hosted", "chat", true],
      ["deepseek/deepseek-v4.1-flash-1017", "hosted", "chat", false],
      ["jaredpalmer/kev-9b", "hosted", "decision", true],
      ["acme/support-assistant", "workspace", "chat", true],
    ]);
    expect(models[0]?.label).toBe("GLM-5.3 Flash");
    expect(models[3]?.label).toBe("acme/support-assistant");
    expect(models[3]?.iconId).toBe("z-ai/glm-5.3-flash");
  });

  it("marks routers and tasks on decision models, and never offers the router model", () => {
    const models = playgroundModels(
      [
        hosted("gradiated/linden-1", { type: "decision" }),
        // Listed and available for routing, but never callable by its own ID.
        hosted(ROUTER_MODEL_ID, {
          type: "decision",
          supportedUses: ["routing"],
        }),
      ],
      [
        { ...task("support-router", true), base_model_id: ROUTER_MODEL_ID },
        { ...task("triage", true), base_model_id: "gradiated/linden-1" },
      ],
      "acme",
      { task: "support-router", name: "acme/support-router/v2" },
    );

    expect(models.map(({ id, kind, task }) => [id, kind, task])).toEqual([
      ["gradiated/linden-1", "decision", undefined],
      ["acme/support-router", "router", "support-router"],
      ["acme/triage", "decision", "triage"],
      ["acme/support-router/v2", "router", "support-router"],
    ]);
    expect(models.map(modelGroup)).toEqual([
      "Decision models",
      "Your models",
      "Your models",
      "Your models",
    ]);
  });

  it("leaves out a task whose name is also a hosted model id", () => {
    const models = playgroundModels(
      [hosted("z-ai/glm-5.3-flash")],
      [task("glm-5.3-flash", true), task("support-assistant", true)],
      "z-ai",
    );

    expect(models.map(({ id, source }) => [id, source])).toEqual([
      ["z-ai/glm-5.3-flash", "hosted"],
      ["z-ai/support-assistant", "workspace"],
    ]);
  });

  it("reads capabilities from the catalog and gives a task its base model's", () => {
    const parameters: ModelParameters = {
      temperature: { type: "range", min: 0, max: 2 },
    };
    const [model, task_] = playgroundModels(
      [
        hosted("z-ai/glm-5.3-flash", {
          parameters,
          defaults: { temperature: 1 },
        }),
      ],
      [task("support-assistant", true)],
      "acme",
    );

    expect(task_?.capabilities).toEqual(model?.capabilities);
    expect(task_?.capabilities).toEqual({
      parameters,
      outputTokens: { default: 4096, max: 131072 },
      defaults: { temperature: 1 },
      reasoning: undefined,
    });
  });

  it("locks cyber models behind approval until the organization has cyber_access", () => {
    const catalog = [
      hosted("z-ai/glm-5.3-flash"),
      hosted("kimi-k3.1-pro-cyber", { requiresApproval: true }),
    ];

    const unapproved = playgroundModels(catalog, [], "acme", undefined, false);
    expect(
      unapproved.map(({ id, available, requiresApproval }) => [
        id,
        available,
        requiresApproval,
      ]),
    ).toEqual([
      ["z-ai/glm-5.3-flash", true, undefined],
      ["kimi-k3.1-pro-cyber", false, true],
    ]);

    const approved = playgroundModels(catalog, [], "acme", undefined, true);
    expect(
      approved.map(({ id, available, requiresApproval }) => [
        id,
        available,
        requiresApproval,
      ]),
    ).toEqual([
      ["z-ai/glm-5.3-flash", true, undefined],
      ["kimi-k3.1-pro-cyber", true, undefined],
    ]);
  });
});

describe("reasoningEfforts", () => {
  it("lists the catalog's efforts, else the enum values, else none", () => {
    expect(reasoningEfforts({ ...NO_CAPABILITIES, ...glm })).toEqual([
      "low",
      "high",
      "max",
    ]);
    expect(
      reasoningEfforts({
        ...NO_CAPABILITIES,
        parameters: {
          reasoning_effort: { type: "enum", values: ["low", "high"] },
        },
      }),
    ).toEqual(["low", "high"]);
    expect(
      reasoningEfforts({
        ...NO_CAPABILITIES,
        parameters: { reasoning_effort: { type: "unknown" } },
      }),
    ).toEqual([]);
  });
});

describe("chatRequest", () => {
  it("sends history without failed or empty replies or reasoning", () => {
    expect(chatRequest(settings, conversation)).toEqual({
      model: "z-ai/glm-5.3-flash",
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello!" },
        { role: "user", content: "Retry this" },
        { role: "user", content: "Again" },
      ],
      service_tier: "default",
    });
  });

  it("adds the system prompt and sends the catalog defaults it shows", () => {
    const request = chatRequest(
      withCapabilities(glm, { systemPrompt: "  Be brief.  ", temperature: 0 }),
      conversation.slice(0, 1),
    );

    expect(request).toEqual({
      model: "z-ai/glm-5.3-flash",
      messages: [
        { role: "system", content: "Be brief." },
        { role: "user", content: "Hi" },
      ],
      service_tier: "default",
      reasoning_effort: "max",
      temperature: 0,
      top_p: 0.95,
      max_completion_tokens: 4096,
    });
  });

  it("returns to the default effort when the model lacks the chosen one", () => {
    expect(
      effectiveSettings(withCapabilities(glm, { reasoningEffort: "medium" }))
        .reasoningEffort,
    ).toBe("max");
  });

  it("leaves values the catalog does not publish unset", () => {
    expect(
      effectiveSettings(
        withCapabilities({
          parameters: { temperature: { type: "range", min: 0, max: 2 } },
        }),
      ),
    ).toEqual({
      temperature: undefined,
      topP: undefined,
      frequencyPenalty: undefined,
      presencePenalty: undefined,
      maxTokens: undefined,
      reasoningEffort: undefined,
    });
  });

  it("sends the service tier and the optional parameters the model accepts", () => {
    const request = chatRequest(
      withCapabilities(
        {
          parameters: {
            reasoning_effort: { type: "unknown" },
            stop: { type: "unknown" },
            response_format: { type: "unknown" },
          },
          reasoning: {
            supported_efforts: ["low", "high"],
            default_effort: null,
          },
        },
        {
          serviceTier: "fast",
          reasoningEffort: "high",
          seed: 7,
          stop: "END\n\n###",
          jsonOutput: true,
        },
      ),
      conversation.slice(0, 1),
    );

    expect(request).toEqual({
      model: "z-ai/glm-5.3-flash",
      messages: [{ role: "user", content: "Hi" }],
      service_tier: "fast",
      reasoning_effort: "high",
      stop: ["END", "###"],
      response_format: { type: "json_object" },
    });
  });

  it("drops optional parameters the selected model does not accept", () => {
    expect(
      chatRequest(
        { ...settings, reasoningEffort: "high", seed: 7, stop: "END" },
        conversation.slice(0, 1),
      ),
    ).toEqual({
      model: "z-ai/glm-5.3-flash",
      messages: [{ role: "user", content: "Hi" }],
      service_tier: "default",
    });
  });
});

describe("chatRequest with MCP tools", () => {
  const toolCapable = withCapabilities({
    parameters: { tools: { type: "unknown" } },
  });
  const tools = [{ type: "function", function: { name: "docs__search" } }];
  const called: PlaygroundMessage[] = [
    { id: "1", role: "user", content: "Find it" },
    {
      id: "2",
      role: "assistant",
      content: "",
      reasoning: "",
      status: "complete",
      toolCalls: [
        {
          id: "call_1",
          name: "docs__search",
          server: "Docs",
          tool: "search",
          arguments: '{"q":"mcp"}',
          status: "complete",
          result: "Found.",
        },
        {
          id: "call_2",
          name: "docs__read",
          server: "Docs",
          tool: "read",
          arguments: "{}",
          status: "failed",
        },
      ],
    },
    {
      id: "3",
      role: "assistant",
      content: "Here it is.",
      reasoning: "",
      status: "complete",
    },
  ];

  it("answers each tool call with a tool message", () => {
    expect(chatRequest(toolCapable, called, tools).messages).toEqual([
      { role: "user", content: "Find it" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_1",
            type: "function",
            function: { name: "docs__search", arguments: '{"q":"mcp"}' },
          },
          {
            id: "call_2",
            type: "function",
            function: { name: "docs__read", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "Found." },
      {
        role: "tool",
        tool_call_id: "call_2",
        content: "The tool call did not complete.",
      },
      { role: "assistant", content: "Here it is." },
    ]);
  });

  it("sends tools only to models that accept them", () => {
    expect(chatRequest(toolCapable, called.slice(0, 1), tools).tools).toEqual(
      tools,
    );
    expect(chatRequest(settings, called.slice(0, 1), tools)).not.toHaveProperty(
      "tools",
    );
    expect(chatRequest(toolCapable, called.slice(0, 1), [])).not.toHaveProperty(
      "tools",
    );
  });
});

describe("replyStats", () => {
  const usage = {
    cost: 0.00042,
    prompt_tokens: 12,
    completion_tokens: 50,
    total_tokens: 62,
    prompt_tokens_details: { cached_tokens: 0 },
    completion_tokens_details: { reasoning_tokens: 0 },
  };

  it("measures throughput after the first token", () => {
    expect(replyStats({ firstTokenMs: 200, totalMs: 1200, usage })).toEqual([
      "50 tokens",
      "50 tok/s",
      "$0.000420",
    ]);
  });

  it("omits what the stream did not report", () => {
    expect(
      replyStats({ firstTokenMs: undefined, totalMs: 0, usage: undefined }),
    ).toEqual([]);
  });

  it.each([
    [12.345, "12.3 J"],
    [0, "0 J"],
    [0.012345, "0.0123 J"],
  ] as const)(
    "shows the reported energy estimate beside cost (%s J)",
    (estimated_joules, expected) => {
      const stats = replyStats({
        firstTokenMs: 200,
        totalMs: 1200,
        usage: { ...usage, estimated_joules },
      });
      expect(stats.slice(-2)).toEqual(["$0.000420", expected]);
    },
  );

  it.each([undefined, null, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "omits unavailable or invalid energy estimates (%s)",
    (estimated_joules) => {
      expect(
        replyStats({
          firstTokenMs: 200,
          totalMs: 1200,
          usage: {
            ...usage,
            ...(estimated_joules === undefined ? {} : { estimated_joules }),
          },
        }),
      ).toEqual(replyStats({ firstTokenMs: 200, totalMs: 1200, usage }));
    },
  );
});

describe("requestSnippet", () => {
  const request = chatRequest(
    withCapabilities(
      { parameters: { temperature: { type: "range", min: 0, max: 2 } } },
      { temperature: 0.2 },
    ),
    [{ id: "1", role: "user", content: "It's fine" }],
  );

  it("escapes single quotes in the cURL body", () => {
    expect(requestSnippet("curl", request)).toContain(`"It'\\''s fine"`);
  });

  it("passes parameters as SDK keyword arguments", () => {
    const python = requestSnippet("python", request);

    expect(python).toContain('model="z-ai/glm-5.3-flash"');
    expect(python).toContain("    temperature=0.2,\n)");
  });
});

describe("serverSentEventData", () => {
  const collect = async (chunks: string[]) => {
    const events = new ReadableStream<string>({
      start: (controller) => {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }).pipeThrough(serverSentEventData());
    const reader = events.getReader();
    const data: string[] = [];

    for (;;) {
      const { value, done } = await reader.read();
      if (done) return data;

      data.push(value);
    }
  };

  it("joins events split across chunks and ignores comments", async () => {
    expect(
      await collect([
        ': keep-alive\n\ndata: {"a"',
        ":1}\r\n\r\ndata: line one\ndata: line two\n\n",
        "data: [DONE]",
      ]),
    ).toEqual(['{"a":1}', "line one\nline two", "[DONE]"]);
  });
});
