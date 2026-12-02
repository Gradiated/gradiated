import { delay, http, HttpResponse } from "msw";
import type { AshbyFormField } from "../ashby";

const TIMESTAMP = "2026-11-18T12:00:00.000Z";

export const MOCK_MODELS = [
  {
    id: "kimi-k3-1-pro",
    name: "Kimi K3.1 Pro",
    status: "available",
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    properties: {
      schema_version: 1,
      description: "Flagship open-weight reasoning and coding model.",
      released_at: "2026-10-01T00:00:00.000Z",
      hugging_face_id: "moonshotai/Kimi-K3.1-Pro",
      quantization: "fp8",
      supported_uses: ["serving"],
      input_modalities: [
        {
          type: "text",
          pricing: [
            { type: "prompt", cost: 400 },
            { type: "cached_prompt", cost: 100 },
          ],
          supported_inputs: { max_context_length: { value: 262144 } },
        },
      ],
      output_modalities: [
        {
          type: "text",
          pricing: [{ type: "completion", cost: 1800 }],
          supported_outputs: { max_output_tokens: { value: 32768 } },
        },
      ],
    },
  },
  {
    id: "deepseek-v4-1-flash",
    name: "DeepSeek V4.1 Flash",
    status: "available",
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    properties: {
      schema_version: 1,
      description: "Fast open-weight model for everyday coding and chat.",
      released_at: "2026-09-15T00:00:00.000Z",
      hugging_face_id: "deepseek-ai/DeepSeek-V4.1-Flash",
      quantization: "fp8",
      supported_uses: ["serving"],
      input_modalities: [
        {
          type: "text",
          pricing: [
            { type: "prompt", cost: 220 },
            { type: "cached_prompt", cost: 55 },
          ],
          supported_inputs: { max_context_length: { value: 131072 } },
        },
      ],
      output_modalities: [
        {
          type: "text",
          pricing: [{ type: "completion", cost: 900 }],
          supported_outputs: { max_output_tokens: { value: 16384 } },
        },
      ],
    },
  },
  {
    id: "glm-5-3",
    name: "GLM-5.3",
    status: "available",
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    properties: {
      schema_version: 1,
      description: "High-capability open model for agentic tool use.",
      released_at: "2026-09-01T00:00:00.000Z",
      hugging_face_id: "zai-org/GLM-5.3",
      quantization: "fp8",
      supported_uses: ["serving"],
      input_modalities: [
        {
          type: "text",
          pricing: [
            { type: "prompt", cost: 500 },
            { type: "cached_prompt", cost: 125 },
          ],
          supported_inputs: { max_context_length: { value: 202752 } },
        },
      ],
      output_modalities: [
        {
          type: "text",
          pricing: [{ type: "completion", cost: 2000 }],
          supported_outputs: { max_output_tokens: { value: 16384 } },
        },
      ],
    },
  },
  {
    id: "glm-5-3-flash",
    name: "GLM-5.3 Flash",
    status: "available",
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    properties: {
      schema_version: 1,
      description: "Low-latency open model for structured workloads.",
      released_at: "2026-09-01T00:00:00.000Z",
      hugging_face_id: "zai-org/GLM-5.3-Flash",
      quantization: "fp8",
      supported_uses: ["serving"],
      input_modalities: [
        {
          type: "text",
          pricing: [
            { type: "prompt", cost: 120 },
            { type: "cached_prompt", cost: 30 },
          ],
          supported_inputs: { max_context_length: { value: 202752 } },
        },
      ],
      output_modalities: [
        {
          type: "text",
          pricing: [{ type: "completion", cost: 480 }],
          supported_outputs: { max_output_tokens: { value: 16384 } },
        },
      ],
    },
  },
  {
    id: "linden-1",
    name: "Linden-1",
    status: "available",
    created_at: TIMESTAMP,
    updated_at: TIMESTAMP,
    properties: {
      schema_version: 1,
      description: "Open-weight decision model for triage and classification.",
      released_at: "2026-11-18T00:00:00.000Z",
      hugging_face_id: "gradiated/linden-1",
      quantization: "bf16",
      supported_uses: ["serving"],
      input_modalities: [
        {
          type: "text",
          pricing: [
            { type: "prompt", cost: 80 },
            { type: "cached_prompt", cost: 20 },
          ],
          supported_inputs: { max_context_length: { value: 32768 } },
        },
      ],
      output_modalities: [
        {
          type: "text",
          pricing: [{ type: "completion", cost: 0 }],
          supported_outputs: { max_output_tokens: { value: 1 } },
        },
      ],
    },
  },
];

