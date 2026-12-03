import type { components } from "@/api/schema";
import type { CodeLanguage } from "@/lib/playground";

// service_tier is left out: SystemOne serves only the default tier.
export type SystemOneRequest = Omit<
  components["schemas"]["SystemOneRequest"],
  "service_tier"
>;
export type SystemOneResponse = components["schemas"]["SystemOneResponse"];
export type SystemOneAnswer = components["schemas"]["SystemOneAnswer"];
export type SystemOneUsage = components["schemas"]["SystemOneUsage"];
type SystemOneQuestion = components["schemas"]["SystemOneQuestion"];
type SystemOneJson = components["schemas"]["SystemOneJson"];

// The router runtime's catalog model. Published routers are called by their own
// name; this one answers nothing under its own.
export const ROUTER_MODEL_ID = "gradiated/router-heads";

const API_BASE_URL = "https://api.gradiated.com";
const MAX_QUESTION_NAME = 200;
const MAX_OPTIONS = 255;
export const MAX_DECISION_RUNS = 20;

export type DecisionQuestionType = SystemOneQuestion["type"];

export const QUESTION_TYPES: {
  value: DecisionQuestionType;
  label: string;
  description: string;
}[] = [
  {
    value: "choice",
    label: "Choice",
    description: "Picks one option and returns a probability for each.",
  },
  {
    value: "noul",
    label: "Yes/no",
    description: "Returns the probability that the answer is yes.",
  },
  {
    value: "score",
    label: "Score",
    description: "Returns the expected level on an ordered scale, from 0.",
  },
];

export interface DecisionOption {
  name: string;
  description: string;
}

// Every type's fields are kept, so switching type and back loses nothing.
export interface DecisionQuestion {
  id: string;
  name: string;
  type: DecisionQuestionType;
  instructions: string;
  options: DecisionOption[];
  levels: string[];
}

export interface DecisionDraft {
  state: string;
  questions: DecisionQuestion[];
}

export interface DecisionRun {
  id: string;
  model: string;
  draft: DecisionDraft;
  status: "running" | "complete" | "failed";
  startedAt: string;
  answers?: Record<string, SystemOneAnswer>;
  usage?: SystemOneUsage;
  totalMs?: number;
  error?: string;
}

export const newQuestion = (
  patch: Partial<Omit<DecisionQuestion, "id">> = {},
): DecisionQuestion => ({
  id: crypto.randomUUID(),
  name: "",
  type: "choice",
  instructions: "",
  options: [
    { name: "", description: "" },
    { name: "", description: "" },
  ],
  levels: ["", ""],
  ...patch,
});

export const exampleDraft = (): DecisionDraft => ({
  state: JSON.stringify(
    {
      ticket: "I was charged twice for my subscription. Please fix this today.",
      plan: "Team",
    },
    null,
    2,
  ),
  questions: [
    newQuestion({
      name: "category",
      instructions: "Choose the department for this ticket.",
      options: [
        { name: "billing", description: "Charges or payments" },
        { name: "technical", description: "Something is broken" },
        { name: "other", description: "Anything else" },
      ],
    }),
    newQuestion({
      name: "refund_requested",
      type: "noul",
      instructions: "Is the customer asking for money back?",
    }),
    newQuestion({
      name: "urgency",
      type: "score",
      instructions: "Rate how urgently this ticket needs attention.",
      levels: [
        "Can wait",
        "Needs attention today",
        "Needs immediate attention",
      ],
    }),
  ],
});

// A router's state is the chat its caller is about to send, and its one choice
// question offers a subset of the candidates it was trained on.
export const ROUTER_QUESTION = "model";

export const routerDraft = (candidates: readonly string[]): DecisionDraft => ({
  state: JSON.stringify(
    [
      {
        role: "user",
        content:
          "Write a Python function that merges overlapping intervals, with tests.",
      },
    ],
    null,
    2,
  ),
  questions: [
    newQuestion({
      name: ROUTER_QUESTION,
      options: candidates.map((name) => ({ name, description: "" })),
    }),
  ],
});

// Text that parses as a JSON object or array is sent as JSON; anything else is text.
export const parseState = (
  text: string,
): { kind: "json"; value: SystemOneRequest["state"] } | { kind: "text" } => {
  try {
    const value: unknown = JSON.parse(text);

    if (typeof value === "object" && value !== null)
      return { kind: "json", value: value as SystemOneRequest["state"] };
  } catch {
    // Not JSON: the state is text.
  }

  return { kind: "text" };
};

const filled = (values: readonly string[]) =>
  values.map((value) => value.trim()).filter(Boolean);

const filledOptions = (options: readonly DecisionOption[]) =>
  options
    .map(({ name, description }) => ({
      name: name.trim(),
      description: description.trim(),
    }))
    .filter(({ name }) => name);

export interface DraftProblems {
  state?: string;
  questions: Record<string, string>;
  form?: string;
}

export const draftProblems = (
  draft: DecisionDraft,
  { router = false }: { router?: boolean } = {},
): DraftProblems => {
  const problems: DraftProblems = { questions: {} };
  const state = parseState(draft.state);

  if (!draft.state.trim()) problems.state = "Enter the state to decide on.";
  else if (router && (state.kind !== "json" || !Array.isArray(state.value)))
    problems.state =
      'A router reads chat messages: a JSON array such as [{"role": "user", "content": "…"}].';

  if (!draft.questions.length) problems.form = "Add a question.";

  const names = draft.questions.map(({ name }) => name.trim());

  for (const [index, question] of draft.questions.entries()) {
    const name = names[index] ?? "";
    const problem = questionProblem(question, name, names);
    if (problem) problems.questions[question.id] = problem;
  }

  return problems;
};

