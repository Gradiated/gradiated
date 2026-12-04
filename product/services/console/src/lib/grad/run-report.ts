import type { models } from "@gradiated/grad";

import { ROUTER_MODEL_ID } from "@/lib/decision";
import type { EvalReport, RecipeKind, Run } from "@/lib/grad/types";

/**
 * Router and decision runs get their own run view: what they trained, loss
 * over epochs, held-out examples, results and calibration, and Deploy. The
 * data contract is grad's docs/RUN_REPORTS.md (run report contract v1); this
 * module mirrors grad's server/ui/src/lib/run-report.ts.
 *
 * The sections are read through `normalize`, which camelCases schema keys and
 * keeps user keys (model and question names). It works whether the
 * @gradiated/grad SDK already decodes them (newer releases) or passes them
 * through as wire JSON (older ones).
 */

export type ModelShape = "router" | "decision";

export const modelShapeOf = (kind: RecipeKind | string): ModelShape | null =>
  kind === "router" || kind === "decision" ? kind : null;

// ---------------------------------------------------------------- types

export type RouterReport = models.RouterReport;
export type DecisionReport = models.DecisionReport;
export type DecisionQuestion = models.DecisionQuestionReport;
export type QuestionType = DecisionQuestion["type"];
export type CurvePoint =
  RouterReport["training"]["curves"][number]["epochs"][number];
export type CalibrationBin = RouterReport["calibration"] extends infer C
  ? C extends { all: (infer B)[] }
    ? B
    : never
  : never;
export type HeadConfig = RouterReport["head"];
export type RunExample = models.RunExample;
export type RunExamplesPage = models.RunExamplesPage;
export type RouterExample = models.RouterExample;
export type DecisionAnswer = models.DecisionAnswer;

export interface QuestionResult {
  type: QuestionType;
  examples: number;
  accuracy: number | null;
  ece: number | null;
  temperature: number | null;
  brier?: number | null;
  auroc?: number | null;
  mae?: number | null;
  macroF1?: number | null;
  perOption?: Record<
    string,
    {
      precision: number | null;
      recall: number | null;
      f1: number | null;
      support: number;
    }
  >;
  confusionMatrix?: { labels: string[]; matrix: number[][] };
  zeroShot?: {
    accuracy?: number | null;
    auroc?: number | null;
    macroF1?: number | null;
  };
}

// ---------------------------------------------------------------- normalize

/**
 * A shape: `{}` is an object whose keys are schema keys (camelCased, values
 * kept), a field map recurses into named fields, `["map", s]` is an object
 * keyed by user data (keys kept, values shaped by `s`) and `[s]` an array.
 */
type Shape = { [key: string]: Shape } | ["map", Shape] | [Shape];

const LEAF: Shape = {};
const map = (inner: Shape): Shape => ["map", inner];
const list = (inner: Shape): Shape => [inner];

const camel = (key: string) =>
  key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const normalize = (value: unknown, shape: Shape): unknown => {
  if (Array.isArray(shape)) {
    if (shape[0] === "map") {
      if (!isRecord(value)) return value;
      const inner = shape[1] as Shape;
      return Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, normalize(v, inner)]),
      );
    }
    return Array.isArray(value)
      ? value.map((v) => normalize(v, shape[0] as Shape))
      : value;
  }
  if (!isRecord(value)) return value;

  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => {
      const key = camel(k);
      const inner = (shape as Record<string, Shape>)[key];
      return [key, inner ? normalize(v, inner) : v];
    }),
  );
};

const NUMBERS = map(LEAF);
const BINS = list(LEAF);
const CURVES = list({ epochs: list(LEAF) });

const ROUTER_SHAPE: Shape = {
  backbone: LEAF,
  head: LEAF,
  data: { prompts: LEAF, skipped: NUMBERS },
  training: { curves: CURVES },
  calibration: { all: BINS, candidates: map(BINS) },
};

const DECISION_SHAPE: Shape = {
  backbone: LEAF,
  head: LEAF,
  data: { skipped: NUMBERS },
  questions: map({
    optionText: NUMBERS,
    examples: LEAF,
    labels: { train: NUMBERS, report: NUMBERS },
    training: { curves: CURVES },
    calibration: BINS,
  }),
};

