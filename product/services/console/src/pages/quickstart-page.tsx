import { Link, useNavigate } from "@tanstack/react-router";
import { Check, Circle, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { CodeSnippet } from "@/components/code-snippet";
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
import { cn } from "@/lib/utils";
import { ConsolePage } from "@/pages/console-page";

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

  return (
    <ConsolePage
      page="training"
      title="Train your first model"
      description="Six steps in your terminal take you from a dataset to a model you can talk to. This page follows along."
      actions={
        progress.complete ? null : (
          <Button variant="outline" onClick={skip}>
            Skip for now
          </Button>
        )
      }
    >
      {justDeployed ? (
        <p
          role="status"
          className="mb-5 rounded-lg border bg-card p-4 text-sm font-medium"
        >
          {QUICKSTART_MODEL_NAME} is deployed. Opening your model…
        </p>
      ) : null}

      <ol className="flex flex-col gap-3">
        {QUICKSTART_STEPS.map((step, index) => {
          const state = progress.state(step.id);

          return (
            <li key={step.id}>
              <StepCard
                number={index + 1}
                step={step}
                state={state}
                working={step.id === "train" && training === "running"}
                detail={detail(step)}
              >
                {state === "current" && step.id === "finish" ? (
                  <FinishStep
                    choice={finish}
                    onChoose={setFinish}
                    onDownloaded={() => {
                      writeFlag("downloaded", workspaceId);
                      setDownloaded(true);
                    }}
                  />
                ) : state === "current" &&
                  !(step.id === "train" && training === "running") ? (
                  <CodeSnippet
                    value="cli"
                    onValueChange={() => {}}
                    options={[{ value: "cli", label: "Terminal" }]}
                    code={step.command}
                    language="bash"
                    copyText="Copy command"
                  />
                ) : null}
              </StepCard>
            </li>
          );
        })}
      </ol>

      {progress.complete ? (
        <div className="mt-6 flex flex-wrap gap-2">
          {deployed ? (
            <>
              <Button asChild>
                <Link to="/playground" search={{ task: QUICKSTART_MODEL_NAME }}>
                  Try it in the Playground
                </Link>
              </Button>
              <Button asChild variant="outline">
                <Link
                  to="/tasks/$taskId"
                  params={{ taskId: QUICKSTART_MODEL_NAME }}
                >
                  Open your model
                </Link>
              </Button>
            </>
          ) : (
            <Button asChild>
              <Link to="/training/runs">Go to your runs</Link>
            </Button>
          )}
        </div>
      ) : null}
    </ConsolePage>
  );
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
}) => (
  <section
    aria-current={state === "current" ? "step" : undefined}
    className={cn(
      "rounded-xl border bg-card p-4",
      state === "upcoming" && "opacity-60",
    )}
  >
    <div className="flex items-start gap-3">
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center">
        {state === "done" ? (
          <Check aria-label="Done" className="size-5" />
        ) : working ? (
          <LoaderCircle
            aria-label="In progress"
            className="size-5 animate-spin"
          />
        ) : (
          <Circle aria-hidden className="size-5 text-muted-foreground" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">
          {number}. {step.title}
        </h2>
        {state === "current" ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {step.description}
          </p>
        ) : null}
        {detail ? <p className="mt-1 text-sm">{detail}</p> : null}
        {children ? <div className="mt-3">{children}</div> : null}
      </div>
    </div>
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
    <p className="text-sm text-muted-foreground">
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