const questionProblem = (
  question: DecisionQuestion,
  name: string,
  names: readonly string[],
): string | undefined => {
  if (!name) return "Name the question.";

  if (name.length > MAX_QUESTION_NAME)
    return `Use at most ${MAX_QUESTION_NAME} characters for the name.`;

  if (names.indexOf(name) !== names.lastIndexOf(name))
    return "Give each question a different name.";

  if (question.type === "choice") {
    const options = filledOptions(question.options).map(
      (option) => option.name,
    );

    if (!options.length) return "Add at least one option.";

    if (new Set(options).size !== options.length)
      return "Give each option a different name.";

    if (options.length > MAX_OPTIONS)
      return `Use at most ${MAX_OPTIONS} options.`;
  }

  if (question.type === "score") {
    const levels = filled(question.levels);

    if (!levels.length) return "Add at least one level.";

    if (levels.length > MAX_OPTIONS)
      return `Use at most ${MAX_OPTIONS} levels.`;
  }

  return undefined;
};

export const hasProblems = (problems: DraftProblems) =>
  Boolean(
    problems.state || problems.form || Object.keys(problems.questions).length,
  );

const requestQuestion = (question: DecisionQuestion): SystemOneQuestion => {
  const instructions = question.instructions.trim();
  const common = instructions ? { instructions } : {};

  switch (question.type) {
    case "choice": {
      const options = filledOptions(question.options);

      // Undescribed options go as a list, which keeps their order.
      return {
        type: "choice",
        ...common,
        criteria: options.some(({ description }) => description)
          ? Object.fromEntries(
              options.map(({ name, description }) => [
                name,
                description || null,
              ]),
            )
          : options.map(({ name }) => name),
      };
    }
    case "noul":
      return { type: "noul", ...common };
    case "score":
      return { type: "score", ...common, criteria: filled(question.levels) };
  }
};

export const decisionRequest = (
  model: string,
  draft: DecisionDraft,
): SystemOneRequest => {
  const state = parseState(draft.state);

  return {
    model,
    state: state.kind === "json" ? state.value : draft.state.trim(),
    questions: Object.fromEntries(
      draft.questions.map((question) => [
        question.name.trim(),
        requestQuestion(question),
      ]),
    ),
  };
};

const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});

export const formatProbability = (value: number) => percent.format(value);

export const rankedProbabilities = (
  probabilities: Readonly<Record<string, number>>,
): [string, number][] =>
  Object.entries(probabilities).sort(([, a], [, b]) => b - a);

export const runStats = ({ usage, totalMs }: DecisionRun): string[] => [
  ...(totalMs === undefined ? [] : [`${Math.round(totalMs)} ms`]),
  ...(usage
    ? [
        `${usage.input_tokens.toLocaleString()} input tokens`,
        ...(usage.cached_input_tokens
          ? [`${usage.cached_input_tokens.toLocaleString()} cached`]
          : []),
      ]
    : []),
];

const indent = (text: string, spaces: number) =>
  text.replaceAll("\n", `\n${" ".repeat(spaces)}`);

// JSON string and number literals are valid Python; the constants are not.
export const pythonLiteral = (value: unknown, depth = 0): string => {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value !== "object") return JSON.stringify(value);

  const inner = " ".repeat(4 * (depth + 1));
  const outer = " ".repeat(4 * depth);
  const items = Array.isArray(value)
    ? value.map((item) => pythonLiteral(item, depth + 1))
    : Object.entries(value).map(
        ([key, item]) =>
          `${JSON.stringify(key)}: ${pythonLiteral(item, depth + 1)}`,
      );
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];

  return items.length
    ? `${open}\n${items.map((item) => `${inner}${item},`).join("\n")}\n${outer}${close}`
    : `${open}${close}`;
};

export const decisionSnippet = (
  language: CodeLanguage,
  request: SystemOneRequest,
): string => {
  switch (language) {
    case "curl":
      return `curl ${API_BASE_URL}/v1/systemone \\
  -H "Authorization: Bearer $GRADIATED_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(request, null, 2).replaceAll("'", "'\\''")}'`;
    case "python":
      return `import os

import requests

response = requests.post(
    "${API_BASE_URL}/v1/systemone",
    headers={"Authorization": f"Bearer {os.environ['GRADIATED_API_KEY']}"},
    json=${pythonLiteral(request, 1)},
    timeout=30,
)
response.raise_for_status()

for name, answer in response.json()["answers"].items():
    print(name, answer)`;
    case "typescript":
      return `const response = await fetch("${API_BASE_URL}/v1/systemone", {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.GRADIATED_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(${indent(JSON.stringify(request, null, 2), 2)}),
});
if (!response.ok) throw new Error(await response.text());

const { answers } = await response.json();
console.log(answers);`;
  }
};

// A run cannot resume after a reload, so one saved while running ends as failed.
export const settledRuns = (runs: readonly DecisionRun[]): DecisionRun[] =>
  runs.map((run) =>
    run.status === "running"
      ? { ...run, status: "failed", error: "The page closed before an answer." }
      : run,
  );
