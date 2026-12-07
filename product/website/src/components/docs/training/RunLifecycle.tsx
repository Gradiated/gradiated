import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { Link } from "react-router-dom";

import { CodeSample, SdkCodeSample } from "./CodeSample";
import { SDK_SAMPLES } from "./api-sdk";
import recorded from "../../../docs/training/generated/api-responses.json";

type Station = {
  id: string;
  name: string;
  gives: string;
  what: string;
  operation: string;
  output?: string;
  outputLabel?: string;
  href?: string;
};

const plan = recorded.responses.planRun.body;

const STATIONS: Station[] = [
  {
    id: "traces",
    name: "Traces",
    gives: "records",
    what: "Production logs or labeled examples, as chat records. Push a file, import from Hugging Face, or sync Langfuse, LangSmith, Braintrust or PostHog on a schedule.",
    operation: "pushDatasetRecords",
    href: "/docs/training/trajectories/",
  },
  {
    id: "dataset",
    name: "Dataset",
    gives: "versioned records",
    what: "Every push, import or sync adds an immutable version, and a run pins one, so you can always say what a model learned from. Preview which tokens will train before you pay for anything.",
    operation: "renderDataset",
    href: "/docs/training/trajectories/",
  },
  {
    id: "plan",
    name: "Plan",
    gives: "$0 plan",
    what: "A dry run resolves every default, checks your records, splits train and eval by session, and prices the run in tokens. Nothing starts and nothing is billed.",
    operation: "planRun",
    outputLabel: "Recorded plan",
    output: JSON.stringify(
      {
        model: plan.resolved_config.model,
        dataset_version: plan.dataset_version,
        estimated_steps: plan.estimated_steps,
        estimated_tokens: plan.estimated_tokens,
      },
      null,
      2,
    ),
    href: "/docs/training/recipes/",
  },
  {
    id: "run",
    name: "Run",
    gives: "checkpoints",
    what: "The run waits for a GPU, trains, evaluates on the held-out split and checkpoints as it goes. If the worker is lost it requeues and resumes from the last checkpoint; at max_cost_usd it stops with stopped_budget and keeps a checkpoint.",
    operation: "createRun",
    href: "/docs/training/tuning-troubleshooting/",
  },
  {
    id: "artifact",
    name: "Artifact",
    gives: "adapter",
    what: "The best checkpoint by held-out eval, as a versioned .grad bundle: a PEFT LoRA adapter, merged weights, or a task bundle for routers and decision models. Its manifest records the base model, template and training settings.",
    operation: "downloadArtifact",
    href: "/docs/training/deploying/",
  },
  {
    id: "eval",
    name: "Evaluate",
    gives: "scorecard",
    what: "Score the artifact against its base and any other model on held-out tasks, with confidence intervals, pass@k and cost per thousand tasks.",
    operation: "createEval",
  },
  {
    id: "serve",
    name: "Serve",
    gives: "next version",
    what: "Serve the adapter on vLLM or SGLang (one-click Gradiated Cloud publishing is coming soon) and log outcomes in your observability tool. A source sync turns them into the next dataset version, and the loop starts again.",
    operation: "syncSource",
    href: "/docs/training/deploying/",
  },
];

const RUN_PHASES = [
  { id: "queued", label: "Waiting for a GPU" },
  { id: "training", label: "Training, eval every 10% of steps" },
  { id: "checkpoint", label: "Checkpoint saved" },
  { id: "lost", label: "Worker lost: attempt 2 requeued" },
  { id: "resume", label: "Resumed from the last checkpoint" },
  { id: "completed", label: "Completed: best checkpoint selected" },
];

