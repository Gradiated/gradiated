import { z } from "zod";

const id = z.string().min(1).max(200);
const organization = { organization_id: id };
const workspace = { ...organization, workspace_id: id };
const method = z.enum(["google", "github", "magic_link"]);

export const eventSchemas = {
  user_signed_up: z.strictObject({ ...workspace, user_id: id }),
  user_signed_in: z.strictObject({ user_id: id, session_id: id }),
  waitlist_signed_up: z.strictObject({
    company_size: z.string().min(1).max(20),
    monthly_token_spend_usd: z.string().min(1).max(100),
    interests: z.string().min(1).max(4000),
    is_new: z.boolean(),
  }),
  sign_out_clicked: z.strictObject({ user_id: id }),
  organization_selected: z.strictObject({ ...organization }),
  workspace_selected: z.strictObject({ ...workspace }),
  api_key_create_clicked: z.strictObject({ ...workspace }),
  api_key_copy_clicked: z.strictObject({ ...workspace, api_key_id: id }),
  billing_top_up_clicked: z.strictObject({ ...organization }),
  workspace_archived: z.strictObject({ ...workspace }),
  sign_in_started: z.strictObject({ method }),
  sign_in_link_sent: z.strictObject({ method: z.literal("magic_link") }),
  organization_created: z.strictObject({
    ...organization,
    default_workspace_id: id,
  }),
  organization_settings_updated: z.strictObject({
    ...organization,
    changed_fields: z
      .array(
        z.enum(["name", "slug", "auto_join_domain", "onboarding_completed"]),
      )
      .min(1),
  }),
  cyber_access_requested: z.strictObject({
    ...organization,
    model_id: id.optional(),
  }),
  organization_members_invited: z.strictObject({
    ...organization,
    invitation_count: z.number().int().min(1).max(20),
  }),
  organization_invitation_accepted: z.strictObject({ ...organization }),
  organization_member_role_changed: z.strictObject({
    ...organization,
    role: z.enum(["admin", "member"]),
  }),
  organization_member_removed: z.strictObject({ ...organization }),
  workspace_created: z.strictObject({ ...workspace, is_default: z.boolean() }),
  workspace_settings_updated: z.strictObject({
    ...workspace,
    changed_fields: z
      .array(
        z.enum([
          "name",
          "default_judge_model",
          "trace_capture_enabled",
          "trace_retention_days",
        ]),
      )
      .min(1),
  }),
  api_key_created: z.strictObject({
    ...workspace,
    api_key_id: id,
    has_expiry: z.boolean(),
  }),
  api_key_revoked: z.strictObject({ ...workspace, api_key_id: id }),
  billing_checkout_started: z.strictObject({
    ...organization,
    amount_nano_usd: z.string().regex(/^[1-9]\d*$/),
    currency: z.literal("USD"),
  }),
  task_settings_updated: z.strictObject({
    ...workspace,
    task_id: id,
    changed_fields: z
      .array(z.enum(["base_model_id", "comparison_model_id"]))
      .min(1),
  }),
  task_version_promoted: z.strictObject({
    ...workspace,
    task_id: id,
    version_id: id,
  }),
  task_version_published: z.strictObject({
    ...workspace,
    task_id: id,
    version_id: id,
  }),
} as const;

export type AnalyticsEvent = keyof typeof eventSchemas;
export type EventProperties<Event extends AnalyticsEvent> = z.infer<
  (typeof eventSchemas)[Event]
>;
export type AnalyticsSource = "console" | "api";
const consoleEvents = new Set<AnalyticsEvent>([
  "sign_out_clicked",
  "sign_in_started",
  "sign_in_link_sent",
  "organization_selected",
  "workspace_selected",
  "api_key_create_clicked",
  "api_key_copy_clicked",
  "billing_top_up_clicked",
]);
export const groupSchemas = {
  organization: z.strictObject({
    status: z.enum(["active", "suspended"]).optional(),
  }),
  workspace: z.strictObject({ organization_id: id, is_default: z.boolean() }),
};
export type AnalyticsGroup = keyof typeof groupSchemas;
export type GroupProperties<Group extends AnalyticsGroup> = z.infer<
  (typeof groupSchemas)[Group]
>;