export const MOCK_ASHBY_FIELDS: AshbyFormField[] = [
  {
    path: "_systemfield_name",
    title: "Full name",
    type: "String",
    required: true,
    description: "",
    options: [],
  },
  {
    path: "_systemfield_email",
    title: "Email",
    type: "Email",
    required: true,
    description: "",
    options: [],
  },
  {
    path: "github_url",
    title: "GitHub or personal site",
    type: "SocialLink",
    required: false,
    description: "Link to code, papers, or projects you are proud of.",
    options: [],
  },
  {
    path: "location",
    title: "Location",
    type: "ValueSelect",
    required: true,
    description: "",
    options: [
      { label: "Cambridge / London, UK", value: "uk" },
      { label: "San Francisco / West Coast, US", value: "us-west" },
      { label: "New York / East Coast, US", value: "us-east" },
      { label: "Europe (Remote)", value: "eu" },
    ],
  },
  {
    path: "work_note",
    title: "What have you built that was hardest to get right?",
    type: "LongText",
    required: true,
    description: "A few concrete sentences are better than a cover letter.",
    options: [],
  },
  {
    path: "_systemfield_resume",
    title: "CV or resume",
    type: "File",
    required: false,
    description: "PDF or Word document, up to 4MB.",
    options: [],
  },
  {
    path: "in_person",
    title: "Are you comfortable working in person three days a week?",
    type: "Boolean",
    required: true,
    description: "",
    options: [],
  },
];

const MOCK_SEARCH_ENTRIES = [
  {
    group: "Inference",
    path: "/docs/quickstart/",
    title: "Quickstart",
    heading: "Send your first request",
    text: "Point the OpenAI or Anthropic SDK at api.gradiated.com and start running open models with predictable latency and lower cost.",
  },
  {
    group: "Inference",
    path: "/docs/service-tiers/",
    title: "Service tiers",
    heading: "Priority, standard, and flex",
    text: "Choose the service_tier parameter per request to trade latency for price on batch, interactive, or background workloads.",
  },
  {
    group: "Training",
    path: "/docs/training/",
    title: "Training overview",
    heading: "Post-training with grad",
    text: "Collect production traces, define rubrics, run SFT, DPO, or RL recipes on Gradiated Cloud, and deploy adapters you own.",
  },
  {
    group: "Training",
    path: "/docs/training/recipes/",
    title: "Recipes",
    heading: "Choosing a training recipe",
    text: "Compare supervised fine-tuning, preference alignment, distillation, and decision-model recipes for your workload.",
  },
  {
    group: "Reference",
    path: "/docs/reference/training-api/",
    title: "Training API",
    heading: "Create a training run",
    text: "POST /v1/runs starts a dry-run plan or launches a training job with pinned dataset versions and evaluation suites.",
  },
  {
    group: "Inference",
    path: "/docs/errors/",
    title: "Errors, limits, and retries",
    heading: "Rate limits and 429 retries",
    text: "Every error response includes a stable problem code, human-readable detail, and Retry-After headers when rate limited.",
  },
];