const HEADS_SHAPE: Shape = map({
  perOption: map(LEAF),
  confusionMatrix: LEAF,
  zeroShot: LEAF,
});

const section = (report: EvalReport | null | undefined, key: string) =>
  report ? (report as unknown as Record<string, unknown>)[key] : undefined;

export const routerReportOf = (
  report: EvalReport | null | undefined,
): RouterReport | null => {
  const raw = section(report, "router");
  return isRecord(raw) ? (normalize(raw, ROUTER_SHAPE) as RouterReport) : null;
};

export const decisionReportOf = (
  report: EvalReport | null | undefined,
): DecisionReport | null => {
  const raw = section(report, "decision");
  return isRecord(raw)
    ? (normalize(raw, DECISION_SHAPE) as DecisionReport)
    : null;
};

export const questionResultsOf = (
  report: EvalReport | null | undefined,
): Record<string, QuestionResult | null> => {
  const raw = section(report, "heads");
  return isRecord(raw)
    ? (normalize(raw, HEADS_SHAPE) as Record<string, QuestionResult | null>)
    : {};
};

// ---------------------------------------------------------------- router

const params = (run: Run): Record<string, unknown> =>
  (run.resolvedConfig.recipeParams ?? {}) as Record<string, unknown>;

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

export const routerCandidates = (run: Run): string[] => {
  const reported = strings(run.evalReport?.candidates);
  if (reported.length) return reported;
  const p = params(run);
  return strings(p.candidates).length
    ? strings(p.candidates)
    : strings(p.models);
};

export const routerFallback = (run: Run): string | null => {
  const reported = run.evalReport?.fallbackModel;
  if (typeof reported === "string") return reported;
  const asked = params(run).fallback;
  return typeof asked === "string" ? asked : null;
};

export type LabelSource =
  | { kind: "score"; score: string }
  | { kind: "judge"; items: number; evalId: string | null }
  | { kind: "only_score" };

export const labelSourceOf = (run: Run): LabelSource => {
  const rubric = params(run).rubric;
  if (typeof rubric === "string") return { kind: "score", score: rubric };
  if (Array.isArray(rubric))
    return {
      kind: "judge",
      items: rubric.length,
      evalId: run.resolvedConfig.labelEvalId ?? null,
    };
  return { kind: "only_score" };
};

const percentText = (v: number) => `${Math.round(v * 100)}%`;
const points = (v: number) => `${Math.round(Math.abs(v) * 1000) / 10}`;

/** A quality difference on the 0–1 score scale in points (0.0135 → "1.4 pts"), as the headline says it. */
export const formatPoints = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : `${v < 0 ? "−" : ""}${points(v)} pts`;

/** A share as a whole percent ("62%"), as grad's run page shows the headline figures. */
export const formatPercent = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : percentText(v);