const allowlisted = <const T extends readonly [string, ...string[]]>(
  values: T,
  fallback: T[number],
) => {
  const allowed = new Set<string>(values);
  return z
    .string()
    .max(64)
    .transform((value): T[number] =>
      allowed.has(value) ? (value as T[number]) : fallback,
    );
};

const CLI_COMMANDS = [
  "docs list",
  "docs search",
  "docs show",
  "tools list",
  "tools describe",
  "tools call",
  "login",
  "logout",
  "whoami",
  "config show",
  "config path",
  "models list",
  "models get",
  "datasets list",
  "datasets get",
  "datasets versions",
  "datasets view",
  "datasets create",
  "datasets delete",
  "datasets push",
  "datasets records",
  "datasets record",
  "datasets render",
  "datasets score",
  "datasets filter",
  "datasets import file",
  "datasets import hf",
  "datasets import benchmark",
  "datasets imports",
  "datasets download",
  "envs init",
  "envs from-git",
  "envs list",
  "envs get",
  "envs push",
  "envs pull",
  "envs verify",
  "envs shell",
  "envs delete",
  "envs import",
  "import",
  "imports list",
  "imports get",
  "imports wait",
  "render",
  "train",
  "train plan",
  "runs plan",
  "runs create",
  "runs list",
  "runs counts",
  "runs get",
  "runs watch",
  "runs view",
  "runs deployments",
  "runs metrics",
  "runs events",
  "runs examples",
  "runs checkpoints",
  "runs snapshots list",
  "runs snapshots release",
  "runs cancel",
  "runs resume",
  "runs promote",
  "runs wait",
  "eval",
  "eval plan",
  "eval create",
  "eval list",
  "eval get",
  "eval view",
  "eval wait",
  "eval cancel",
  "eval results",
  "eval outputs",
  "eval failures",
  "evals plan",
  "evals create",
  "evals list",
  "evals get",
  "evals view",
  "evals wait",
  "evals cancel",
  "evals results",
  "evals outputs",
  "evals failures",
  "artifacts list",
  "artifacts get",
  "artifacts view",
  "artifacts download",
  "artifacts upload",
  "artifacts import",
  "artifacts list-imports",
  "artifacts get-import",
  "artifacts wait-import",
  "deploy",
  "check",
  "checkpoints get",
  "checkpoints view",
  "checkpoints update",
  "checkpoints promote",
  "keys list",
  "keys get",
  "keys create",
  "keys revoke",
  "usage",
  "integrations add",
  "integrations list",
  "integrations get",
  "integrations test",
  "integrations update",
  "integrations rm",
  "sources add",
  "sources get",
  "sources update",
  "sources list",
  "sources sync",
  "sources delete",
  "ui",
  "doctor",
  "completion",
  "local up",
  "local down",
  "local status",
  "local logs",
  "local reset",
  "proxy",
  "telemetry status",
  "telemetry enable",
  "telemetry disable",
  "other",
] as const;

