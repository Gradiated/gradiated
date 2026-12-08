export const QUICKSTART_DATASET = "yoda_sentences";
export const QUICKSTART_MODEL_NAME = "yoda";

export type QuickstartStepId =
  "install" | "login" | "import" | "plan" | "train" | "finish";

export interface QuickstartStep {
  id: QuickstartStepId;
  title: string;
  description: string;
  command: string;
}

const TRAIN_FLAGS = `--dataset ${QUICKSTART_DATASET} --name ${QUICKSTART_MODEL_NAME} --recipe sft \\
  --model qwen/qwen3-0.6b --batch-size 8 --epochs 3 --thinking off`;

export const QUICKSTART_STEPS: QuickstartStep[] = [
  {
    id: "install",
    title: "Install the CLI",
    description: "grad is the command line tool for training models.",
    command: "brew install gradiated/tap/grad",
  },
  {
    id: "login",
    title: "Sign in from your terminal",
    description:
      "Opens this browser to connect the CLI to your account. Use grad login --device over SSH.",
    command: "grad login",
  },
  {
    id: "import",
    title: "Import a dataset",
    description:
      "Some Yoda sentences to train on. Much to learn, your model has.",
    command: `grad datasets import hf dvgodoy/yoda_sentences \\
  --split train \\
  --column prompt=sentence \\
  --column completion=translation_extra`,
  },
  {
    id: "plan",
    title: "See what training will cost",
    description:
      "--plan shows the run's settings and estimated cost without starting it. Your free credit covers it.",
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

export interface QuickstartSignals {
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
    install: false,
    login: signals.cliSignedIn,
    import: signals.datasetImported,
    plan: signals.training !== "none",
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

export const CLI_SIGNED_IN_KEY = "gradiated:quickstart:cli-signed-in";

export const markCliSignedIn = () => {
  try {
    localStorage.setItem(CLI_SIGNED_IN_KEY, new Date().toISOString());
  } catch {
    /* Storage can be unavailable (private mode); the step then ticks off later. */
  }
};

export const readFlag = (name: string, workspaceId: string) => {
  try {
    return localStorage.getItem(storageKey(name, workspaceId)) !== null;
  } catch {
    return false;
  }
};

export const writeFlag = (name: string, workspaceId: string) => {
  try {
    localStorage.setItem(storageKey(name, workspaceId), "1");
  } catch {
    /* See markCliSignedIn. */
  }
};

export const readCliSignedIn = () => {
  try {
    return localStorage.getItem(CLI_SIGNED_IN_KEY) !== null;
  } catch {
    return false;
  }
};
