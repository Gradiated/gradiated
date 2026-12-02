import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, userEvent, within, waitFor } from "storybook/test";
import { delay, http, HttpResponse } from "msw";
import type { components } from "@/api/schema";
import { Page } from "@/stories/page-story";
import { adapterProjectionShapes } from "@gradiated/contracts/adapter-shapes";
import { qwen3_0_6b } from "@/stories/base-model-configs";
import { settle } from "@/stories/grad-story";
import { handlers } from "@/stories/handlers";

const task = {
  id: "00000000-0000-4000-8000-000000000003",
  name: "support-triage",
  base_model_id: "Qwen/Qwen3-0.6B",
  comparison_model_id: null,
  production_version_id: null,
  judge_model_id: "openai/gpt-6.1-sol",
  training_schedule: null,
} satisfies components["schemas"]["Task"];
const version = {
  id: "00000000-0000-4000-8000-000000000004",
  task: task.name,
  name: "support-triage-v1",
  base_model_id: task.base_model_id,
  training_run_id: null,
  adapter: {
    format: "peft_lora",
    artifact_uri: "s3://storybook/runs/adapter.tar.gz",
    sha256: "a".repeat(64),
    size_bytes: 24 * 1024 * 1024,
    rank: 2,
    base_model_revision: "a".repeat(40),
  },
  status: "unavailable",
  is_production: false,
  created_at: "2026-10-01T12:00:00Z",
} satisfies components["schemas"]["TaskVersion"];

type Phase =
  | "ready"
  | "uploading"
  | "validating"
  | "upload-error"
  | "validation-error"
  | "models-error";
type Promotion = "pass" | "reject" | "testing";
const uploadHandlers = ({
  phase = "ready",
  existing = false,
  published = false,
  promotion = "pass",
}: {
  phase?: Phase;
  existing?: boolean;
  published?: boolean;
  promotion?: Promotion;
} = {}) => {
  let completed = published;
  let promoted = false;
  const current = () =>
    promoted
      ? { ...version, status: "available" as const, is_production: true }
      : version;
  const currentTask = () =>
    promoted ? { ...task, production_version_id: version.id } : task;
  return [
    ...(phase === "models-error"
      ? [
          http.get("/api/v1/models", () =>
            HttpResponse.json(
              { detail: "Model catalog is temporarily unavailable." },
              { status: 503 },
            ),
          ),
        ]
      : []),
    http.get(
      "/api/v1/workspaces/:workspaceId/adapter-configurations/:modelId",
      () =>
        HttpResponse.json({
          layerCount: qwen3_0_6b.num_hidden_layers,
          expertCount: 0,
          projectionShapes: adapterProjectionShapes(qwen3_0_6b),
        }),
    ),
    http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
      HttpResponse.json({
        data:
          existing || completed
            ? [
                {
                  ...currentTask(),
                  latest_run: null,
                  latest_version: completed ? current() : null,
                },
              ]
            : [],
      }),
    ),
    http.get("/api/v1/workspaces/:workspaceId/tasks/:task", () =>
      HttpResponse.json(currentTask()),
    ),
    http.get("/api/v1/workspaces/:workspaceId/tasks/:task/versions", () =>
      HttpResponse.json({ data: completed ? [current()] : [] }),
    ),
    http.put(
      "/api/v1/workspaces/:workspaceId/tasks/:task/production",
      async () => {
        if (promotion === "testing") await delay("infinite");
        if (promotion === "reject")
          return HttpResponse.json(
            {
              detail:
                "The serving runtime could not load this adapter. Check that it targets modules this base model supports. The version was not promoted.",
            },
            { status: 409 },
          );

        promoted = true;
        return HttpResponse.json(currentTask());
      },
    ),
    http.post("/api/v1/workspaces/:workspaceId/training-tokens", () =>
      HttpResponse.json({
        token: "storybook-training-token",
        expires_at: "2030-01-01T00:00:00Z",
      }),
    ),
    http.get("/grad-api/v1/base-models", () => HttpResponse.json({ data: [] })),
    http.post("/grad-api/v1/uploads", () =>
      HttpResponse.json({
        upload_id: "f00d".padEnd(64, "0"),
        method: "PUT",
        url: "/storybook-adapter-upload",
        headers: {},
        expires_at: "2030-01-01T00:00:00Z",
      }),
    ),
    http.put("/storybook-adapter-upload", async () => {
      if (phase === "uploading") await delay("infinite");
      return new HttpResponse(null, {
        status: phase === "upload-error" ? 500 : 200,
      });
    }),
    http.post("/grad-api/v1/artifact-imports", async () => {
      if (phase === "validating") await delay("infinite");
      return HttpResponse.json(
        phase === "validation-error"
          ? {
              id: "imp_storybook",
              status: "failed",
              artifact_id: null,
              error:
                "Invalid LoRA adapter. The tensor rank does not match the config.",
              error_code: "invalid_artifact",
            }
          : {
              id: "imp_storybook",
              status: "completed",
              artifact_id: `${task.name}@1`,
              error: null,
              error_code: null,
            },
        { status: 201 },
      );
    }),
    http.post("/api/v1/workspaces/:workspaceId/tasks/:task/versions", () => {
      completed = true;
      return HttpResponse.json(
        {
          id: version.id,
          name: version.name,
          qualification: { outcome: "pending" },
        },
        { status: 201 },
      );
    }),
    ...handlers,
  ];
};