/** e.g. "Sends 62% of traffic to claude-sonnet-5-5, saving ~41% of cost for ≤2 points of quality." */
export const routerHeadline = (
  run: Run,
  shares: Record<string, number | null>,
): string | null => {
  const report = run.evalReport;
  const ps = report?.paretoSummary;
  const fallback = routerFallback(run);
  if (!report || !ps || !fallback) return null;
  if (ps.offloadRate === null)
    return "Not enough fully scored held-out prompts to measure routing.";
  if (report.routesAnyTraffic === false || ps.offloadRate === 0)
    return `Keeps every request on ${fallback}: no cheaper candidate held quality on the held-out prompts.`;
  const targets = Object.entries(shares)
    .filter(([m, s]) => m !== fallback && (s ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const where =
    targets.length === 1 ? `to ${targets[0]![0]}` : `away from ${fallback}`;
  const saving =
    ps.costSavingsPct !== null && ps.costSavingsPct > 0
      ? `, saving ~${percentText(ps.costSavingsPct)} of cost`
      : "";
  const ci = ps.qualityDropCi95;
  const drop =
    ps.qualityDrop === null
      ? ""
      : ci && ci.length === 2 && ci[1] !== undefined
        ? ` for ≤${points(Math.max(ci[1], 0))} points of quality`
        : ` for ${points(ps.qualityDrop)} points of quality`;
  return `Sends ${percentText(ps.offloadRate)} of traffic ${where}${saving}${drop}.`;
};

// ---------------------------------------------------------------- curves

export interface CurveRow {
  epoch: number;
  [series: string]: number | null;
}

export interface Curves {
  rows: CurveRow[];
  series: {
    key: string;
    label: string;
    split: "train" | "selection";
    kept: boolean;
  }[];
  bestEpoch: number | null;
  bestValue: number | null;
}

type CurveRun = { label: string; kept: boolean; epochs: CurvePoint[] };

/** Every run of the LR or init sweep on one epoch axis, kept run first. */
export const buildCurves = (
  runs: CurveRun[],
  bestEpoch: number | null,
): Curves => {
  const ordered = [...runs].sort((a, b) => Number(b.kept) - Number(a.kept));
  const epochs = [
    ...new Set(ordered.flatMap((r) => r.epochs.map((e) => e.epoch))),
  ].sort((a, b) => a - b);
  const rows: CurveRow[] = epochs.map((epoch) => ({ epoch }));
  const series: Curves["series"] = [];
  ordered.forEach((r, i) => {
    const train = `s${i}t`;
    const held = `s${i}h`;
    const hasHeld = r.epochs.some((e) => e.selectionLoss !== null);
    for (const e of r.epochs) {
      const row = rows[epochs.indexOf(e.epoch)]!;
      row[train] = e.trainLoss;
      if (hasHeld) row[held] = e.selectionLoss;
    }
    const name = r.label ? `${r.label} ` : "";
    series.push({
      key: train,
      label: `${name}train loss`,
      split: "train",
      kept: r.kept,
    });
    if (hasHeld)
      series.push({
        key: held,
        label: `${name}test loss`,
        split: "selection",
        kept: r.kept,
      });
  });
  const keptHeld = series.find((s) => s.kept && s.split === "selection");
  const bestRow = rows.find((r) => r.epoch === bestEpoch);
  const bestValue =
    keptHeld && bestRow
      ? ((bestRow[keptHeld.key] as number | null) ?? null)
      : null;
  return { rows, series, bestEpoch, bestValue };
};

export const lrLabel = (lr: number) => `lr ${lr.toExponential(0)}`;

export const routerCurves = (r: RouterReport): Curves =>
  buildCurves(
    r.training.curves.map((c) => ({
      label: r.training.curves.length > 1 ? lrLabel(c.lr) : "",
      kept: c.lr === r.training.lr,
      epochs: c.epochs,
    })),
    r.training.bestEpoch,
  );

export const questionCurves = (q: DecisionQuestion): Curves | null => {
  const t = q.training;
  if (!t) return null;
  return buildCurves(
    t.curves.map((c) => ({
      label: `${c.init} ${lrLabel(c.lr)}`,
      kept: c.init === t.init && c.lr === t.lr,
      epochs: c.epochs,
    })),
    t.bestEpoch,
  );
};

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  noul: "Yes / no",
  choice: "Choice",
  score: "Score",
};

export const SKIP_LABEL: Record<string, string> = {
  no_prompt: "no prompt",
  unscored: "no usable score",
  not_a_candidate: "other models only",
  unanswered: "no answers",
  too_long: "over max_seq_len",
};

export const skippedText = (skipped: Record<string, number>) =>
  Object.entries(skipped)
    .filter(([, n]) => n > 0)
    .map(
      ([k, n]) =>
        `${n.toLocaleString("en-US")} ${SKIP_LABEL[k] ?? k.replace(/_/g, " ")}`,
    )
    .join(", ");

export const headText = (head: HeadConfig) => {
  const hidden =
    typeof head.hidden === "number" ? `, ${head.hidden} hidden` : "";
  if (head.kind === "mlp") return `MLP${hidden}`;
  if (head.kind === "residual_mlp") return `Residual MLP per question${hidden}`;
  return head.kind;
};

// ---------------------------------------------------------------- snippets

/**
 * The run page's "Deploy and use" card: a `grad deploy` command and typed
 * `router()` / `decision()` snippets for the deployed-model handles
 * (`client.router(..., candidates=)`, `client.decision(..., schema=)`)
 * released with `grad deploy` in @gradiated/grad 0.2.0-alpha.20.
 */
export const SHOW_SDK_SNIPPETS = true;

const quoted = (s: string) => JSON.stringify(s);

const RUST_ESCAPES: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

// Rust has no \b, \f or \uXXXX escapes, so other control characters use \u{..}.
const rustQuoted = (s: string) =>
  `"${[...s]
    .map(
      (c) =>
        RUST_ESCAPES[c] ??
        (/[\u0000-\u001f\u007f]/.test(c)
          ? `\\u{${c.codePointAt(0)!.toString(16)}}`
          : c),
    )
    .join("")}"`;

const PY_KEYWORDS = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(
    " ",
  ),
);