export const handlers = [
  http.get("/api/v1/models", () => HttpResponse.json({ data: MOCK_MODELS })),
  http.get("/api/v1/me", () =>
    HttpResponse.json({ detail: "Authentication required." }, { status: 401 }),
  ),
  http.post(
    "/api/model-name-suggestions",
    () => new HttpResponse(null, { status: 204 }),
  ),
  http.post("/api/v1/waitlist", () =>
    HttpResponse.json({ ok: true }, { status: 201 }),
  ),
  http.get("/api/ashby-form", () =>
    HttpResponse.json({ fields: MOCK_ASHBY_FIELDS }),
  ),
  http.post("/api/apply", () =>
    HttpResponse.json({ success: true, blocked: false }),
  ),
  http.get("/docs/search.json", () =>
    HttpResponse.json({ entries: MOCK_SEARCH_ENTRIES }),
  ),
  http.get("/docs/*", ({ request }) => {
    if (!new URL(request.url).pathname.endsWith(".md")) {
      return undefined;
    }

    return new HttpResponse(
      "# Gradiated Documentation\n\nMocked Markdown export.\n",
      {
        headers: { "Content-Type": "text/markdown; charset=utf-8" },
      },
    );
  }),
];

export const modelsLoadingHandler = http.get("/api/v1/models", async () => {
  await delay("infinite");
  return HttpResponse.json({ data: [] });
});

export const modelsEmptyHandler = http.get("/api/v1/models", () =>
  HttpResponse.json({ data: [] }),
);

export const modelsErrorHandler = http.get("/api/v1/models", () =>
  HttpResponse.json({ detail: "Catalog unavailable." }, { status: 500 }),
);

export const suggestionRateLimitedHandler = http.post(
  "/api/model-name-suggestions",
  () => HttpResponse.json({ detail: "Too many requests." }, { status: 429 }),
);

export const waitlistErrorHandler = http.post("/api/v1/waitlist", () =>
  HttpResponse.json({ detail: "Service unavailable." }, { status: 500 }),
);

export const ashbyFormLoadingHandler = http.get("/api/ashby-form", async () => {
  await delay("infinite");
  return HttpResponse.json({ fields: [] });
});

export const ashbyFormErrorHandler = http.get("/api/ashby-form", () =>
  HttpResponse.json({ detail: "Ashby unavailable." }, { status: 500 }),
);

export const applyErrorHandler = http.post("/api/apply", () =>
  HttpResponse.json({ success: false }, { status: 500 }),
);

export const signedInDocsHandlers = [
  http.get("/api/v1/me", () =>
    HttpResponse.json({
      id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c774",
      name: "Ada Lovelace",
      email: "ada@acme.dev",
      email_verified: true,
      impersonated_by: null,
      impersonation_expires_at: null,
      is_staff: false,
      company_email_domain: "acme.dev",
      image_url: null,
      created_at: TIMESTAMP,
      organizations: [
        {
          id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c775",
          name: "Acme Research",
          role: "admin",
          status: "active",
          default_workspace_id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c776",
        },
      ],
    }),
  ),
  http.get("/api/v1/organizations/:organizationId/workspaces", () =>
    HttpResponse.json({
      data: [
        {
          id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c776",
          organization_id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c775",
          name: "Production",
          is_default: true,
          trace_capture_enabled: true,
          trace_retention_days: 90,
          default_judge_model: "glm-5-3",
          archived_at: null,
          created_at: TIMESTAMP,
          updated_at: TIMESTAMP,
        },
      ],
    }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/api-keys", () =>
    HttpResponse.json({ data: [] }),
  ),
  http.post("/api/v1/workspaces/:workspaceId/api-keys", () =>
    HttpResponse.json(
      {
        api_key: {
          id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c777",
          organization_id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c775",
          workspace_id: "0198ae50-94d8-7d4d-a8be-9f9b44b8c776",
          name: "Quickstart",
          expires_at: null,
          revoked_at: null,
          created_by: "0198ae50-94d8-7d4d-a8be-9f9b44b8c774",
          created_at: TIMESTAMP,
          last_used_at: null,
        },
        secret: "grad_live_storybook_example_key_0123456789",
      },
      { status: 201 },
    ),
  ),
];
