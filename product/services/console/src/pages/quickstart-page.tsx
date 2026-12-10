import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DEMO_SERVER } from "@/demo/state";
import { useDatasets, useRuns } from "@/hooks/use-grad";
import { useSession } from "@/hooks/use-session";
import { useProductContext } from "@/hooks/use-product-context";
import { useTasks } from "@/hooks/use-tasks";
import {
  CLI_SIGNED_IN_KEY,
  PLATFORMS,
  QUICKSTART_DATASET,
  QUICKSTART_DOWNLOAD_COMMAND,
  QUICKSTART_MODEL_NAME,
  QUICKSTART_STEPS,
  commandFor,
  detectPlatform,
  quickstartProgress,
  readCliSignedIn,
  readFlag,
  writeFlag,
  type Platform,
  type QuickstartStep,
  type QuickstartStepId,
  type StepState,
  type TrainingState,
} from "@/lib/quickstart";
import { CodeWindow } from "@/onboarding/code-window";
import { Mascot } from "@/onboarding/mascot";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { PixelIcon } from "@/onboarding/pixel-icon";
import { Split } from "@/onboarding/split";
import { Stage, WEBSITE_URL } from "@/onboarding/stage";

const POLL_MS = 4_000;
const JUST_DONE_MS = 1_600;
const FINISH_DELAY_MS = 1_800;
const HANDOFF_OUT_MS = 500;
const PLATFORM_KEY = "gradiated:quickstart:platform";
const DEMO = import.meta.env.VITE_DEMO === "true";

export const QuickstartPage = () => {
  const { workspaceId } = useProductContext();

  return <QuickstartBody key={workspaceId} workspaceId={workspaceId} />;
};

const useCliSignedIn = () => {
  const [signedIn, setSignedIn] = useState(readCliSignedIn);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CLI_SIGNED_IN_KEY) setSignedIn(readCliSignedIn());
    };

    window.addEventListener("storage", onStorage);

    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return signedIn;
};

/* Installing can't be seen from the console; the demo's dummy CLI says so. */
const useDemoInstalled = () => {
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!DEMO || installed) return;

    const check = () =>
      void fetch(`${DEMO_SERVER}/state`)
        .then((response) => response.json() as Promise<{ installed?: boolean }>)
        .then((state) => setInstalled(Boolean(state.installed)))
        .catch(() => {});
    check();
    const timer = setInterval(check, 1_500);

    return () => clearInterval(timer);
  }, [installed]);

  return installed;
};

const usePlatform = () => {
  const [platform, setPlatform] = useState<Platform>(() => {
    const saved = localStorage.getItem(PLATFORM_KEY);

    return (PLATFORMS as readonly string[]).includes(saved ?? "")
      ? (saved as Platform)
      : detectPlatform();
  });

  const choose = (next: string) => {
    setPlatform(next as Platform);
    localStorage.setItem(PLATFORM_KEY, next);
  };

  return [platform, choose] as const;
};

/* The step that has just ticked off on screen, for a moment. */
const useJustDone = (states: Record<QuickstartStepId, StepState>) => {
  const seen = useRef<Record<string, StepState> | null>(null);
  const [justDone, setJustDone] = useState<QuickstartStepId | null>(null);
  const key = JSON.stringify(states);

  useEffect(() => {
    const before = seen.current;
    seen.current = states;
    if (!before) return;

    const ticked = (Object.keys(states) as QuickstartStepId[]).findLast(
      (id) => states[id] === "done" && before[id] !== "done",
    );
    if (!ticked) return;

    setJustDone(ticked);
    const timer = setTimeout(() => setJustDone(null), JUST_DONE_MS);

    return () => clearTimeout(timer);
  }, [key]);

  return justDone;
};

type Handoff = "open" | "leaving" | null;

/* Leaves once this window has focus again, so coming back lands on the
   guide. */