/**
 * Every question's Pydantic field, with attributes kept unique: names that
 * clean to the same attribute (`needs-escalation`, `needs_escalation`) get
 * `_2`, `_3` ... and the trained name as their alias.
 */
export const pyFields = (names: string[]) => {
  const used = new Set<string>();
  const out = new Map<string, { attr: string; alias: string | null }>();
  for (const name of names) {
    const field = pyField(name);
    let attr = field.attr;
    for (let i = 2; used.has(attr); i++) attr = `${field.attr}_${i}`;
    used.add(attr);
    out.set(name, { attr, alias: attr === name ? null : name });
  }
  return out;
};

/**
 * BaseModel members a field can't shadow (Pydantic v2: `model_*` is its
 * namespace; the rest are its v1-compatible methods).
 */
const PYDANTIC_RESERVED = new Set([
  "copy",
  "dict",
  "json",
  "schema",
  "schema_json",
  "validate",
  "construct",
  "parse_obj",
  "parse_raw",
  "parse_file",
  "from_orm",
  "update_forward_refs",
]);

const pyUsable = (attr: string) =>
  /^[A-Za-z][A-Za-z0-9_]*$/.test(attr) &&
  !PY_KEYWORDS.has(attr) &&
  !PYDANTIC_RESERVED.has(attr) &&
  !attr.startsWith("model_");

/**
 * A question's Pydantic field: its name when that is a usable attribute (an
 * identifier that is not a keyword, private-looking, or a BaseModel member),
 * else a cleaned attribute with `alias=` carrying the trained name, so the
 * schema (and the deployed version's check) still sees it.
 */
export const pyField = (
  name: string,
): { attr: string; alias: string | null } => {
  if (pyUsable(name)) return { attr: name, alias: null };
  // Pydantic keeps leading-underscore names private: an attribute never starts with one.
  let attr = name.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  if (
    !attr ||
    /^[0-9]/.test(attr) ||
    attr.startsWith("model_") ||
    PYDANTIC_RESERVED.has(attr)
  )
    attr = `q_${attr}`;
  if (PY_KEYWORDS.has(attr)) attr = `${attr}_`;
  return { attr, alias: name };
};

/** Names the snippets import or declare: a schema class or const can't take one. */
const SNIPPET_NAMES = new Set([
  "Grad",
  "BaseModel",
  "Field",
  "Literal",
  "Annotated",
  "Models",
]);

/** The schema's class name: a run name in PascalCase, prefixed when it would start with a digit, be a keyword or shadow a snippet name. */
const pascal = (name: string): string => {
  const joined =
    name
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((w) => w[0]!.toUpperCase() + w.slice(1))
      .join("") || "Decision";
  return /^[0-9]/.test(joined) ||
    PY_KEYWORDS.has(joined) ||
    SNIPPET_NAMES.has(joined)
    ? `Model${joined}`
    : joined;
};

// `__proto__:` (quoted or not) would set the prototype, not a field: compute it.
const tsKey = (name: string) =>
  name === "__proto__"
    ? `[${quoted(name)}]`
    : /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)
      ? name
      : quoted(name);

export const routerPython = (model: string, candidates: string[]) =>
  [
    "from typing import Literal",
    "import grad",
    "",
    `Models = Literal[${candidates.map(quoted).join(", ")}]`,
    "",
    "client = grad.Grad()",
    `router = client.router(${quoted(model)}, candidates=Models)`,
    "",
    'pick = router.select([{"role": "user", "content": prompt}])',
    "pick.model        # one of Models; the fallback if the router is unavailable",
    "pick.probabilities",
  ].join("\n");

export const routerTypeScript = (model: string, candidates: string[]) =>
  [
    'import { Grad } from "@gradiated/grad";',
    'import { z } from "zod";',
    "",
    "const client = new Grad();",
    `const router = client.router(${quoted(model)}, {`,
    `  candidates: z.enum([${candidates.map(quoted).join(", ")}]),`,
    "});",
    "",
    'const pick = await router.select([{ role: "user", content: prompt }]);',
    "pick.model; // typed as the candidates",
  ].join("\n");

