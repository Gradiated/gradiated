export const QUICKSTART_DATASET = "yoda_sentences";
export const QUICKSTART_MODEL_NAME = "yoda";

export type QuickstartStepId =
  "install" | "login" | "import" | "plan" | "train" | "finish";

export type OrganizationCompletedActions = Record<string, string>;

export interface QuickstartSignals {
  completedActions?: OrganizationCompletedActions | undefined;
  hasDatasets?: boolean | undefined;
  hasRuns?: boolean | undefined;
  hasDeployedModels?: boolean | undefined;
}

export const isQuickstartCompleted = (
  completedActions?: OrganizationCompletedActions | undefined,
): boolean =>
  Boolean(
    completedActions?.cli_deploy || completedActions?.cli_artifacts_download,
  );

export const completedQuickstartSteps = (
  signals: QuickstartSignals,
): ReadonlySet<QuickstartStepId> => {
  const actions = signals.completedActions ?? {};
  const finishDone = Boolean(
    actions.cli_deploy ||
    actions.cli_artifacts_download ||
    signals.hasDeployedModels,
  );
  const trainDone = Boolean(actions.cli_train || signals.hasRuns || finishDone);
  const planDone = Boolean(actions.cli_train_plan || trainDone);
  const importDone = Boolean(
    actions.cli_datasets_import || signals.hasDatasets || trainDone,
  );
  const loginDone = Boolean(
    actions.cli_login || importDone || planDone || trainDone || finishDone,
  );
  const installDone = loginDone;

  const completed = new Set<QuickstartStepId>();
  if (installDone) completed.add("install");
  if (loginDone) completed.add("login");
  if (importDone) completed.add("import");
  if (planDone) completed.add("plan");
  if (trainDone) completed.add("train");
  if (finishDone) completed.add("finish");

  return completed;
};

export interface QuickstartStep {
  id: QuickstartStepId;
  title: string;
  /* Paragraphs split by a blank line; `code` and [links](/path) inline, a
     path being on the website. */
  description: string;
  command: string;
}

const TRAIN_FLAGS = `--dataset ${QUICKSTART_DATASET} --name ${QUICKSTART_MODEL_NAME} --recipe sft \\
  --model qwen/qwen3.5-0.8b --batch-size 8 --epochs 3 --thinking off`;

export const QUICKSTART_STEPS: QuickstartStep[] = [
  {
    id: "install",
    title: "Install the CLI",
    description: "",
    command: "brew install gradiated/tap/grad",
  },
  {
    id: "login",
    title: "Sign in from your terminal",
    description: `Use \`grad login --device\` over SSH or in containers.

Prefer to run locally? Start a local stack with \`grad local up\` instead of \`grad login\` – see [self-hosting](/docs/training/self-hosting/) for setting up in your Kubernetes cluster.`,
    command: "grad login",
  },
  {
    id: "import",
    title: "Import a dataset",
    description: `Let's pull in some Yoda sentences to train on. Much to learn, your model has. You can pull your own data in from integrations like Langfuse, Braintrust or PostHog.`,
    command: `grad datasets import hf dvgodoy/yoda_sentences \\
  --split train \\
  --column prompt=sentence \\
  --column completion=translation_extra`,
  },
  {
    id: "plan",
    title: "See what training will cost",
    description: `This training run will use the SFT recipe: we'll train a 0.8B parameter Qwen3.5 model to talk like Yoda. The \`--plan\` flag gives you the configuration for the run (learning rate, training data size, estimated cost etc.).

This run would cost $0.01, but it's covered from your free credits.`,
    command: `grad train --plan \\
  ${TRAIN_FLAGS}`,
  },
  {
    id: "train",
    title: "Train your model",
    description:
      "Fine-tunes a 0.8B Qwen3.5 model to talk like Yoda. Watch the loss go down.",
    command: `grad train \\
  ${TRAIN_FLAGS} \\
  --max-cost-usd 1 --wait`,
  },
  {
    id: "finish",
    title: "Deploy or download your model",
    description: "Deploy it to try it in the Playground, or take the weights.",
    command: `grad deploy ${QUICKSTART_MODEL_NAME}@latest`,
  },
];

export const QUICKSTART_DOWNLOAD_COMMAND = `grad artifacts download ${QUICKSTART_MODEL_NAME}@latest --output ./${QUICKSTART_MODEL_NAME}`;

export const PLATFORMS = ["macOS", "Linux", "Windows"] as const;

export type Platform = (typeof PLATFORMS)[number];

/* The Homebrew tap serves macOS and Linux. There is no Windows build, so
   Windows runs grad under WSL, where the commands are the Linux ones. */
const WINDOWS_INSTALL = `# In WSL (Ubuntu), with Homebrew installed
brew install gradiated/tap/grad`;

export const commandFor = (command: string, platform: Platform) =>
  platform === "Windows" && command === QUICKSTART_STEPS[0]!.command
    ? WINDOWS_INSTALL
    : command;

export const detectPlatform = (): Platform => {
  const agent = navigator.userAgent;

  if (/Windows/i.test(agent)) return "Windows";

  return /Linux|X11/i.test(agent) && !/Android/i.test(agent)
    ? "Linux"
    : "macOS";
};