const useHandoff = () => {
  const [handoff, setHandoff] = useState<Handoff>(null);

  useEffect(() => {
    if (handoff !== "open") return;

    let away = !document.hasFocus();
    const onBlur = () => {
      away = true;
    };
    const onFocus = () => {
      if (away) setHandoff("leaving");
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);

    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [handoff]);

  useEffect(() => {
    if (handoff !== "leaving") return;

    const timer = setTimeout(() => setHandoff(null), HANDOFF_OUT_MS);

    return () => clearTimeout(timer);
  }, [handoff]);

  return [handoff, setHandoff] as const;
};

const QuickstartBody = ({ workspaceId }: { workspaceId: string }) => {
  const navigate = useNavigate();
  const { user } = useSession();
  const datasets = useDatasets();
  const runs = useRuns();
  const tasks = useTasks();
  const cliSignedIn = useCliSignedIn();
  const cliInstalled = useDemoInstalled();
  const [platform, setPlatform] = usePlatform();
  const [downloaded, setDownloaded] = useState(() =>
    readFlag("downloaded", workspaceId),
  );
  const [finish, setFinish] = useState<"deploy" | "download">("deploy");
  const [handoff, setHandoff] = useHandoff();

  const refetchDatasets = datasets.refetch;
  const refetchRuns = runs.refetch;
  const refetchTasks = tasks.refetch;

  useEffect(() => {
    const timer = setInterval(() => {
      void refetchDatasets();
      void refetchRuns();
      void refetchTasks();
    }, POLL_MS);

    return () => clearInterval(timer);
  }, [refetchDatasets, refetchRuns, refetchTasks]);

  const dataset = datasets.data?.pages
    .flatMap((page) => page.data)
    .find((row) => row.name === QUICKSTART_DATASET);
  const run = runs.data?.pages
    .flatMap((page) => page.data)
    .find((row) => row.name === QUICKSTART_MODEL_NAME);
  const training: TrainingState = !run
    ? "none"
    : run.status === "completed"
      ? "completed"
      : run.status === "failed" || run.status === "cancelled"
        ? "failed"
        : "running";
  const deployed = Boolean(
    tasks.data?.data.find(
      (task) =>
        task.name === QUICKSTART_MODEL_NAME && task.production_version_id,
    ),
  );

  const progress = quickstartProgress({
    cliInstalled,
    cliSignedIn,
    datasetImported: Boolean(dataset),
    training,
    deployed,
    downloaded,
  });
  const states = Object.fromEntries(
    QUICKSTART_STEPS.map((step) => [step.id, progress.state(step.id)]),
  ) as Record<QuickstartStepId, StepState>;
  const doneCount = Object.values(states).filter(
    (state) => state === "done",
  ).length;
  const justDone = useJustDone(states);

  /* A finish seen live keeps its tick on screen for a moment first. */
  const loaded = Boolean(datasets.data && runs.data && tasks.data);
  const completeAtLoad = useRef<boolean | null>(null);
  if (loaded && completeAtLoad.current === null)
    completeAtLoad.current = progress.complete;
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    if (!progress.complete) return;
    writeFlag("complete", workspaceId);

    if (completeAtLoad.current) {
      setFinished(true);
      return;
    }

    const timer = setTimeout(() => setFinished(true), FINISH_DELAY_MS);

    return () => clearTimeout(timer);
  }, [progress.complete, workspaceId]);

  useEffect(() => {
    if (!justDone || !progress.current) return;

    document
      .getElementById(`step-${progress.current}`)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [justDone, progress.current]);

  useEffect(() => {
    const title = document.title;
    document.title = `${doneCount}/${QUICKSTART_STEPS.length} · Quickstart`;

    return () => {
      document.title = title;
    };
  }, [doneCount]);

  const skip = () => {
    writeFlag("skipped", workspaceId);
    void navigate({ to: "/models" });
  };

  const currentStep =
    QUICKSTART_STEPS.find((step) => step.id === progress.current) ??
    QUICKSTART_STEPS[0]!;
  const nextCommand = commandFor(currentStep.command, platform);

  const openTerminal = () => {
    void navigator.clipboard?.writeText(nextCommand).catch(() => {});
    if (DEMO)
      void fetch(`${DEMO_SERVER}/terminal`, { method: "POST" }).catch(() => {});
    setHandoff("open");
  };

  if (finished)
    return (
      <Finish
        deployed={deployed}
        runId={run?.id}
        onSkip={() => void navigate({ to: "/models" })}
      />
    );

  const detail = (step: QuickstartStep): ReactNode => {
    if (step.id === "login" && cliSignedIn) return "The CLI is connected.";

    if (step.id === "import" && dataset)
      return (
        <Link
          to="/training/datasets/$datasetName"
          params={{ datasetName: dataset.name }}
        >
          {dataset.name} imported
        </Link>
      );

    if (step.id === "train" && run)
      return (
        <Link to="/training/runs/$runId" params={{ runId: run.id }}>
          {training === "running"
            ? `Training is ${run.status}. Watch the loss`
            : training === "failed"
              ? `The run ${run.status}. See what happened`
              : "Trained. See the run"}
        </Link>
      );

    if (step.id === "finish" && deployed) return "Your model is live.";
    if (step.id === "finish" && downloaded) return "Weights downloaded.";

    return null;
  };

  /* What a done step's row says on the right: something of its own, or
     nothing. */
  const note = (step: QuickstartStep): ReactNode => {
    if (step.id === "login") return user?.email ?? null;
    if (step.id === "import" && dataset) return <code>{dataset.name}</code>;
    if (step.id === "train" && run)
      return (
        <Link to="/training/runs/$runId" params={{ runId: run.id }}>
          View run
        </Link>
      );
    if (step.id === "finish") return deployed ? "Live" : "Downloaded";

    return null;
  };

  const body = (step: QuickstartStep) => {
    if (step.id !== "finish")
      return step.id === "install" ? (
        /* Only installing differs by OS; every later command is the same. */
        <CodeWindow
          code={commandFor(step.command, platform)}
          onChange={setPlatform}
          tabs={PLATFORMS}
          value={platform}
        />
      ) : (
        <CodeWindow caption="Terminal" code={step.command} />
      );

    return (
      <>
        <CodeWindow
          code={
            finish === "deploy"
              ? `grad deploy ${QUICKSTART_MODEL_NAME}@latest`
              : QUICKSTART_DOWNLOAD_COMMAND
          }
          caption="Terminal"
        />
        <div className="qs-step-swap">
          {finish === "deploy" ? (
            <button
              className="stage-link"
              onClick={() => setFinish("download")}
              type="button"
            >
              Or download the weights instead
              <PixelArrow />
            </button>
          ) : (
            <span className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <Button
                variant="secondary"
                onClick={() => {
                  writeFlag("downloaded", workspaceId);
                  setDownloaded(true);
                }}
              >
                I&apos;ve downloaded it
              </Button>
              <button
                className="stage-link"
                onClick={() => setFinish("deploy")}
                type="button"
              >
                Deploy it instead
                <PixelArrow />
              </button>
            </span>
          )}
        </div>
      </>
    );
  };

  return (
    <Stage
      home={false}
      footer={false}
      overlay={
        handoff ? (
          <TerminalHandoff
            command={nextCommand}
            leaving={handoff === "leaving"}
            onBack={() => setHandoff("leaving")}
          />
        ) : null
      }
    >
      <Split
        scroll
        pose={justDone ? "done" : "guide"}
        title="Quickstart guide"
        back={{
          label: "Back to organization setup",
          onClick: () =>
            void navigate({
              to: "/onboarding",
              search: { step: "organization" },
            }),
        }}
        lede={
          <>
            <p>
              Welcome to your first model post-training session on Gradiated.
            </p>
            <p>
              Small models that do one thing really well make for better, more
              efficient work. We want to make building them easy.
            </p>
            <p>
              This needs your terminal. Copy each command, run it, and this page
              ticks it off.
            </p>
          </>
        }
        actions={
          <>
            <button
              className="stage-link"
              data-caps
              onClick={skip}
              type="button"
            >
              Do this later
              <PixelArrow />
            </button>
            <button
              className="stage-link"
              data-caps
              onClick={openTerminal}
              type="button"
            >
              Open terminal
              <PixelArrow />
            </button>
          </>
        }
      >
        <div className="qs">
          <h2 className="qs-title">
            This quickstart trains a small model with the{" "}
            <span
              aria-describedby="qs-grad-tip"
              className="qs-mark"
              tabIndex={0}
            >
              grad sdk
              <span className="qs-tip" id="qs-grad-tip" role="tooltip">
                grad is an open-source post-training stack for building
                task-specific models.
              </span>
            </span>
          </h2>

          <ol className="qs-steps">
            {QUICKSTART_STEPS.map((step) => (
              <StepCard
                detail={detail(step)}
                justDone={justDone === step.id}
                key={step.id}
                note={note(step)}
                state={states[step.id]}
                step={step}
                working={step.id === "train" && training === "running"}
              >
                {body(step)}
              </StepCard>
            ))}
          </ol>
        </div>
      </Split>
    </Stage>
  );
};