const openUpload = async (canvasElement: HTMLElement, existing = false) => {
  const canvas = within(canvasElement);
  // The page remounts once the workspace resolves, so open the dialog after.
  await settle(canvasElement);
  const trigger = await canvas.findByRole(
    "button",
    { name: existing ? "Upload version" : "Add model" },
    { timeout: 10000 },
  );
  await waitFor(() => expect(trigger).toBeEnabled());
  await userEvent.click(trigger);
  const body = within(canvasElement.ownerDocument.body);
  return within(await body.findByRole("dialog"));
};
const targetModules = ["q_proj", "k_proj", "v_proj", "o_proj"];
// A safetensors file whose header lists BF16 LoRA A/B pairs for each layer.
const adapterWeights = (rank: number, layers: number) => {
  const width = 1024;
  const bytes = rank * width * 2;
  const tensors: Record<string, unknown> = {};
  let offset = 0;
  for (let layer = 0; layer < layers; layer += 1)
    for (const module of targetModules)
      for (const [part, shape] of [
        ["lora_A", [rank, width]],
        ["lora_B", [width, rank]],
      ] as const) {
        tensors[
          `base_model.model.model.layers.${layer}.self_attn.${module}.${part}.weight`
        ] = { dtype: "BF16", shape, data_offsets: [offset, offset + bytes] };
        offset += bytes;
      }
  const header = new TextEncoder().encode(JSON.stringify(tensors));
  const prefix = new DataView(new ArrayBuffer(8));
  prefix.setBigUint64(0, BigInt(header.length), true);
  return [prefix.buffer, header, new Uint8Array(offset)];
};
const selectFiles = async (
  dialog: ReturnType<typeof within>,
  configOnly = false,
) => {
  const config = new File(
    [
      JSON.stringify({
        base_model_name_or_path: task.base_model_id,
        revision: "c1899de289a04d12100db370d81485cdf75e47ca",
        r: 16,
        lora_alpha: 32,
        target_modules: targetModules,
      }),
    ],
    "adapter_config.json",
    { type: "application/json" },
  );
  const weights = new File(adapterWeights(16, 28), "adapter_model.safetensors");
  await userEvent.upload(
    dialog.getByLabelText("Choose adapter files"),
    configOnly ? [config] : [config, weights],
  );
  await dialog.findByText("adapter_config.json");
};
const fillUpload = async (canvasElement: HTMLElement, existing = false) => {
  const dialog = await openUpload(canvasElement, existing);
  if (!existing)
    await userEvent.type(dialog.getByLabelText("Model name"), task.name);
  await userEvent.type(dialog.getByLabelText("Version name"), version.name);
  await selectFiles(dialog);
  await waitFor(() =>
    expect(
      dialog.getByRole("button", {
        name: existing ? "Upload version" : "Create task & upload",
      }),
    ).toBeEnabled(),
  );
  return dialog;
};

const meta = {
  title: "Pages/Training/Blocks/Model upload",
  component: Page,
  render: (args, { id }) => <Page key={id} {...args} />,
  args: { path: "/tasks" },
  parameters: { msw: uploadHandlers() },
} satisfies Meta<typeof Page>;
export default meta;
type Story = StoryObj<typeof meta>;

