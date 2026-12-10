import { Play, Scale, Square } from "@/components/pixel-icons";
import { useRef, useState } from "react";

import { DecisionEditor } from "@/components/playground/decision-editor";
import { DecisionRunCard } from "@/components/playground/decision-run";
import { Button } from "@/components/ui/button";
import {
  draftProblems,
  hasProblems,
  type DecisionDraft,
  type DecisionRun,
  type DraftProblems,
} from "@/lib/decision";
import type { PlaygroundModel } from "@/lib/playground";

const NO_PROBLEMS: DraftProblems = { questions: {} };

export const DecisionPlayground = ({
  model,
  draft,
  candidates,
  runs,
  running,
  onChange,
  onRun,
  onStop,
}: {
  model: PlaygroundModel;
  draft: DecisionDraft;
  candidates: readonly string[] | undefined;
  runs: readonly DecisionRun[];
  running: boolean;
  onChange: (draft: DecisionDraft) => void;
  onRun: () => void;
  onStop: () => void;
}) => {
  // Problems show once a run is attempted, not while a new question is typed.
  const [attempted, setAttempted] = useState(false);
  const router = model.kind === "router";
  const problems = draftProblems(draft, { router });
  const invalid = hasProblems(problems);

  const request = useRef<HTMLDivElement>(null);

  const run = () => {
    if (running) return;

    setAttempted(true);
    if (!invalid) {
      onRun();
      return;
    }

    requestAnimationFrame(() =>
      request.current
        ?.querySelector('[role="alert"]')
        ?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };

  return (
    <div className="grid min-h-0 flex-1 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <section
        aria-label="Request"
        className="flex min-h-0 flex-col border-b xl:border-r xl:border-b-0"
      >
        <div ref={request} className="min-h-0 flex-1 overflow-y-auto p-5">
          {router && !candidates ? (
            <p className="text-sm text-muted-foreground">
              Loading the router&apos;s candidates…
            </p>
          ) : (
            <DecisionEditor
              draft={draft}
              problems={attempted ? problems : NO_PROBLEMS}
              candidates={router ? candidates : undefined}
              onChange={onChange}
              onRun={run}
            />
          )}
        </div>
        <div className="flex items-center justify-between gap-3 border-t p-3">
          <span className="text-xs text-muted-foreground">
            ⌘/Ctrl+Enter in the {router ? "messages" : "state"} runs it
          </span>
          {running ? (
            <Button variant="outline" onClick={onStop}>
              <Square className="fill-current" />
              Stop
            </Button>
          ) : (
            <Button
              disabled={
                !model.available ||
                (router && !candidates) ||
                (attempted && invalid)
              }
              onClick={run}
            >
              <Play />
              {router ? "Route" : "Decide"}
            </Button>
          )}
        </div>
      </section>
      <section
        aria-label="Answers"
        className="min-h-0 overflow-y-auto bg-muted/20 p-5"
      >
        {runs.length ? (
          <div className="space-y-4">
            {runs.map((entry) => (
              <DecisionRunCard
                key={entry.id}
                run={entry}
                router={router}
                onReuse={() => onChange(entry.draft)}
              />
            ))}
          </div>
        ) : (
          <div className="grid h-full min-h-48 place-items-center text-center">
            <div className="max-w-sm">
              <span className="mx-auto grid size-11 place-items-center rounded-xl bg-muted">
                <Scale className="size-5 text-muted-foreground" />
              </span>
              <p className="mt-4 font-medium">
                {router ? `Route with ${model.label}` : `Ask ${model.label}`}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {router
                  ? "Paste the messages you would send to an LLM. The router answers with the candidate to call and each candidate's chance of success."
                  : "Describe a state and ask choice, yes/no or score questions about it. Answers come back as calibrated probabilities, not generated text."}
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