export const RunLifecycle = ({
  start = "plan",
}: {
  start?: string;
}): ReactElement => {
  const initial = Math.max(
    0,
    STATIONS.findIndex((station) => station.id === start),
  );
  const [active, setActive] = useState(initial);
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(false);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const panelId = useId();
  const station = STATIONS[active];

  useEffect(() => {
    if (!playing) return;

    const timer = window.setTimeout(
      () => {
        if (station.id === "run" && phase < RUN_PHASES.length - 1) {
          setPhase(phase + 1);
          return;
        }
        if (active === STATIONS.length - 1) {
          setPlaying(false);
          return;
        }
        setActive(active + 1);
        setPhase(0);
      },
      station.id === "run" ? 1100 : 2600,
    );
    return () => window.clearTimeout(timer);
  }, [playing, active, phase, station.id]);

  const select = (index: number) => {
    setActive(index);
    setPhase(STATIONS[index].id === "run" ? 0 : phase);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowLeft: active - 1,
      Home: 0,
      End: STATIONS.length - 1,
    };
    const next = keys[event.key];
    if (next === undefined) return;

    event.preventDefault();
    const index = (next + STATIONS.length) % STATIONS.length;
    setPlaying(false);
    select(index);
    tabs.current[index]?.focus();
  };

  return (
    <figure className="gr-dx gr-dx-life">
      <div className="gr-dx-life-track">
        <div
          aria-label="Training lifecycle"
          className="gr-dx-life-stations"
          role="tablist"
        >
          {STATIONS.map((item, index) => (
            <button
              aria-controls={panelId}
              aria-selected={index === active}
              className="gr-dx-life-station"
              data-past={index < active ? "true" : undefined}
              key={item.id}
              onClick={() => {
                setPlaying(false);
                select(index);
              }}
              onKeyDown={onKeyDown}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              role="tab"
              tabIndex={index === active ? 0 : -1}
              type="button"
            >
              <span aria-hidden="true" className="gr-dx-life-mark" />
              <span className="gr-dx-life-name">{item.name}</span>
              <span className="gr-dx-life-gives">{item.gives}</span>
            </button>
          ))}
        </div>
        <div aria-hidden="true" className="gr-dx-life-loop">
          <span>next sync: new dataset version</span>
        </div>
      </div>

      <div className="gr-dx-life-panel" id={panelId} role="tabpanel">
        <div className="gr-dx-life-copy">
          <p className="gr-dx-life-step">
            {active + 1} / {STATIONS.length}
          </p>
          <h3>{station.name}</h3>
          <p>{station.what}</p>

          {station.id === "run" ? (
            <ol className="gr-dx-life-phases">
              {RUN_PHASES.map((item, index) => (
                <li
                  data-state={
                    index < phase ? "done" : index === phase ? "now" : undefined
                  }
                  data-tone={item.id === "lost" ? "warn" : undefined}
                  key={item.id}
                >
                  <button
                    onClick={() => {
                      setPlaying(false);
                      setPhase(index);
                    }}
                    type="button"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ol>
          ) : null}

          <div className="gr-dx-life-nav">
            <button
              className="gr-dx-button"
              onClick={() => {
                if (playing) {
                  setPlaying(false);
                  return;
                }
                if (active === STATIONS.length - 1) {
                  setActive(0);
                  setPhase(0);
                }
                setPlaying(true);
              }}
              type="button"
            >
              {playing ? "Pause" : "Walk through it"}
            </button>
            {station.href ? (
              <Link className="gr-dx-more" to={station.href}>
                {station.name}: read more
              </Link>
            ) : null}
          </div>
        </div>

        <div className="gr-dx-life-code">
          {station.id === "serve" ? (
            <CodeSample
              code="vllm serve Qwen/Qwen3-8B --enable-lora --max-lora-rank 32 --lora-modules support-sft=./support-sft"
              lang="bash"
              label="Serve · Shell"
            />
          ) : null}
          <SdkCodeSample
            title={station.id === "serve" ? "Sync source" : station.name}
            samples={SDK_SAMPLES[station.operation] ?? {}}
          />
          {station.output ? (
            <div className="gr-dx-output">
              <span className="gr-dx-small-label">{station.outputLabel}</span>
              <pre tabIndex={0}>{station.output}</pre>
            </div>
          ) : null}
        </div>
      </div>
    </figure>
  );
};

export default RunLifecycle;