export const NewTaskEmpty: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement);
    await expect(
      dialog.getByRole("button", { name: "Create task & upload" }),
    ).toBeDisabled();
  },
};
export const ExistingTaskEmpty: Story = {
  args: { path: `/tasks/${task.name}` },
  parameters: { msw: uploadHandlers({ existing: true }) },
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement, true);
    await expect(dialog.queryByLabelText("Model name")).toBeNull();
  },
};
export const ConfigOnly: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement);
    await selectFiles(dialog, true);
    await expect(
      dialog.getByRole("button", { name: "Create task & upload" }),
    ).toBeDisabled();
  },
};
export const FilesSelected: Story = {
  play: async ({ canvasElement }) => {
    await fillUpload(canvasElement);
  },
};
export const ConfigReplacedWithoutRevision: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.upload(
      dialog.getByLabelText("Choose adapter files"),
      new File(
        [JSON.stringify({ base_model_name_or_path: task.base_model_id })],
        "adapter_config.json",
        { type: "application/json" },
      ),
    );
    await dialog.findByText("Unknown", { exact: true });
    await expect(
      dialog.getByRole("button", { name: "Create task & upload" }),
    ).toBeEnabled();
  },
};
export const Uploading: Story = {
  parameters: { msw: uploadHandlers({ phase: "uploading" }) },
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: "Create task & upload" }),
    );
    await expect(
      await dialog.findByRole("button", { name: "Uploading adapter…" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  },
};
export const Validating: Story = {
  parameters: { msw: uploadHandlers({ phase: "validating" }) },
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: "Create task & upload" }),
    );
    await expect(
      await dialog.findByRole("button", { name: "Validating artifact…" }),
    ).toBeDisabled();
  },
};
export const UnsupportedFile: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement);
    await userEvent.upload(
      dialog.getByLabelText("Choose adapter files"),
      new File(["unsupported"], "model.bin"),
      { applyAccept: false },
    );
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      /Choose adapter_config.json/,
    );
  },
};
export const InvalidConfig: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement);
    await userEvent.upload(
      dialog.getByLabelText("Choose adapter files"),
      new File(["invalid JSON"], "adapter_config.json", {
        type: "application/json",
      }),
    );
    await expect(await dialog.findByRole("alert")).toHaveTextContent(
      /valid JSON/,
    );
    await expect(
      dialog.queryByText("adapter_config.json", { exact: true }),
    ).toBeNull();
  },
};
export const UploadError: Story = {
  tags: ["request-failure"],
  parameters: { msw: uploadHandlers({ phase: "upload-error" }) },
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: "Create task & upload" }),
    );
    await expect(
      await within(document.body).findByText(
        "File upload failed (HTTP 500). Please try again.",
      ),
    ).toBeInTheDocument();
    await expect(dialog.queryByRole("alert")).toBeNull();
    await expect(
      dialog.getByRole("button", { name: "Create task & upload" }),
    ).toBeEnabled();
  },
};
export const ValidationError: Story = {
  tags: ["request-failure"],
  parameters: { msw: uploadHandlers({ phase: "validation-error" }) },
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: "Create task & upload" }),
    );
    await expect(
      await within(document.body).findByText(/tensor rank/),
    ).toBeInTheDocument();
    await expect(dialog.queryByRole("alert")).toBeNull();
  },
};
export const ModelCatalogError: Story = {
  tags: ["request-failure"],
  parameters: { msw: uploadHandlers({ phase: "models-error" }) },
  play: async ({ canvasElement }) => {
    const dialog = await openUpload(canvasElement);
    await expect(
      await dialog.findByRole("button", { name: "Try again" }),
    ).toBeVisible();
  },
};
export const UploadedNotYetServed: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await fillUpload(canvasElement);
    await userEvent.click(
      dialog.getByRole("button", { name: "Create task & upload" }),
    );
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    const canvas = within(canvasElement);
    await expect(await canvas.findByText(/Not yet served/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Use" })).toBeDisabled();
    await expect(canvas.getByRole("button", { name: "Promote" })).toBeEnabled();
  },
};

const openPromotion = async (canvasElement: HTMLElement) => {
  const canvas = within(canvasElement);
  await userEvent.click(await canvas.findByRole("button", { name: "Promote" }));
  const dialog = within(
    await within(canvasElement.ownerDocument.body).findByRole("dialog"),
  );
  await expect(
    dialog.getByText(/Promoting first loads it on serving capacity/),
  ).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Promote" }));
  return dialog;
};

export const PromoteUploadedVersion: Story = {
  args: { path: `/tasks/${task.name}` },
  parameters: { msw: uploadHandlers({ existing: true, published: true }) },
  play: async ({ canvasElement }) => {
    await openPromotion(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await waitFor(() => expect(body.queryByRole("dialog")).toBeNull());
    const canvas = within(canvasElement);
    // The sidebar's workspace is also named Production.
    await waitFor(() =>
      expect(canvas.queryByText("Not in production")).toBeNull(),
    );
    await expect(canvas.queryByRole("button", { name: "Promote" })).toBeNull();
    await expect(canvas.getByRole("button", { name: "Use" })).toBeEnabled();
    await expect(canvas.queryByText(/Not yet served/)).toBeNull();
  },
};

export const PromoteUploadedVersionTesting: Story = {
  args: { path: `/tasks/${task.name}` },
  parameters: {
    msw: uploadHandlers({
      existing: true,
      published: true,
      promotion: "testing",
    }),
  },
  play: async ({ canvasElement }) => {
    const dialog = await openPromotion(canvasElement);
    await expect(
      await dialog.findByRole("button", { name: "Testing…" }),
    ).toBeDisabled();
    await expect(
      dialog.getByText(/Loading the adapter on serving capacity/),
    ).toBeVisible();
  },
};

export const PromoteUploadedVersionRejected: Story = {
  tags: ["request-failure"],
  args: { path: `/tasks/${task.name}` },
  parameters: {
    msw: uploadHandlers({
      existing: true,
      published: true,
      promotion: "reject",
    }),
  },
  play: async ({ canvasElement }) => {
    await openPromotion(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByText(/serving runtime could not load this adapter/),
    ).toBeVisible();
    await expect(
      within(canvasElement).getByText(/Not yet served/),
    ).toBeVisible();
  },
};
export const FilesSelectedMobile: Story = {
  ...FilesSelected,
  tags: ["mobile"],
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
export const UploadedMobile: Story = {
  args: { path: `/tasks/${task.name}` },
  tags: ["mobile"],
  parameters: { msw: uploadHandlers({ existing: true, published: true }) },
  globals: { viewport: { value: "mobile1", isRotated: false } },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(/Not yet served/),
    ).toBeVisible();
  },
};
