import { SERVICE_TIER_PRICING_POLICY } from "@gradiated/contracts";
import { MODEL_CATALOG } from "@gradiated/contracts/model-catalog";
import { delay, http, HttpResponse } from "msw";

import type { components } from "@/api/schema";
import type { GenerationLog, UsageSummary } from "@/api/queries";

const organizationId = "00000000-0000-4000-8000-000000000001";
const workspaceId = "00000000-0000-4000-8000-000000000002";
const createdAt = "2026-09-01T12:00:00Z";
const modelId = "gradiated/example-model";
const list = <T>(...data: T[]) => ({ data, next_cursor: null });

const organization = {
  id: organizationId,
  name: "Example organization",
  slug: "example",
  status: "active",
  role: "admin",
  default_workspace_id: workspaceId,
  auto_join_domain: null,
  onboarding_completed: true,
  cyber_access: false,
} satisfies components["schemas"]["CurrentOrganization"];

const user = {
  id: "storybook-user",
  name: "Alex Example",
  email: "alex@example.invalid",
  email_verified: true,
  impersonation_expires_at: null as string | null,
  impersonated_by: null,
  is_staff: false,
  company_email_domain: null,
  image_url: null,
  created_at: createdAt,
  organizations: [organization],
} satisfies components["schemas"]["CurrentUser"];

type CurrentUser = components["schemas"]["CurrentUser"];

export const staffUser = { ...user, is_staff: true } satisfies CurrentUser;
export const twoOrganizationAdmin = {
  ...user,
  organizations: [
    organization,
    {
      ...organization,
      id: "00000000-0000-4000-8000-000000000003",
      name: "Acme Labs",
      slug: "acme-labs",
      default_workspace_id: "00000000-0000-4000-8000-000000000004",
    },
  ],
} satisfies CurrentUser;
type CurrentOrganization = CurrentUser["organizations"][number];

const acmeUser = (
  email: string,
  companyEmailDomain: string | null,
  patch: Partial<CurrentOrganization>,
): CurrentUser => ({
  ...user,
  email,
  company_email_domain: companyEmailDomain,
  organizations: [{ ...organization, ...patch }],
});

export const onboardingCompanyUser = acmeUser("alex@acme.com", "acme.com", {
  name: "Personal",
  onboarding_completed: false,
});
export const onboardingPersonalUser = acmeUser("alex.example@gmail.com", null, {
  name: "Personal",
  onboarding_completed: false,
});
export const acmeAdmin = acmeUser("alex@acme.com", "acme.com", {
  name: "Acme",
  slug: "acme",
  auto_join_domain: "acme.com",
});
export const acmeMember: CurrentUser = {
  ...acmeUser("priya@acme.com", "acme.com", {
    name: "Acme",
    slug: "acme",
    auto_join_domain: "acme.com",
    role: "member",
  }),
  id: "storybook-member",
};
const members = [
  ["storybook-user", "alex@acme.com", "admin", "2026-09-01T12:00:00Z"],
  ["storybook-sam", "sam@acme.com", "admin", "2026-09-06T12:00:00Z"],
  ["storybook-member", "priya@acme.com", "member", "2026-09-09T12:00:00Z"],
  ["storybook-jordan", "jordan.kim@acme.com", "member", "2026-09-14T12:00:00Z"],
] as const;

const invitations = [
  {
    id: "00000000-0000-4000-8000-000000000101",
    email: "morgan@acme.com",
    role: "member",
    invited_by_email: "sam@acme.com",
    expires_at: "2026-10-08T12:00:00Z",
    created_at: "2026-10-01T12:00:00Z",
  },
  {
    id: "00000000-0000-4000-8000-000000000102",
    email: "casey@acme.com",
    role: "admin",
    invited_by_email: "alex@acme.com",
    expires_at: "2026-09-29T12:00:00Z",
    created_at: "2026-09-22T12:00:00Z",
  },
] satisfies components["schemas"]["Invitation"][];

const sessionFor = (currentUser: CurrentUser) => ({
  session: {
    id: "storybook-session",
    userId: currentUser.id,
    expiresAt: "2027-01-01T00:00:00Z",
  },
  user: {
    id: currentUser.id,
    email: currentUser.email,
    name: currentUser.name,
    emailVerified: true,
  },
});

