import { storageGet, storageSet } from "@/lib/safe-storage";

export const QUICKSTART_DATASET = "yoda_sentences";
export const QUICKSTART_MODEL_NAME = "yoda";

export type QuickstartStepId =
  "install" | "login" | "import" | "plan" | "train" | "finish";

export interface QuickstartStep {
  id: QuickstartStepId;
  title: string;
  /* Paragraphs split by a blank line; `code` and [links](/path) inline, a
     path being on the website. */
  description: string;
  command: string;
}

const TRAIN_FLAGS = `--dataset ${QUICKSTART_DATASET} --name ${QUICKSTART_MODEL_NAME} --recipe sft \\
  --model qwen/qwen3-0.6b --batch-size 8 --epochs 3 --thinking off`;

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
    description: `This training run will use the SFT recipe: we'll train a 0.6B parameter Qwen model to talk like Yoda. The \`--plan\` flag gives you the configuration for the run (learning rate, training data size, estimated cost etc.).

This run would cost $0.01, but it's covered from your free credits.`,
    command: `grad train --plan \\
  ${TRAIN_FLAGS}`,
  },
  {
    id: "train",
    title: "Train your model",
    description:
      "Fine-tunes a 0.6B Qwen model to talk like Yoda. Watch the loss go down.",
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

export type TrainingState = "none" | "running" | "completed" | "failed";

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

export interface QuickstartSignals {
  cliInstalled?: boolean;
  /* Said by the person: the console can't see a plan being made. */
  planned?: boolean;
  cliSignedIn: boolean;
  datasetImported: boolean;
  training: TrainingState;
  deployed: boolean;
  downloaded: boolean;
}

export type StepState = "done" | "current" | "upcoming";

/* A step nobody can observe (install, the plan) counts as done once a
   later step is seen. */
export const quickstartProgress = (signals: QuickstartSignals) => {
  const seen: Record<QuickstartStepId, boolean> = {
    install: signals.cliInstalled ?? false,
    login: signals.cliSignedIn,
    import: signals.datasetImported,
    plan: (signals.planned ?? false) || signals.training !== "none",
    train: signals.training === "completed",
    finish: signals.deployed || signals.downloaded,
  };
  const ids = QUICKSTART_STEPS.map((step) => step.id);
  const lastSeen = ids.reduce(
    (last, id, index) => (seen[id] ? index : last),
    -1,
  );
  const done = (index: number) => index <= lastSeen;
  const current = ids.findIndex((_, index) => !done(index));

  return {
    current: current === -1 ? null : ids[current]!,
    state: (id: QuickstartStepId): StepState => {
      const index = ids.indexOf(id);

      if (done(index)) return "done";

      return index === current ? "current" : "upcoming";
    },
    complete: current === -1,
  };
};

const storageKey = (name: string, workspaceId: string) =>
  `gradiated:quickstart:${name}:${workspaceId}`;

/* `grad login` approved in this browser, by this person, for this
   workspace: approving for one workspace doesn't sign the CLI in to another,
   and another person on the same browser starts over. */
export const cliSignedInKey = (userId: string, workspaceId: string) =>
  `gradiated:quickstart:cli-signed-in:${userId}:${workspaceId}`;

export const markCliSignedIn = (userId: string, workspaceId: string) =>
  storageSet(cliSignedInKey(userId, workspaceId), new Date().toISOString());

export const readCliSignedIn = (userId: string, workspaceId: string) =>
  storageGet(cliSignedInKey(userId, workspaceId)) !== null;

export const readFlag = (name: string, workspaceId: string) =>
  storageGet(storageKey(name, workspaceId)) !== null;

export const writeFlag = (name: string, workspaceId: string) =>
  storageSet(storageKey(name, workspaceId), "1");
