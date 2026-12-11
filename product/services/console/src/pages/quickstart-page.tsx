import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { Check } from "@/components/pixel-icons";
import { gradKeys, useDatasets, useRuns } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { useSession } from "@/hooks/use-session";
import { tasksKey, useTasks } from "@/hooks/use-tasks";
import { organizationToRevisit } from "@/lib/onboarding";
import { queryKeys } from "@/lib/query-keys";
import {
  PLATFORMS,
  QUICKSTART_DOWNLOAD_COMMAND,
  QUICKSTART_MODEL_NAME,
  QUICKSTART_STEPS,
  commandFor,
  completedQuickstartSteps,
  detectPlatform,
  type Platform,
  type QuickstartStep,
} from "@/lib/quickstart";
import { CodeWindow } from "@/onboarding/code-window";
import { PixelArrow } from "@/onboarding/pixel-arrow";
import { Split } from "@/onboarding/split";
import { Stage, WEBSITE_URL } from "@/onboarding/stage";

const QUICKSTART_REFRESH_MS = 15_000;

export const QuickstartPage = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useSession();
  const { organizationId, workspaceId, selectedOrganization } =
    useProductContext();
  const datasets = useDatasets();
  const runs = useRuns();
  const tasks = useTasks();
  const [platform, setPlatform] = useState<Platform>(detectPlatform);
  const [finish, setFinish] = useState<"deploy" | "download">("deploy");

  const completed = completedQuickstartSteps({
    completedActions: selectedOrganization?.completed_actions,
    hasDatasets: datasets.data?.pages.some((page) => page.data.length > 0),
    hasRuns: runs.data?.pages.some((page) =>
      page.data.some((run) => run.status === "completed"),
    ),
    hasDeployedModels: tasks.data?.data.some(
      (task) => task.production_version_id !== null,
    ),
  });
  const finishCompleted = completed.has("finish");
  const nextStepId = QUICKSTART_STEPS.find(
    (step) => !completed.has(step.id),
  )?.id;

  useEffect(() => {
    if (finishCompleted) return;

    const refresh = () => {
      if (document.visibilityState !== "visible") return;

      void queryClient.invalidateQueries({ queryKey: queryKeys.me });

      if (workspaceId) {
        void queryClient.invalidateQueries({
          queryKey: gradKeys.datasets(workspaceId),
        });
        void queryClient.invalidateQueries({
          queryKey: gradKeys.runs(workspaceId),
        });
        void queryClient.invalidateQueries({ queryKey: tasksKey(workspaceId) });
      }
    };

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    const interval = window.setInterval(refresh, QUICKSTART_REFRESH_MS);

    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(interval);
    };
  }, [finishCompleted, queryClient, workspaceId]);

  const body = (step: QuickstartStep) => {
    if (step.id !== "finish")
      return step.id === "install" ? (
        /* Only installing differs by OS; every later command is the same. */
        <CodeWindow
          code={commandFor(step.command, platform)}
          onChange={(next) => setPlatform(next as Platform)}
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
            <button
              className="stage-link"
              onClick={() => setFinish("deploy")}
              type="button"
            >
              Deploy it instead
              <PixelArrow />
            </button>
          )}
        </div>
      </>
    );
  };

  return (
    <Stage home={false} footer={false}>
      <Split
        scroll
        pose="guide"
        title="Quickstart guide"
        /* Only for someone who can set the organization up: an admin of
           this workspace's organization. */
        {...(organizationToRevisit(user, organizationId)
          ? {
              back: {
                label: "Back to organization setup",
                onClick: () =>
                  void navigate({
                    to: "/onboarding",
                    // The organization this quickstart's workspace belongs to.
                    search: {
                      step: "organization",
                      organization: organizationId,
                    },
                  }),
              },
            }
          : {})}
        lede={
          <>
            <p>
              A small model trained on the right context outperforms Astra /
              Fable for a tiny fraction of the cost and latency, often being
              100&ndash;1000x cheaper.
            </p>
            <p>
              The Grad SDK helps you turn your production traces into these
              small and powerful models.
            </p>
          </>
        }
        actions={
          <button
            className="stage-link"
            data-caps
            onClick={() => void navigate({ to: "/tasks" })}
            type="button"
          >
            Go to console
            <PixelArrow />
          </button>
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
                current={step.id === nextStepId}
                done={completed.has(step.id)}
                key={step.id}
                step={step}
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

const StepCard = ({
  step,
  done,
  current,
  children,
}: {
  step: QuickstartStep;
  done: boolean;
  current: boolean;
  children: ReactNode;
}) => (
  <li
    className="qs-step"
    data-current={current ? "" : undefined}
    data-done={done ? "" : undefined}
    id={`step-${step.id}`}
  >
    <span aria-hidden className="qs-node">
      {done ? <Check className="size-3.5" strokeWidth={2.5} /> : null}
    </span>
    <div className="qs-card">
      <div className="qs-step-open">
        <div className="qs-step-head">
          <h3 className="qs-step-title">{step.title}</h3>
          {done ? <span className="qs-step-badge">Completed</span> : null}
        </div>
        <StepText text={step.description} />
        {children}
      </div>
    </div>
  </li>
);