export const invitee: CurrentUser = {
  ...user,
  id: "storybook-invitee",
  email: "morgan@acme.com",
  organizations: [],
};
export const otherAccount: CurrentUser = {
  ...user,
  email: "alex@gmail.com",
  organizations: [],
};

export const invitationPreview = {
  status: "pending",
  organization_id: organizationId,
  organization_name: "Acme",
  email: "morgan@acme.com",
  role: "member",
  invited_by_email: "sam@acme.com",
} satisfies components["schemas"]["InvitationPreview"];

const problem = (status: number) =>
  HttpResponse.json(
    { title: "Unavailable", status, detail: "Try again." },
    { status },
  );

export const invitationHandlers = (
  preview: components["schemas"]["InvitationPreview"] | "error",
  currentUser: CurrentUser | null,
) => [
  http.post("/api/v1/invitations/preview", () =>
    preview === "error" ? problem(503) : HttpResponse.json(preview),
  ),
  http.post("/api/v1/invitations/accept", () =>
    HttpResponse.json({ ...organization, name: "Acme", role: "member" }),
  ),
  ...(currentUser
    ? handlersFor(currentUser)
    : [
        http.get("/api/auth/get-session", () => HttpResponse.json(null)),
        ...handlersFor(user),
      ]),
];
const workspace = {
  id: workspaceId,
  organization_id: organizationId,
  name: "Production",
  is_default: true,
  trace_capture_enabled: true,
  trace_retention_days: 90,
  default_judge_model: "Qwen/Qwen3-0.6B",
  archived_at: null,
  created_at: createdAt,
  updated_at: createdAt,
} satisfies components["schemas"]["Workspace"];

const model = {
  id: modelId,
  name: "Example Model",
  status: "available",
  created_at: createdAt,
  updated_at: createdAt,
  properties: {
    schema_version: 1,
    type: "chat",
    supported_uses: ["serving"],
    description: "A synthetic model for exploring the console in Storybook.",
    released_at: createdAt,
    hugging_face_id: null,
    quantization: "fp8",
    tokenizer: null,
    input_modalities: [
      {
        type: "text",
        supported_inputs: {
          max_context_length: { value: 131072, unit: "token" },
          max_prompt_length: { value: 114688, unit: "token" },
        },
        pricing: [{ type: "prompt", unit: "token", cost: 300 }],
      },
    ],
    output_modalities: [
      {
        type: "text",
        max_length: { value: 16384, unit: "token" },
        default_length: { value: 4096, unit: "token" },
        streaming: true,
        supported_parameters: {
          temperature: { type: "range", min: 0, max: 2 },
          top_p: { type: "range", min: 0, max: 1 },
          seed: { type: "integer", min: 0, max: Number.MAX_SAFE_INTEGER },
          frequency_penalty: { type: "range", min: -2, max: 2 },
          presence_penalty: { type: "range", min: -2, max: 2 },
          stop: { type: "unknown" },
          response_format: { type: "unknown" },
          reasoning_effort: { type: "enum", values: ["low", "high", "max"] },
          tools: { type: "unknown" },
          tool_choice: { type: "unknown" },
        },
        pricing: [{ type: "completion", unit: "token", cost: 900 }],
      },
    ],
    passthrough_parameters: {},
    default_parameters: {
      temperature: 1,
      top_p: 0.95,
      frequency_penalty: 0,
      presence_penalty: 0,
    },
    reasoning: {
      supported_efforts: ["low", "high", "max"],
      default_effort: "max",
    },
    deprecation_date: null,
  },
} satisfies components["schemas"]["Model"];

const apiKey = {
  id: "storybook-key",
  organization_id: organizationId,
  workspace_id: workspaceId,
  name: "Production application",
  expires_at: null,
  revoked_at: null,
  created_by: user.id,
  created_at: createdAt,
  updated_at: createdAt,
} satisfies components["schemas"]["ApiKey"];