/* A step's copy: paragraphs, with `code` and [links](/path) inline. */
const StepText = ({ text }: { text: string }) =>
  !text ? null : (
    <div className="qs-step-desc">
      {text.split("\n\n").map((paragraph) => (
        <p key={paragraph}>
          {paragraph
            .split(/(`[^`]+`|\[[^\]]+\]\([^)]+\))/)
            .map((part, index) => {
              if (part.startsWith("`"))
                return <code key={index}>{part.slice(1, -1)}</code>;
              const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
              if (link)
                return (
                  <a
                    href={`${WEBSITE_URL}${link[2]!}`}
                    key={index}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {link[1]}
                  </a>
                );
              return part;
            })}
        </p>
      ))}
    </div>
  );

/* A card on the timeline: its node on the left, green once done, joined to
   the next by a line that turns green too. */
const StepCard = ({
  step,
  state,
  working,
  justDone,
  detail,
  note,
  children,
}: {
  step: QuickstartStep;
  state: StepState;
  working: boolean;
  justDone: boolean;
  detail: ReactNode;
  note: ReactNode;
  children: ReactNode;
}) => (
  <li
    aria-current={state === "current" ? "step" : undefined}
    className="qs-step"
    data-just-done={justDone || undefined}
    data-state={state}
    id={`step-${step.id}`}
  >
    <span aria-hidden className="qs-node">
      {state === "done" ? <PixelIcon name="check" /> : null}
    </span>
    <div className="qs-card">
      {state === "done" ? (
        <details>
          <summary>
            <h3 className="qs-step-title">{step.title}</h3>
            <span className="sr-only">(done)</span>
            {note ? <span className="qs-note">{note}</span> : null}
          </summary>
          <div>
            <StepText text={step.description} />
            {detail ? <p className="qs-step-detail">{detail}</p> : null}
            {children}
          </div>
        </details>
      ) : (
        <div className="qs-step-open">
          <div className="qs-step-head">
            <h3 className="qs-step-title">{step.title}</h3>
            {working ? (
              <span className="qs-status">Training…</span>
            ) : state === "current" ? (
              <span className="qs-status">
                Up next
                <PixelArrow />
              </span>
            ) : null}
          </div>
          <StepText text={step.description} />
          {detail ? <p className="qs-step-detail">{detail}</p> : null}
          {children}
        </div>
      )}
    </div>
  </li>
);