/** How a score question's scale is typed so the SDK's contract check accepts it. */
export type ScoreScale =
  | { kind: "range"; lo: number; hi: number }
  | { kind: "ints"; values: number[] }
  | { kind: "ordinal"; names: string[] };

/** A level named by a number ("4", "1 - calm"): the number, as the SDKs read it. */
const NUMBERED =
  /^(-?[0-9]+(?:\.[0-9]+)?)\s*(?:[-\u2013\u2014:.)]\s+\S[\s\S]*|\s+\S[\s\S]*)?$/;

const leadingNumber = (text: string): number | null => {
  const m = NUMBERED.exec(text.trim());
  return m ? Number(m[1]) : null;
};

const consecutive = (nums: number[]): ScoreScale | null =>
  nums.length > 1 &&
  nums.every(
    (n, i) => Number.isInteger(n) && (i === 0 || n === nums[i - 1]! + 1),
  )
    ? { kind: "range", lo: nums[0]!, hi: nums[nums.length - 1]! }
    : null;

/**
 * The scale a score field needs (as grad's run page). A schema-trained
 * model's `levels` are its native values; without them the SDK compares level
 * names: numbered levels must number the field's values, and named levels are
 * an ordinal of those names. Unnumbered, unnamed levels take 0..K-1.
 */
export const scoreScale = (q: DecisionQuestion): ScoreScale => {
  if (q.levels?.length) {
    if (q.levels.every((v) => typeof v === "number"))
      return (
        consecutive(q.levels as number[]) ?? {
          kind: "ints",
          values: q.levels as number[],
        }
      );
    return { kind: "ordinal", names: q.levels.map(String) };
  }
  const text = q.optionText ?? {};
  const numbers = q.options.map((o) => leadingNumber(text[o] ?? o));
  if (numbers.every((n): n is number => n !== null)) {
    const range = consecutive(numbers);
    if (range) return range;
    // Sparse numbers ("1", "3", "5") are those ints, ascending as the SDKs read an int enum.
    if (
      numbers.every(
        (n, i) => Number.isInteger(n) && (i === 0 || n > numbers[i - 1]!),
      )
    )
      return { kind: "ints", values: numbers };
  }
  if (!Object.keys(text).length) return { kind: "ordinal", names: q.options };
  return { kind: "range", lo: 0, hi: q.options.length - 1 };
};

/** The question text, or its name: the SDKs require a description. */
const description = (field: string, q: DecisionQuestion) => q.text ?? field;

export const decisionPydantic = (
  name: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const body: string[] = [];
  let ordinal = false;
  const fields = pyFields(Object.keys(questions));
  for (const [field, q] of Object.entries(questions)) {
    const { attr, alias } = fields.get(field)!;
    const args = (...extra: string[]) =>
      [
        ...(alias ? [`alias=${quoted(alias)}`] : []),
        ...extra,
        `description=${quoted(description(field, q))}`,
      ].join(", ");
    if (q.type === "noul") body.push(`    ${attr}: bool = Field(${args()})`);
    else if (q.type === "choice")
      body.push(
        `    ${attr}: Literal[${q.options.map(quoted).join(", ")}] = Field(${args()})`,
      );
    else {
      const scale = scoreScale(q);
      if (scale.kind === "range")
        body.push(
          `    ${attr}: int = Field(${args(`ge=${scale.lo}`, `le=${scale.hi}`)})`,
        );
      else if (scale.kind === "ints")
        body.push(
          `    ${attr}: Literal[${scale.values.join(", ")}] = Field(${args()})`,
        );
      else {
        ordinal = true;
        body.push(
          `    ${attr}: Annotated[Literal[${scale.names.map(quoted).join(", ")}], grad.ordinal] = Field(${args()})`,
        );
      }
    }
  }
  if (!body.length) body.push("    pass");
  return [
    ordinal
      ? "from typing import Annotated, Literal"
      : "from typing import Literal",
    "from pydantic import BaseModel, Field",
    ...(ordinal ? ["", "import grad"] : []),
    "",
    `class ${pascal(name)}(BaseModel):`,
    ...body,
  ].join("\n");
};

