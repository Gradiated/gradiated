import { CircleAlert, LoaderCircle, Undo2 } from "@/components/pixel-icons";

import { Timestamp } from "@/components/timestamp";
import { Button } from "@/components/ui/button";
import {
  formatProbability,
  QUESTION_TYPES,
  rankedProbabilities,
  runStats,
  type DecisionRun,
  type SystemOneAnswer,
} from "@/lib/decision";
import { cn } from "@/lib/utils";

export const DecisionRunCard = ({
  run,
  router = false,
  onReuse,
}: {
  run: DecisionRun;
  router?: boolean;
  onReuse?: () => void;
}) => {
  const stats = runStats(run);

  return (
    <article
      aria-label={`Decision from ${new Date(run.startedAt).toLocaleTimeString()}`}
      className="rounded-xl border bg-background"
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-2 text-xs text-muted-foreground">
        {run.status === "running" ? (
          <LoaderCircle
            aria-label="Deciding"
            className="size-3.5 animate-spin"
          />
        ) : null}
        <Timestamp value={run.startedAt} />
        {stats.length ? <span>· {stats.join(" · ")}</span> : null}
        {onReuse && run.status !== "running" ? (
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            onClick={onReuse}
          >
            <Undo2 />
            Edit request
          </Button>
        ) : null}
      </header>
      <div className="space-y-4 p-4">
        <StatePreview state={run.draft.state} />
        {run.status === "failed" ? (
          <p
            role="alert"
            className="flex items-start gap-2 text-sm text-destructive"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" />
            {run.error}
          </p>
        ) : null}
        {run.answers
          ? Object.entries(run.answers).map(([name, answer]) => (
              <Answer key={name} name={name} answer={answer} router={router} />
            ))
          : null}
      </div>
    </article>
  );
};

const StatePreview = ({ state }: { state: string }) => (
  <p className="line-clamp-2 font-mono text-xs break-all text-muted-foreground">
    {state.replace(/\s+/g, " ").trim()}
  </p>
);

const typeLabel = (type: SystemOneAnswer["type"]) =>
  QUESTION_TYPES.find(({ value }) => value === type)?.label ?? type;

const Answer = ({
  name,
  answer,
  router,
}: {
  name: string;
  answer: SystemOneAnswer;
  router: boolean;
}) => (
  <section aria-label={name} className="space-y-2">
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <h3 className="font-mono text-sm font-medium">{name}</h3>
      <span className="text-xs text-muted-foreground">
        {router ? "Route" : typeLabel(answer.type)}
      </span>
    </div>
    {answer.type === "choice" ? (
      <ChoiceAnswer answer={answer} router={router} />
    ) : answer.type === "noul" ? (
      <NoulAnswer probability={answer.noul} />
    ) : (
      <ScoreAnswer answer={answer} />
    )}
  </section>
);

const ChoiceAnswer = ({
  answer,
  router,
}: {
  answer: Extract<SystemOneAnswer, { type: "choice" }>;
  router: boolean;
}) => (
  <div className="space-y-2">
    <p className="text-sm">
      {router ? "Call " : null}
      <span className="font-semibold">{answer.choice}</span>
      <span className="text-muted-foreground">
        {" "}
        · {formatProbability(answer.confidence)}{" "}
        {router ? "chance of success" : "confidence"}
      </span>
    </p>
    <ProbabilityBars
      rows={rankedProbabilities(answer.probabilities).map(([label, value]) => ({
        label,
        value,
        selected: label === answer.choice,
      }))}
    />
    {router ? (
      <p className="text-xs text-muted-foreground">
        Each candidate&apos;s probability of succeeding is estimated on its own,
        so they need not sum to 100%.
      </p>
    ) : null}
  </div>
);

const NoulAnswer = ({ probability }: { probability: number }) => (
  <div className="space-y-2">
    <p className="text-sm">
      <span className="font-semibold">{probability >= 0.5 ? "Yes" : "No"}</span>
      <span className="text-muted-foreground">
        {" "}
        · {formatProbability(probability)} probability of yes
      </span>
    </p>
    <ProbabilityBars
      rows={[{ label: "yes", value: probability, selected: true }]}
    />
  </div>
);

const ScoreAnswer = ({
  answer,
}: {
  answer: Extract<SystemOneAnswer, { type: "score" }>;
}) => {
  const levels = Object.keys(answer.probabilities)
    .map(Number)
    .sort((a, b) => a - b);
  const top = Math.max(...levels, 0);
  const likeliest = levels.reduce(
    (best, level) =>
      (answer.probabilities[String(level)] ?? 0) >
      (answer.probabilities[String(best)] ?? 0)
        ? level
        : best,
    levels[0] ?? 0,
  );

  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-semibold">
          {answer.score.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
        <span className="text-muted-foreground">
          {" "}
          on 0–{top} · {formatProbability(answer.confidence)} confidence
        </span>
      </p>
      <ProbabilityBars
        rows={levels.map((level) => ({
          label: `${level} · ${answer.legend[String(level)] ?? ""}`,
          value: answer.probabilities[String(level)] ?? 0,
          selected: level === likeliest,
        }))}
      />
    </div>
  );
};

const ProbabilityBars = ({
  rows,
}: {
  rows: { label: string; value: number; selected: boolean }[];
}) => (
  <dl className="space-y-1.5">
    {rows.map(({ label, value, selected }) => (
      <div
        key={label}
        className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-3 gap-y-1 text-xs"
      >
        <dt
          className={cn(
            "truncate",
            selected ? "font-medium" : "text-muted-foreground",
          )}
          title={label}
        >
          {label}
        </dt>
        <dd className="text-right font-mono tabular-nums">
          {formatProbability(value)}
        </dd>
        <dd className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full",
              selected ? "bg-primary" : "bg-muted-foreground/40",
            )}
            style={{ width: `${Math.min(Math.max(value, 0), 1) * 100}%` }}
          />
        </dd>
      </div>
    ))}
  </dl>
);