export const cliCommandPropertiesSchema = z.object({
  command: allowlisted(CLI_COMMANDS, "other"),
  command_group: allowlisted(
    [
      "local",
      "auth",
      "data",
      "sources",
      "integrations",
      "train",
      "eval",
      "artifacts",
      "deploy",
      "envs",
      "proxy",
      "ui",
      "docs",
      "tools",
      "telemetry",
      "other",
    ],
    "other",
  ),
  cli_version: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/),
  os: allowlisted(["macos", "linux", "windows", "other"], "other"),
  arch: allowlisted(["aarch64", "x86_64", "other"], "other"),
  install_method: allowlisted(
    ["homebrew", "cargo", "binary", "unknown"],
    "unknown",
  ),
  target_mode: allowlisted(["cloud", "self_hosted", "local", "none"], "none"),
  is_ci: z.boolean(),
  is_tty: z.boolean(),
  is_first_run: z.boolean(),
  output_format: allowlisted(["human", "json"], "human"),
  duration_ms: z
    .number()
    .finite()
    .transform((n) => Math.min(Math.max(Math.trunc(n), 0), 604_800_000)),
  exit_code: z.number().int().min(-2_147_483_648).max(2_147_483_647),
  outcome: allowlisted(["ok", "error", "interrupted"], "error"),
  error_kind: allowlisted(
    [
      "usage",
      "auth",
      "not_found",
      "conflict",
      "unavailable",
      "run_failed",
      "regression",
      "error_rate",
      "network",
      "interrupted",
      "other",
    ],
    "other",
  ).nullable(),
  auth_method: allowlisted(
    ["browser", "device", "api_key", "other"],
    "other",
  ).optional(),
  local_detach: z.boolean().optional(),
  local_build: z.boolean().optional(),
  local_dev_models: z.boolean().optional(),
  local_gpu: z.boolean().optional(),
  format: allowlisted(
    [
      "auto",
      "jsonl",
      "json",
      "parquet",
      "otel",
      "langfuse",
      "posthog",
      "braintrust",
      "langsmith",
      "phoenix",
      "gradiated",
      "openai_chat",
      "grad_trajectories",
      "files",
      "tar",
      "url",
      "other",
    ],
    "other",
  ).optional(),
  provider: allowlisted(
    [
      "langfuse",
      "langsmith",
      "braintrust",
      "posthog",
      "phoenix",
      "gradiated",
      "huggingface",
      "wandb",
      "mlflow",
      "other",
    ],
    "other",
  ).optional(),
  recipe: allowlisted(
    [
      "router",
      "sft",
      "dpo",
      "rl",
      "grpo",
      "embedding",
      "classifier",
      "decision-model",
      "cartridge",
      "distill",
      "reward-model",
      "other",
    ],
    "other",
  ).optional(),
  wait: z.boolean().optional(),
  has_max_cost: z.boolean().optional(),
  has_trainfile: z.boolean().optional(),
  shell: allowlisted(
    ["bash", "zsh", "fish", "powershell", "elvish", "other"],
    "other",
  ).optional(),
  eval_mode: allowlisted(
    ["dataset", "env", "local", "other"],
    "other",
  ).optional(),
});

export const anonymousEventSchemas = {
  cli_command: cliCommandPropertiesSchema,
} as const;

export const anonymousEventSources: Record<AnonymousAnalyticsEvent, string> = {
  cli_command: "cli",
};

export type AnonymousAnalyticsEvent = keyof typeof anonymousEventSchemas;
export type AnonymousEventProperties<Event extends AnonymousAnalyticsEvent> =
  z.input<(typeof anonymousEventSchemas)[Event]>;

export const cliTelemetryPayloadSchema = z.object({
  install_id: z.string().uuid(),
  event_id: z.string().uuid().optional(),
  event: z.literal("cli_command"),
  properties: anonymousEventSchemas.cli_command,
});
export type CliTelemetryPayload = z.infer<typeof cliTelemetryPayloadSchema>;
export type AnalyticsGroups = { organization?: string; workspace?: string };
export type WorkspaceEvent = {
  [Event in AnalyticsEvent]: EventProperties<Event> extends {
    workspace_id: string;
    organization_id: string;
  }
    ? Event
    : never;
}[AnalyticsEvent];
export const changedFields = <Input extends object>(input: Input) =>
  Object.keys(input) as Array<keyof Input & string>;

export const groupsFor = (properties: {
  organization_id?: string;
  workspace_id?: string;
}): AnalyticsGroups => ({
  ...(properties.organization_id
    ? { organization: properties.organization_id }
    : {}),
  ...(properties.workspace_id ? { workspace: properties.workspace_id } : {}),
});

export const prepareAnalyticsEvent = <Event extends AnalyticsEvent>(
  source: AnalyticsSource,
  event: Event,
  properties: EventProperties<Event>,
): Record<string, unknown> | null => {
  if (consoleEvents.has(event) !== (source === "console")) return null;

  const parsed = eventSchemas[event].safeParse(properties);

  if (!parsed.success) return null;

  return {
    ...parsed.data,
    schema_version: 1,
    source,
    $groups: groupsFor(
      parsed.data as { organization_id?: string; workspace_id?: string },
    ),
  };
};

export const createAnalytics = (
  source: AnalyticsSource,
  capture: (event: AnalyticsEvent, properties: Record<string, unknown>) => void,
) => ({
  track: <Event extends AnalyticsEvent>(
    event: Event,
    properties: EventProperties<Event>,
  ): boolean => {
    const payload = prepareAnalyticsEvent(source, event, properties);

    if (!payload) return false;

    try {
      capture(event, payload);
      return true;
    } catch {
      return false;
    }
  },
});