const tsAccess = (field: string) =>
  /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(field) ? `.${field}` : `[${quoted(field)}]`;

export const decisionZod = (
  name: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const lines = [`const ${pascal(name)} = z.object({`];
  for (const [field, q] of Object.entries(questions)) {
    const describe = `.describe(${quoted(description(field, q))})`;
    if (q.type === "noul")
      lines.push(`  ${tsKey(field)}: z.boolean()${describe},`);
    else if (q.type === "choice")
      lines.push(
        `  ${tsKey(field)}: z.enum([${q.options.map(quoted).join(", ")}])${describe},`,
      );
    else {
      const scale = scoreScale(q);
      if (scale.kind === "range")
        lines.push(
          `  ${tsKey(field)}: z.number().int().min(${scale.lo}).max(${scale.hi})${describe},`,
        );
      else if (scale.kind === "ints")
        lines.push(
          `  ${tsKey(field)}: z.literal([${scale.values.join(", ")}])${describe},`,
        );
      else
        lines.push(
          `  ${tsKey(field)}: grad.ordinal(z.enum([${scale.names.map(quoted).join(", ")}]))${describe},`,
        );
    }
  }
  lines.push("});");
  return lines.join("\n");
};

export const decisionPython = (
  model: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const first = Object.keys(questions)[0];
  const schema = decisionPydantic(model, questions);
  return [
    schema,
    "",
    ...(schema.includes("\nimport grad\n") ? [] : ["import grad", ""]),
    "client = grad.Grad()",
    `decision = client.decision(${quoted(model)}, schema=${pascal(model)})`,
    "r = decision.decide(state)   # a string, a dict or chat messages",
    ...(first
      ? [
          `r.${pyFields(Object.keys(questions)).get(first)!.attr}`,
          pyFields(Object.keys(questions)).get(first)!.alias
            ? `r.answers[${quoted(first)}].confidence`
            : `r.answers.${first}.confidence`,
        ]
      : []),
  ].join("\n");
};

export const decisionTypeScript = (
  model: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const first = Object.keys(questions)[0];
  const schema = decisionZod(model, questions);
  return [
    schema.includes("grad.ordinal(")
      ? 'import { Grad, grad } from "@gradiated/grad";'
      : 'import { Grad } from "@gradiated/grad";',
    'import { z } from "zod";',
    "",
    schema,
    "",
    "const client = new Grad();",
    `const decision = client.decision(${quoted(model)}, { schema: ${pascal(model)} });`,
    "const r = await decision.decide(state);",
    ...(first
      ? [`r${tsAccess(first)}; // and r.answers${tsAccess(first)}?.confidence`]
      : []),
  ].join("\n");
};

const typeName = (name: string, fallback: string) => {
  const joined = name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
  return /^[A-Za-z]/.test(joined) && joined !== "Self"
    ? joined
    : `${fallback}${joined}`;
};