const TerminalHandoff = ({
  command,
  leaving,
  onBack,
}: {
  command: string;
  leaving: boolean;
  onBack: () => void;
}) => (
  <div className="handoff" data-leaving={leaving || undefined}>
    <div className="welcome" data-entered>
      <Mascot pose="terminal" />
      <h2 className="welcome-title">Over to your terminal</h2>
      <p className="welcome-lede">
        {DEMO
          ? "Terminal is open and the next command is copied. Paste it in, then come back here: each step ticks off as you go."
          : "The next command is copied. Paste it into your terminal, then come back here: each step ticks off as you go."}
      </p>
      <code className="handoff-command">{command.split("\n")[0]}</code>
      <div className="welcome-actions">
        <button className="stage-link" onClick={onBack} type="button">
          Back to the guide
          <PixelArrow />
        </button>
      </div>
    </div>
  </div>
);

const Finish = ({
  deployed,
  runId,
  onSkip,
}: {
  deployed: boolean;
  runId: string | undefined;
  onSkip: () => void;
}) => (
  <Stage home={false} footer={false}>
    <div className="welcome" data-entered>
      <Mascot pose="done" />
      <h1 className="welcome-title">
        {QUICKSTART_MODEL_NAME} is{" "}
        {deployed ? "ready to roll" : "trained and yours"}
      </h1>
      <p className="welcome-lede">
        {deployed
          ? "Congratulations on post-training your first model. Take it for a spin in the playground."
          : "Congratulations on post-training your first model. The weights are yours to serve with vLLM or SGLang."}
      </p>
      <div className="welcome-actions">
        <Button asChild>
          {deployed ? (
            <Link to="/playground" search={{ task: QUICKSTART_MODEL_NAME }}>
              Test in playground
              <PixelArrow />
            </Link>
          ) : runId ? (
            <Link to="/training/runs/$runId" params={{ runId }}>
              See your run
              <PixelArrow />
            </Link>
          ) : (
            <Link to="/training/runs">
              See your runs
              <PixelArrow />
            </Link>
          )}
        </Button>
        <button className="stage-link" onClick={onSkip} type="button">
          Skip for now
          <PixelArrow />
        </button>
      </div>
    </div>
  </Stage>
);