const task = {
  id: "00000000-0000-4000-8000-000000000003",
  name: "support-assistant",
  base_model_id: "Qwen/Qwen3-0.6B",
  comparison_model_id: "Qwen/Qwen3-0.6B",
  production_version_id: null,
} satisfies components["schemas"]["Task"];

// A version the retired training stack produced; it is still served.
export const version = {
  id: "storybook-version",
  name: "support-assistant-v1",
  task: task.name,
  training_run_id: "storybook-run",
  base_model_id: task.base_model_id,
  adapter: {
    format: "peft_lora",
    artifact_uri: "s3://example.invalid/adapter",
    sha256: "0".repeat(64),
    size_bytes: 10485760,
    rank: 16,
  },
  status: "available",
  is_production: true,
  created_at: createdAt,
} satisfies components["schemas"]["TaskVersion"];

const trace = {
  generation_id: "storybook-trace-generation",
  trace_id: "storybook-trace",
  task: task.name,
  model: task.base_model_id,
  source: "relay",
  trainable: true,
  started_at: createdAt,
  completed_at: "2026-09-01T12:00:02Z",
  status: 200,
  outcome: "complete",
  usage: { input_tokens: 1200, output_tokens: 400 },
  content_ref: "storybook-content",
} satisfies components["schemas"]["TraceGeneration"];

const traceContent = {
  generation_id: trace.generation_id,
  raw: {
    request: {
      model: task.base_model_id,
      messages: [{ role: "user", content: "How can I reset my password?" }],
    },
    response: {
      choices: [
        {
          message: {
            role: "assistant",
            content:
              "Select Forgot password on the sign-in page. We will email you a link to reset it.",
          },
          finish_reason: "stop",
        },
      ],
      usage: trace.usage,
    },
  },
} satisfies components["schemas"]["TraceContent"];

const generation = {
  id: "storybook-generation",
  external_id: null,
  model_id: "z-ai/glm-5.3-flash",
  status: "succeeded",
  streamed: true,
  charge: "720000",
  input_tokens: 1200,
  cached_input_tokens: 0,
  cache_write_tokens: 0,
  output_tokens: 400,
  reasoning_tokens: 0,
  finish_reason: "stop",
  error_code: null,
  usable_output_delivered: true,
  cancellation_owner: null,
  received_at: "2026-10-01T15:30:00Z",
  started_at: "2026-10-01T15:30:00Z",
  first_token_at: "2026-10-01T15:30:00.120Z",
  completed_at: "2026-10-01T15:30:02Z",
} satisfies GenerationLog;

export const billing = {
  organization_id: organizationId,
  mode: "prepaid",
  balance: "42500000000",
  payment_method: {
    brand: "visa",
    last4: "4242",
    exp_month: 8,
    exp_year: 2028,
  },
  auto_top_up: {
    enabled: true,
    threshold: "10000000000",
    amount: "50000000000",
    failure: null,
  },
  top_up_pending: false,
  billing_portal: true,
  created_at: createdAt,
  updated_at: createdAt,
} satisfies components["schemas"]["BillingAccount"];

const transaction = {
  id: "storybook-topup",
  organization_id: organizationId,
  type: "topup",
  amount: "50000000000",
  balance_after: "50000000000",
  source_type: "stripe_checkout_session",
  stripe_id: "cs_storybook",
  period_start: null,
  period_end: null,
  generation_count: null,
  created_at: createdAt,
} satisfies components["schemas"]["BalanceTransaction"];

const usage = (from: string): UsageSummary => ({
  charge: "7500000000",
  input_tokens: "18000000",
  output_tokens: "4200000",
  generation_count: "12000",
  succeeded_count: "11940",
  daily: Array.from({ length: 30 }, (_, index) => ({
    date: new Date(new Date(from).getTime() + index * 86400000)
      .toISOString()
      .slice(0, 10),
    charge: String(((index % 7) + 1) * 62500000),
    input_tokens: "600000",
    output_tokens: "140000",
    generation_count: "400",
  })),
  models: [
    {
      model_id: modelId,
      charge: "7500000000",
      input_tokens: "18000000",
      output_tokens: "4200000",
      generation_count: "12000",
    },
  ],
});