const uniqueNames = (
  names: string[],
  make: (n: string) => string,
  reserved: string[] = [],
) => {
  const used = new Set(reserved);
  return names.map((n) => {
    const base = make(n);
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}${k}`;
    used.add(name);
    return name;
  });
};

const RUST_KEYWORDS = new Set(
  "as async await break const continue crate do dyn else enum extern false final fn for gen if impl in let loop macro match mod move mut override priv pub ref return self static struct super trait true try type typeof unsafe unsized use virtual where while yield abstract become box".split(
    " ",
  ),
);

const snake = (name: string) => {
  const s = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const id = /^[a-z_]/.test(s) ? s : `q_${s}`;
  return RUST_KEYWORDS.has(id) ? `${id}_` : id;
};

// A tag value is a Go string literal; JSON's escapes are a subset of Go's.
const goTagValue = (s: string) => JSON.stringify(s);

// A raw string can't hold a backtick, so such a tag becomes an interpreted literal.
const goTag = (parts: string[]) => {
  const tag = parts.join(" ");
  return tag.includes("`") ? JSON.stringify(tag) : `\`${tag}\``;
};

const GO_IMPORT = 'import grad "github.com/Gradiated/grad/sdks/go"';

export const routerGo = (model: string, candidates: string[]) =>
  [
    GO_IMPORT,
    "",
    "type Model string",
    "",
    `func (Model) Values() []Model { return []Model{${candidates.map(quoted).join(", ")}} }`,
    "",
    "client := grad.NewClient()",
    `router := grad.Router[Model](client, ${quoted(model)}, grad.RouterOptions{})`,
    "",
    'pick, _ := router.Select(ctx, []map[string]any{{"role": "user", "content": prompt}}, nil)',
    "pick.Model // a Model; the fallback if the router is unavailable",
  ].join("\n");

export const routerRust = (model: string, candidates: string[]) => {
  const variants = uniqueNames(candidates, (m) => typeName(m, "Model"));
  return [
    "#[derive(Clone, serde::Serialize, serde::Deserialize, schemars::JsonSchema)]",
    "enum Model {",
    ...candidates.map(
      (m, i) => `    #[serde(rename = ${rustQuoted(m)})] ${variants[i]},`,
    ),
    "}",
    "",
    "let client = grad::Client::new();",
    `let router = client.router::<Model>(${rustQuoted(model)}, grad::RouterOptions::default())?;`,
    "",
    'let messages = [serde_json::json!({ "role": "user", "content": prompt })];',
    "let pick = router.select(&messages, grad::SelectOptions::default()).await?;",
    "pick.model; // a Model; the fallback if the router is unavailable",
  ].join("\n");
};

export const decisionGo = (
  model: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const struct = typeName(model, "Decision");
  const names = Object.keys(questions);
  const fields = uniqueNames(names, (n) => typeName(n, "Q"));
  const lines = names.map((name, i) => {
    const q = questions[name]!;
    const desc = `jsonschema_description:${goTagValue(description(name, q))}`;
    const json = `json:${goTagValue(name)}`;
    const enumTag = (values: (string | number)[]) =>
      `jsonschema:${goTagValue(values.map((v) => `enum=${String(v)}`).join(","))}`;
    if (q.type === "noul") return `\t${fields[i]} bool ${goTag([json, desc])}`;
    if (q.type === "choice")
      return `\t${fields[i]} string ${goTag([json, enumTag(q.options), desc])}`;
    const scale = scoreScale(q);
    if (scale.kind === "range")
      return `\t${fields[i]} int ${goTag([json, `jsonschema:"minimum=${scale.lo},maximum=${scale.hi}"`, desc])}`;
    if (scale.kind === "ints")
      return `\t${fields[i]} int ${goTag([json, enumTag(scale.values), desc])}`;
    return `\t${fields[i]} string ${goTag([json, enumTag(scale.names), 'grad:"ordinal"', desc])}`;
  });
  return [
    GO_IMPORT,
    "",
    `type ${struct} struct {`,
    ...lines,
    "}",
    "",
    "client := grad.NewClient()",
    `decision, _ := grad.Decision[${struct}](client, ${quoted(model)})`,
    "r, _ := decision.Decide(ctx, state, nil) // text, a JSON-serializable value or chat messages",
    ...(fields[0] ? [`r.Data.${fields[0]}`] : []),
  ].join("\n");
};

export const decisionRust = (
  model: string,
  questions: Record<string, DecisionQuestion>,
) => {
  const struct = typeName(model, "Decision");
  const derive =
    "#[derive(Clone, serde::Serialize, serde::Deserialize, schemars::JsonSchema)]";
  const names = Object.keys(questions);
  const fieldNames = uniqueNames(names, snake);
  const enums: string[] = [];
  const enumNames = uniqueNames(names, (n) => typeName(n, "Q"), [struct]);
  const stringEnum = (name: string, values: string[]) => {
    const variants = uniqueNames(values, (v) => typeName(v, "V"));
    enums.push(
      derive,
      `enum ${name} {`,
      ...values.map(
        (v, i) => `    #[serde(rename = ${rustQuoted(v)})] ${variants[i]},`,
      ),
      "}",
      "",
    );
    return name;
  };
  const fields = names.flatMap((name, i) => {
    const q = questions[name]!;
    const field = fieldNames[i]!;
    const attrs = [`    /// ${description(name, q).replace(/\n/g, " ")}`];
    if (field !== name)
      attrs.push(`    #[serde(rename = ${rustQuoted(name)})]`);
    if (q.type === "noul") return [...attrs, `    ${field}: bool,`];
    if (q.type === "choice")
      return [
        ...attrs,
        `    ${field}: ${stringEnum(enumNames[i]!, q.options)},`,
      ];
    const scale = scoreScale(q);
    if (scale.kind === "range")
      return [
        ...attrs,
        `    #[schemars(range(min = ${scale.lo}, max = ${scale.hi}))]`,
        `    ${field}: i64,`,
      ];
    if (scale.kind === "ints")
      return [
        ...attrs,
        `    #[schemars(extend("enum" = [${scale.values.join(", ")}]))]`,
        `    ${field}: i64,`,
      ];
    return [
      ...attrs,
      '    #[schemars(extend("x-grad-ordinal" = true))]',
      `    ${field}: ${stringEnum(enumNames[i]!, scale.names)},`,
    ];
  });
  return [
    ...enums,
    derive,
    `struct ${struct} {`,
    ...fields,
    "}",
    "",
    "let client = grad::Client::new();",
    `let decision = client.decision::<${struct}>(${rustQuoted(model)})?;`,
    "let r = decision.decide(&serde_json::json!(state), grad::DecideOptions::default()).await?;",
    `r.data; // Option<${struct}>`,
  ].join("\n");
};

export const deployName = (run: Pick<Run, "name">) =>
  run.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "model";

/**
 * Yes/no bins are on P(yes) against the share that were yes. As confidence, P(yes) = p is
 * confidence max(p, 1 - p), right when the answer was the likelier side, so each bin below
 * 0.5 folds onto its mirror above, weighted by count.
 */
export const yesNoAsConfidence = (bins: CalibrationBin[]): CalibrationBin[] => {
  const folded = new Map<number, { n: number; p: number; y: number }>();

  for (const b of bins) {
    if (!b.count || b.meanPredicted === null || b.meanObserved === null)
      continue;

    const low = b.meanPredicted < 0.5;
    const key = Math.round((low ? 1 - b.hi : b.lo) * 1000);
    const acc = folded.get(key) ?? { n: 0, p: 0, y: 0 };
    acc.n += b.count;
    acc.p += b.count * (low ? 1 - b.meanPredicted : b.meanPredicted);
    acc.y += b.count * (low ? 1 - b.meanObserved : b.meanObserved);
    folded.set(key, acc);
  }

  return [...folded.entries()]
    .sort(([a], [b]) => a - b)
    .map(([key, acc]) => ({
      ...bins[0]!,
      lo: key / 1000,
      hi: key / 1000 + (bins[0]!.hi - bins[0]!.lo),
      count: acc.n,
      meanPredicted: acc.p / acc.n,
      meanObserved: acc.y / acc.n,
    }));
};

export const answerText = (v: string | number | boolean) =>
  v === true ? "yes" : v === false ? "no" : String(v);

// ---------------------------------------------------------------- examples

export type ExampleFilter =
  "disagree" | "cheap" | "strong" | "quality_lost" | "wrong" | "low_confidence";

export interface ExamplesQuery {
  filter?: ExampleFilter;
  q?: string;
  question?: string;
  class?: string;
  cursor?: string;
  limit?: number;
}

const NO_EXAMPLES: RunExamplesPage = {
  runId: "",
  available: false,
  total: 0,
  data: [],
  nextCursor: null,
};

/** Error codes the SDK gives a 404 from a grad that doesn't have the route. */
const MISSING_ROUTE = new Set([
  "route_not_found",
  "http_404",
  "cloud_training_unavailable",
]);

/**
 * A grad server from before `GET /v1/runs/{id}/examples` (404
 * `route_not_found`, or a bare 404 from a proxy) means the run has no
 * examples to show, not an error: the console deploys before grad is
 * upgraded. A missing run (`not_found`) is still an error.
 */
export const isMissingExamplesRoute = (error: unknown) => {
  if (typeof error !== "object" || error === null) return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  return status === 404 && typeof code === "string" && MISSING_ROUTE.has(code);
};

export const noExamples = (runId: string): RunExamplesPage => ({
  ...NO_EXAMPLES,
  runId,
});

/** The model a run is shown as: router runs train on router-1 (a frozen cut of Qwen3.5-2B), so they show router-1. */
export const runModelId = (run: Run) =>
  run.recipeKind === "router" ? ROUTER_MODEL_ID : run.resolvedConfig.model;
