import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { BrandFrame, RailList, type RailItem } from "@/components/brand-frame";
import { CodeSnippet } from "@/components/code-snippet";
import { PixelArrow } from "@/components/pixel-arrow";
import { Button } from "@/components/ui/button";
import { useDatasets, useRuns } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { useTasks } from "@/hooks/use-tasks";
import {
  CLI_SIGNED_IN_KEY,
  QUICKSTART_DATASET,
  QUICKSTART_DOWNLOAD_COMMAND,
  QUICKSTART_MODEL_NAME,
  QUICKSTART_STEPS,
  quickstartProgress,
  readCliSignedIn,
  readFlag,
  writeFlag,
  type QuickstartStep,
  type StepState,
  type TrainingState,
} from "@/lib/quickstart";

const POLL_MS = 4_000;
const OPEN_MODEL_DELAY_MS = 2_500;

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

const QuickstartBody = ({ workspaceId }: { workspaceId: string }) => {
  const navigate = useNavigate();
  const datasets = useDatasets();
  const runs = useRuns();
  const tasks = useTasks();
  const cliSignedIn = useCliSignedIn();
  const [downloaded, setDownloaded] = useState(() =>
    readFlag("downloaded", workspaceId),
  );
  const [finish, setFinish] = useState<"deploy" | "download">("deploy");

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
    cliSignedIn,
    datasetImported: Boolean(dataset),
    training,
    deployed,
    downloaded,
  });

  const deployedAtLoad = useRef<boolean | null>(null);
  if (tasks.data && deployedAtLoad.current === null)
    deployedAtLoad.current = deployed;
  const justDeployed = deployed && deployedAtLoad.current === false;

  useEffect(() => {
    if (!justDeployed) return;

    const timer = setTimeout(
      () =>
        void navigate({
          to: "/tasks/$taskId",
          params: { taskId: QUICKSTART_MODEL_NAME },
        }),
      OPEN_MODEL_DELAY_MS,
    );

    return () => clearTimeout(timer);
  }, [justDeployed, navigate]);

  const skip = () => {
    writeFlag("skipped", workspaceId);
    void navigate({ to: "/training/runs" });
  };

  const detail = (step: QuickstartStep): ReactNode => {
    if (step.id === "login" && cliSignedIn) return "The CLI is connected.";

    if (step.id === "import" && dataset)
      return (
        <Link
          to="/training/datasets/$datasetName"
          params={{ datasetName: dataset.name }}
          className="underline underline-offset-4"
        >
          {dataset.name} imported
        </Link>
      );

    if (step.id === "train" && run)
      return (
        <Link
          to="/training/runs/$runId"
          params={{ runId: run.id }}
          className="underline underline-offset-4"
        >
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

  const railItems: RailItem[] = QUICKSTART_STEPS.map((step) => {
    const state = progress.state(step.id);

    return {
      label: step.title,
      href: `#step-${step.id}`,
      state:
        state === "done"
          ? "done"
          : step.id === "train" && training === "running"
            ? "working"
            : state === "current"
              ? "current"
              : "todo",
    };
  });
  const doneCount = QUICKSTART_STEPS.filter(
    (step) => progress.state(step.id) === "done",
  ).length;
  const skipButton = progress.complete ? null : (
    <Button variant="outline" className="w-fit" onClick={skip}>
      Skip for now
    </Button>
  );

  const completeActions = (
    <div className="mt-8 flex flex-wrap gap-3">
      {deployed ? (
        <>
          <Button asChild>
            <Link to="/playground" search={{ task: QUICKSTART_MODEL_NAME }}>
              Try it in the Playground
              <PixelArrow />
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link
              to="/tasks/$taskId"
              params={{ taskId: QUICKSTART_MODEL_NAME }}
            >
              Open your model
              <PixelArrow />
            </Link>
          </Button>
        </>
      ) : (
        <Button asChild>
          <Link to="/training/runs">
            Go to your runs
            <PixelArrow />
          </Link>
        </Button>
      )}
    </div>
  );

  return (
    <BrandFrame
      rail={<RailList title="Train your first model" items={railItems} />}
      footer={skipButton}
    >
      <div className="mx-auto w-full max-w-3xl px-6 py-12 md:px-12 md:py-16">
        <p className="brand-caps text-muted-foreground">
          Quickstart ·{" "}
          {progress.complete
            ? "Complete"
            : `${doneCount} of ${QUICKSTART_STEPS.length} done`}
        </p>
        <h1 className="brand-heading mt-5">
          {progress.complete
            ? deployed
              ? "Your model is live."
              : "Your model is trained."
            : "Train your first model."}
        </h1>
        <p className="brand-lede mt-4 max-w-[46ch]">
          {progress.complete
            ? deployed
              ? `${QUICKSTART_MODEL_NAME} is deployed and answering requests. Say something to it.`
              : "The weights are yours. Your runs keep the loss curves and checkpoints."
            : "Six commands in your terminal take a small model from a dataset to an API you can call. This page follows along."}
        </p>
        <div className="mt-6 md:hidden">{skipButton}</div>
        {progress.complete ? completeActions : null}

        {justDeployed ? (
          <p
            role="status"
            className="brand-module mt-8 flex items-center gap-3 p-4 font-medium text-white"
            style={{
              background: "var(--brand-rail)",
              borderColor: "var(--brand-rail)",
            }}
          >
            <span aria-hidden className="brand-led" />
            {QUICKSTART_MODEL_NAME} is deployed. Opening your model…
          </p>
        ) : null}

        <ol className="mt-10 flex flex-col gap-4">
          {QUICKSTART_STEPS.map((step, index) => (
            <li key={step.id}>
              <StepCard
                number={index + 1}
                step={step}
                state={progress.state(step.id)}
                working={step.id === "train" && training === "running"}
                detail={detail(step)}
              >
                {step.id === "finish" ? (
                  <FinishStep
                    choice={finish}
                    onChoose={setFinish}
                    onDownloaded={() => {
                      writeFlag("downloaded", workspaceId);
                      setDownloaded(true);
                    }}
                  />
                ) : (
                  <CodeSnippet
                    value="cli"
                    onValueChange={() => {}}
                    options={[{ value: "cli", label: "Terminal" }]}
                    code={step.command}
                    language="bash"
                    copyText="Copy command"
                  />
                )}
              </StepCard>
            </li>
          ))}
        </ol>
      </div>
    </BrandFrame>
  );
};

const StepStatus = ({
  state,
  working,
}: {
  state: StepState;
  working: boolean;
}) => {
  if (working)
    return (
      <span className="brand-caps flex items-center gap-2">
        <span aria-hidden className="brand-led" />
        Training
      </span>
    );

  if (state === "done")
    return (
      <span className="brand-caps flex items-center gap-2">
        <span aria-hidden className="size-[7px] bg-foreground" />
        Done
      </span>
    );

  if (state === "current")
    return (
      <span className="brand-caps flex items-center gap-2">
        Up next
        <PixelArrow />
      </span>
    );

  return null;
};

const StepCard = ({
  number,
  step,
  state,
  working,
  detail,
  children,
}: {
  number: number;
  step: QuickstartStep;
  state: StepState;
  working: boolean;
  detail: ReactNode;
  children: ReactNode;
}) =>
  state === "done" ? (
    <details id={`step-${step.id}`} className="brand-module group scroll-mt-8">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-6 py-4 [&::-webkit-details-marker]:hidden">
        <span className="brand-caps w-14 text-muted-foreground">
          Step {String(number).padStart(2, "0")}
        </span>
        <span className="flex-1 font-semibold">{step.title}</span>
        {detail ? (
          <span className="text-sm text-muted-foreground max-sm:hidden">
            {detail}
          </span>
        ) : null}
        <StepStatus state={state} working={working} />
      </summary>
      <div className="px-6 pb-6">
        <p className="leading-relaxed text-muted-foreground">
          {step.description}
        </p>
        {children ? <div className="mt-4">{children}</div> : null}
      </div>
    </details>
  ) : (
    <section
      id={`step-${step.id}`}
      aria-current={state === "current" ? "step" : undefined}
      data-state={state}
      className="brand-module scroll-mt-8 p-6"
    >
      <div className="flex items-center justify-between gap-4">
        <span className="brand-caps text-muted-foreground">
          Step {String(number).padStart(2, "0")}
        </span>
        <StepStatus state={state} working={working} />
      </div>
      <h2 className="brand-subheading mt-4">{step.title}</h2>
      <p className="mt-1.5 leading-relaxed text-muted-foreground">
        {step.description}
      </p>
      {detail ? <p className="mt-2 font-medium">{detail}</p> : null}
      {children ? <div className="mt-5">{children}</div> : null}
    </section>
  );

const FinishStep = ({
  choice,
  onChoose,
  onDownloaded,
}: {
  choice: "deploy" | "download";
  onChoose: (choice: "deploy" | "download") => void;
  onDownloaded: () => void;
}) => (
  <div className="flex flex-col gap-3">
    <CodeSnippet
      value={choice}
      onValueChange={onChoose}
      options={[
        { value: "deploy", label: "Deploy" },
        { value: "download", label: "Download weights" },
      ]}
      code={
        choice === "deploy"
          ? `grad deploy ${QUICKSTART_MODEL_NAME}@latest`
          : QUICKSTART_DOWNLOAD_COMMAND
      }
      language="bash"
      copyText="Copy command"
    />
    <p className="text-muted-foreground">
      {choice === "deploy"
        ? "Once it's deployed, this page opens your model so you can try it."
        : "Serve the adapter on your own GPUs with vLLM or SGLang."}
    </p>
    {choice === "download" ? (
      <div>
        <Button variant="outline" size="sm" onClick={onDownloaded}>
          I've downloaded it
        </Button>
      </div>
    ) : null}
  </div>
);