const PLAYGROUND_REASONING =
  "A haiku needs five, seven and five syllables. Speed is the theme.";
const PLAYGROUND_REPLY =
  "Tokens stream like rain\nfirst light reaches the answer\nbefore the thought ends";

const PLAYGROUND_CHUNK_DELAY_MS = 30;

const sseEvent = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
const words = (text: string) => text.match(/\S+\s*/g) ?? [];

const chatCompletionHandler = http.post(
  "/v1/chat/completions",
  async ({ request }) => {
    if (!request.headers.get("authorization")?.startsWith("Bearer ")) {
      return HttpResponse.json(
        { error: { message: "Missing API key." } },
        { status: 401 },
      );
    }

    const { model, tools, messages } = (await request.json()) as {
      model: string;
      tools?: { function: { name: string } }[];
      messages: { role: string }[];
    };
    const toolName = tools?.find(({ function: { name } }) =>
      name.endsWith("__list_tasks"),
    )?.function.name;
    const callsTool =
      toolName !== undefined && !messages.some(({ role }) => role === "tool");
    const chunk = (delta: Record<string, unknown>) =>
      sseEvent({
        id: "storybook-completion",
        object: "chat.completion.chunk",
        model,
        choices: [{ index: 0, delta, finish_reason: null }],
      });
    const events = [
      ...words(PLAYGROUND_REASONING).map((text) =>
        chunk({ reasoning_content: text }),
      ),
      ...(callsTool
        ? [
            chunk({
              tool_calls: [
                {
                  index: 0,
                  id: "call_storybook",
                  type: "function",
                  function: { name: toolName, arguments: "" },
                },
              ],
            }),
            chunk({
              tool_calls: [{ index: 0, function: { arguments: "{}" } }],
            }),
          ]
        : words(PLAYGROUND_REPLY).map((text) => chunk({ content: text }))),
      sseEvent({
        id: "storybook-completion",
        object: "chat.completion.chunk",
        model,
        choices: [],
        usage: {
          cost: 0.000021,
          prompt_tokens: 24,
          completion_tokens: 31,
          total_tokens: 55,
          prompt_tokens_details: { cached_tokens: 0 },
          completion_tokens_details: { reasoning_tokens: 14 },
        },
      }),
      "data: [DONE]\n\n",
    ];
    const encoder = new TextEncoder();

    return new HttpResponse(
      new ReadableStream({
        start: async (controller) => {
          for (const event of events) {
            await delay(PLAYGROUND_CHUNK_DELAY_MS);
            controller.enqueue(encoder.encode(event));
          }
          controller.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  },
);

const MCP_TOOLS = [
  {
    name: "list_tasks",
    title: "List tasks",
    description: "Lists the workspace's tasks.",
    input_schema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    read_only: true,
  },
  {
    name: "get_usage",
    title: "Get usage",
    description: "Gets the workspace's inference usage and spend.",
    input_schema: {
      type: "object",
      properties: { from: { type: "string" }, to: { type: "string" } },
      required: ["from", "to"],
    },
    read_only: true,
  },
];

const mcpHandlers = [
  http.post("/api/v1/workspaces/:workspaceId/playground/mcp-tool-lists", () =>
    HttpResponse.json({
      server: { name: "gradiated", version: "0.1.0", instructions: null },
      tools: MCP_TOOLS,
    }),
  ),
  http.post("/api/v1/workspaces/:workspaceId/playground/mcp-tool-calls", () =>
    HttpResponse.json({
      is_error: false,
      text: JSON.stringify({ data: [{ name: "support-assistant" }] }),
    }),
  ),
];

export const handlersFor = (currentUser: CurrentUser) => [
  ...mcpHandlers,
  http.get("/api/v1/me", () => HttpResponse.json(currentUser)),
  http.get("/api/auth/get-session", () =>
    HttpResponse.json(sessionFor(currentUser)),
  ),
  http.get("/api/v1/organizations/:organizationId/members", () =>
    HttpResponse.json(
      list(
        ...members.map(([user_id, email, role, joined_at]) => ({
          user_id,
          email,
          role,
          joined_at,
        })),
      ),
    ),
  ),
  http.get("/api/v1/organizations/:organizationId/invitations", () =>
    HttpResponse.json(list(...invitations)),
  ),
  http.post(
    "/api/v1/organizations/:organizationId/invitations",
    async ({ request }) => {
      const body = (await request.json()) as {
        emails: string[];
        role: "admin" | "member";
      };
      return HttpResponse.json(
        list(
          ...body.emails.map((email, index) => ({
            ...invitations[0],
            id: `00000000-0000-4000-8000-00000000020${index}`,
            email,
            role: body.role,
          })),
        ),
        { status: 201 },
      );
    },
  ),
  http.patch("/api/v1/organizations/:organizationId", async ({ request }) => {
    const patch = (await request.json()) as Partial<CurrentOrganization>;
    return HttpResponse.json({
      ...(currentUser.organizations[0] ?? organization),
      ...patch,
    });
  }),
  ...sharedHandlers,
];

const sharedHandlers = [
  http.patch("/api/v1/workspaces/:workspaceId", async ({ request }) => {
    const patch = (await request.json()) as Partial<
      components["schemas"]["Workspace"]
    >;
    return HttpResponse.json({ ...workspace, ...patch });
  }),
  http.get("/api/v1/organizations/:organizationId/workspaces", () =>
    HttpResponse.json(list(workspace)),
  ),
  http.get("/api/v1/models", ({ request }) =>
    HttpResponse.json<components["schemas"]["ModelList"]>({
      ...list(
        ...(new URL(request.url).searchParams.get("external") === "true"
          ? [
              ...MODEL_CATALOG.filter((entry) =>
                /^(openai|anthropic)\//.test(entry.id),
              ).map((entry) => ({
                ...model,
                id: entry.id,
                name: entry.displayName,
                icon: entry.icon,
              })),
              {
                ...model,
                id: "openai/gpt-4.1-mini",
                name: "GPT-4.1 Mini",
                icon: "/model-providers/openai.svg",
              },
            ]
          : [
              model,
              {
                ...model,
                id: task.base_model_id,
                name: "Example training model",
              },
            ]),
      ),
      service_tiers: [...SERVICE_TIER_PRICING_POLICY],
    }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/api-keys", () =>
    HttpResponse.json(list(apiKey)),
  ),
  http.post("/api/v1/workspaces/:workspaceId/playground-credentials", () =>
    HttpResponse.json<components["schemas"]["PlaygroundCredential"]>(
      {
        secret: "grad_storybook_playground_secret",
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
      { status: 201 },
    ),
  ),
  chatCompletionHandler,
  http.get("/api/v1/organizations/:organizationId/billing", () =>
    HttpResponse.json(billing),
  ),
  http.post("/api/v1/organizations/:organizationId/billing/top-ups", () =>
    HttpResponse.json({ status: "paid", checkout_url: null }, { status: 201 }),
  ),
  http.post(
    "/api/v1/organizations/:organizationId/billing/payment-method-sessions",
    () =>
      HttpResponse.json(
        { url: "https://checkout.stripe.com/c/pay/cs_test_storybook" },
        { status: 201 },
      ),
  ),
  http.patch(
    "/api/v1/organizations/:organizationId/billing",
    async ({ request }) => {
      const { auto_top_up: changes } = (await request.json()) as {
        auto_top_up: Partial<typeof billing.auto_top_up>;
      };

      return HttpResponse.json({
        ...billing,
        auto_top_up: { ...billing.auto_top_up, ...changes, failure: null },
      });
    },
  ),
  http.get("/api/v1/organizations/:organizationId/balance-transactions", () =>
    HttpResponse.json(list(transaction)),
  ),
  http.get("/api/v1/workspaces/:workspaceId/usage", ({ request }) =>
    HttpResponse.json(
      usage(new URL(request.url).searchParams.get("from") ?? createdAt),
    ),
  ),
  http.get("/api/v1/workspaces/:workspaceId/generations", ({ request }) =>
    HttpResponse.json(
      new URL(request.url).searchParams.has("task_id")
        ? list(trace)
        : list(generation),
    ),
  ),
  http.get("/api/v1/workspaces/:workspaceId/generations/:generationId", () =>
    HttpResponse.json(traceContent),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json(
      list({
        ...task,
        latest_version: version,
      }),
    ),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks/:task", () =>
    HttpResponse.json({ ...task, production_version_id: version.id }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks/:task/versions", () =>
    HttpResponse.json(list(version)),
  ),
  http.get(
    "/api/v1/workspaces/:workspaceId/tasks/:task/versions/:versionId/files",
    () => HttpResponse.json({ data: [] }),
  ),
  http.get("/api/v1/organizations/:organizationId/engineer-onboarding", () =>
    HttpResponse.json({
      nda: null,
      slack: null,
      github_installations: [],
      contact_channel: null,
      submitted_at: null,
    }),
  ),
  http.all("/api/*", () =>
    HttpResponse.json(
      {
        title: "Mock unavailable",
        detail: "This action is not mocked in Storybook.",
        status: 501,
      },
      { status: 501 },
    ),
  ),
];

export const handlers = handlersFor(user);
export const billingHandlers = (
  account: Partial<components["schemas"]["BillingAccount"]>,
) => [
  http.get("/api/v1/organizations/:organizationId/billing", () =>
    HttpResponse.json({ ...billing, ...account }),
  ),
  ...handlers,
];
// Billing requests that never answer, to show the page's loading state.
export const billingLoadingHandlers = [
  http.get("/api/v1/organizations/:organizationId/billing", () =>
    delay("infinite"),
  ),
  http.get("/api/v1/organizations/:organizationId/balance-transactions", () =>
    delay("infinite"),
  ),
  ...handlers,
];
export const newOrganizationHandlers = [
  http.get("/api/v1/organizations/:organizationId/billing", () =>
    HttpResponse.json({ ...billing, balance: "5000000000" }),
  ),
  ...handlersFor(acmeAdmin),
];
// Models page before any task exists.
export const noTasksHandlers = () => [
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json(list()),
  ),
  ...handlers,
];
export const playgroundHandlers = [
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json(list({ ...task, production_version_id: version.id })),
  ),
  ...handlers,
];
export const playgroundUnavailableHandlers = [
  http.post("/api/v1/workspaces/:workspaceId/playground-credentials", () =>
    HttpResponse.json(
      {
        title: "Forbidden",
        detail:
          "The playground is unavailable in an archived workspace or a suspended organization.",
        status: 403,
      },
      { status: 403 },
    ),
  ),
  ...playgroundHandlers,
];

const decisionModel = (
  id: string,
  name: string,
  description: string,
): components["schemas"]["Model"] => {
  const {
    reasoning: _reasoning,
    default_parameters: _defaults,
    ...properties
  } = model.properties;

  return {
    ...model,
    id,
    name,
    status: "available",
    properties: {
      ...properties,
      type: "decision",
      description,
      output_modalities: [
        {
          type: "text",
          max_length: { value: 1, unit: "token" },
          default_length: { value: 1, unit: "token" },
          streaming: false,
          supported_parameters: {},
          pricing: [{ type: "completion", unit: "token", cost: 0 }],
        },
      ],
    },
  };
};

const ROUTER_CANDIDATES = [
  "openai/gpt-4.1-mini",
  "z-ai/glm-5.3-flash",
  "anthropic/claude-opus-4-7",
];

const routerTask: components["schemas"]["Task"] = {
  id: "00000000-0000-4000-8000-000000000031",
  name: "support-router",
  base_model_id: "gradiated/router-1",
  comparison_model_id: null,
  production_version_id: "00000000-0000-4000-8000-000000000032",
};

const routerVersion = {
  id: "00000000-0000-4000-8000-000000000032",
  name: "2026-12-03-1",
  task: routerTask.name,
  training_run_id: null,
  base_model_id: "gradiated/router-1",
  adapter: {
    format: "router_bundle",
    artifact_uri: "s3://example.invalid/router",
    sha256: "0".repeat(64),
    size_bytes: 24576,
    candidates: ROUTER_CANDIDATES,
    fallback_model: "anthropic/claude-opus-4-7",
  },
  status: "available",
  is_production: true,
  created_at: createdAt,
} satisfies components["schemas"]["TaskVersion"];

// Independent success probabilities: the router picks the cheapest candidate
// that is nearly as likely to succeed as the fallback.
const ROUTER_SUCCESS: Record<string, number> = {
  "openai/gpt-4.1-mini": 0.71,
  "z-ai/glm-5.3-flash": 0.89,
  "anthropic/claude-opus-4-7": 0.93,
};

type MockQuestion =
  | { type: "choice"; criteria: string[] | Record<string, unknown> }
  | { type: "noul" }
  | { type: "score"; criteria: unknown[] };

const normalized = (weights: number[]) => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);

  return weights.map((weight) => Math.round((weight / total) * 1000) / 1000);
};

const mockAnswer = (
  question: MockQuestion,
  router: boolean,
): components["schemas"]["SystemOneAnswer"] => {
  if (question.type === "noul") return { type: "noul", noul: 0.64 };

  if (question.type === "score") {
    const probabilities = normalized(
      question.criteria.map((_, index) => 2 ** index),
    );

    return {
      type: "score",
      score:
        Math.round(
          probabilities.reduce((sum, p, index) => sum + p * index, 0) * 100,
        ) / 100,
      confidence: Math.max(...probabilities),
      legend: Object.fromEntries(
        question.criteria.map((level, index) => [String(index), String(level)]),
      ),
      probabilities: Object.fromEntries(
        probabilities.map((p, index) => [String(index), p]),
      ),
    };
  }

  const options = Array.isArray(question.criteria)
    ? question.criteria
    : Object.keys(question.criteria);
  const probabilities = router
    ? options.map((option) => ROUTER_SUCCESS[option] ?? 0.5)
    : normalized(options.map((_, index) => 0.15 ** index));
  const choice = router
    ? (options.find((option) => option === "z-ai/glm-5.3-flash") ??
      options[0] ??
      "")
    : (options[0] ?? "");

  return {
    type: "choice",
    choice,
    confidence: probabilities[options.indexOf(choice)] ?? 0,
    probabilities: Object.fromEntries(
      options.map((option, index) => [option, probabilities[index] ?? 0]),
    ),
  };
};

const systemOneHandler = http.post("/v1/systemone", async ({ request }) => {
  const body = (await request.json()) as {
    model: string;
    state: unknown;
    questions: Record<string, MockQuestion>;
  };
  const router = body.model.endsWith(`/${routerTask.name}`);

  await delay(250);

  return HttpResponse.json<components["schemas"]["SystemOneResponse"]>({
    model: body.model,
    answers: Object.fromEntries(
      Object.entries(body.questions).map(([name, question]) => [
        name,
        mockAnswer(question, router),
      ]),
    ),
    usage: {
      input_tokens: JSON.stringify(body).length,
      cached_input_tokens: 0,
      output_tokens: 0,
    },
    latency_ms: 42,
  });
});

const decisionModelsHandler = http.get("/api/v1/models", () =>
  HttpResponse.json<components["schemas"]["ModelList"]>({
    ...list<components["schemas"]["Model"]>(
      model,
      decisionModel(
        "gradiated/linden-1",
        "linden-1",
        "linden-1 answers typed questions about text and structured state, returning calibrated choices, probabilities and scores instead of generated text.",
      ),
    ),
    service_tiers: [...SERVICE_TIER_PRICING_POLICY],
  }),
);

export const decisionPlaygroundHandlers = [
  decisionModelsHandler,
  systemOneHandler,
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json(
      list<components["schemas"]["Task"]>(
        { ...task, production_version_id: version.id },
        routerTask,
      ),
    ),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks/:task/versions", () =>
    HttpResponse.json(list(routerVersion)),
  ),
  ...handlers,
];
export const decisionFailureHandlers = [
  http.post("/v1/systemone", () =>
    HttpResponse.json(
      {
        error: {
          message:
            "The questions' prompt is longer than the model's 32,768-token limit.",
        },
      },
      { status: 400 },
    ),
  ),
  ...decisionPlaygroundHandlers,
];

const otherOrganizationId = "00000000-0000-4000-8000-000000000011";
const consentWorkspaces: Record<string, components["schemas"]["Workspace"][]> =
  {
    [organizationId]: [
      workspace,
      {
        ...workspace,
        id: "00000000-0000-4000-8000-000000000012",
        name: "Staging",
        is_default: false,
      },
    ],
    [otherOrganizationId]: [
      {
        ...workspace,
        id: "00000000-0000-4000-8000-000000000013",
        organization_id: otherOrganizationId,
      },
    ],
  };

// A client that registered itself and is asking for a workspace.
export const oauthConsentQuery = new URLSearchParams({
  response_type: "code",
  client_id: "storybook-client",
  redirect_uri: "http://localhost:53682/callback",
  scope: "mcp offline_access",
  state: "storybook",
  sig: "storybook",
  exp: "1893456000",
}).toString();

export const oauthConsentHandlers = (currentUser: CurrentUser = user) => [
  http.get("/api/auth/oauth2/public-client", () =>
    HttpResponse.json({ client_name: "Claude Code" }),
  ),
  http.get("/api/v1/organizations/:organizationId/workspaces", ({ params }) =>
    HttpResponse.json(
      list(...(consentWorkspaces[String(params.organizationId)] ?? [])),
    ),
  ),
  ...handlersFor(currentUser),
];

export const oauthDeviceHandlers = (
  currentUser: CurrentUser = {
    ...user,
    organizations: user.organizations.map((org) => ({
      ...org,
      completed_actions: { cli_login: createdAt, cli_deploy: createdAt },
    })),
  },
  workspacesByOrg?: Record<string, components["schemas"]["Workspace"][]>,
) => [
  http.get("/api/v1/me/oauth-device", () =>
    HttpResponse.json({
      client_id: "grad-cli",
      client_name: "grad CLI",
      scopes: ["training", "offline_access"],
      resources: ["https://api.gradiated.com"],
      expires_at: "2030-01-01T00:00:00.000Z",
    }),
  ),
  http.post("/api/v1/me/oauth-device", async ({ request }) => {
    const body = (await request.json()) as { accept?: boolean };

    return HttpResponse.json({
      status: body.accept ? "approved" : "denied",
    });
  }),
  ...(workspacesByOrg
    ? [
        http.get(
          "/api/v1/organizations/:organizationId/workspaces",
          ({ params }) =>
            HttpResponse.json(
              list(...(workspacesByOrg[String(params.organizationId)] ?? [])),
            ),
        ),
      ]
    : []),
  ...oauthConsentHandlers(currentUser),
];

export const oauthSingleWorkspaceWorkspaces = {
  [organizationId]: [workspace],
};

export const oauthIncompleteQuickstartUser: CurrentUser = {
  ...user,
  organizations: [{ ...organization, completed_actions: {} }],
};

// Two organizations, each with a workspace named Production.
export const oauthOrganizationsUser: CurrentUser = {
  ...user,
  organizations: [
    organization,
    {
      ...organization,
      id: otherOrganizationId,
      name: "Acme",
      slug: "acme",
      default_workspace_id: "00000000-0000-4000-8000-000000000013",
    },
  ],
};

// Names are not unique, and one even looks like a disambiguated label.
const sameNameOrganizations = [
  ["00000000-0000-4000-8000-000000000021", "Acme", "acme"],
  ["00000000-0000-4000-8000-000000000022", "Acme", "acme-labs"],
  ["00000000-0000-4000-8000-000000000023", "Acme (acme)", "acme-acme"],
] as const;

for (const [id] of sameNameOrganizations)
  consentWorkspaces[id] = [
    {
      ...workspace,
      id: id.replace(/2(\d)$/, "3$1"),
      organization_id: id,
      name: "Default",
    },
  ];

export const oauthSameNameUser: CurrentUser = {
  ...user,
  organizations: sameNameOrganizations.map(([id, name, slug]) => ({
    ...organization,
    id,
    name,
    slug,
    default_workspace_id: id.replace(/2(\d)$/, "3$1"),
  })),
};

export const oauthSuspendedUser: CurrentUser = {
  ...user,
  organizations: [{ ...organization, status: "suspended" }],
};
