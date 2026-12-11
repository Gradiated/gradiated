import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import {
  LoaderCircle,
  MessagesSquare,
  RotateCcw,
} from "@/components/pixel-icons";
import { useEffect, useMemo, useRef } from "react";

import { getTask, listTaskVersions } from "@/api/tasks";
import { ModelIcon } from "@/components/model-label";
import { ChatComposer } from "@/components/playground/chat-composer";
import { ChatMessage } from "@/components/playground/chat-message";
import { CodeDialog } from "@/components/playground/code-dialog";
import { DecisionPlayground } from "@/components/playground/decision-playground";
import { McpPicker } from "@/components/playground/mcp-picker";
import {
  ModelPicker,
  PlaygroundSettingsPanel,
} from "@/components/playground/playground-settings";
import { Button } from "@/components/ui/button";
import { useDecisionRuns } from "@/hooks/use-decision-runs";
import { usePlaygroundChat } from "@/hooks/use-playground-chat";
import { usePlaygroundCredential } from "@/hooks/use-playground-credential";
import { usePlaygroundMcp } from "@/hooks/use-playground-mcp";
import { usePlaygroundModels } from "@/hooks/use-playground-models";
import { useProductContext } from "@/hooks/use-product-context";
import { useSwitchToResourceWorkspace } from "@/hooks/use-resource-workspace";
import { useRouterCandidates } from "@/hooks/use-router-candidates";
import { tasksKey, useTaskVersions } from "@/hooks/use-tasks";
import { privateModelName } from "@/lib/model-name";
import {
  decisionRequest,
  decisionSnippet,
  draftProblems,
  exampleDraft,
  hasProblems,
  routerDraft,
  type DecisionDraft,
} from "@/lib/decision";
import { functionTools } from "@/lib/mcp";
import {
  chatRequest,
  requestSnippet,
  DEFAULT_SETTINGS,
  supportsTools,
  NO_CAPABILITIES,
  type PlaygroundMessage,
  type PlaygroundModel,
  type PlaygroundSettings,
  type PlaygroundSettingsPatch,
} from "@/lib/playground";
import { PixelConfetti } from "@/components/pixel-confetti";
import { useFirstVisit } from "@/hooks/use-first-visit";
import { ConsolePage, LoadFailed } from "@/pages/console-page";
import { usePlaygroundStore } from "@/store/playground";

export const PlaygroundPage = () => {
  const search = useSearch({ from: "/playground" });
  const navigate = useNavigate({ from: "/playground" });
  const queryClient = useQueryClient();
  const apiKey = usePlaygroundCredential();
  const { models, hosted, tasks, settled } = usePlaygroundModels(
    search.model && search.task
      ? { name: search.model, task: search.task }
      : undefined,
  );
  const { workspaceId, user, selectedOrganization } = useProductContext();
  const organizationSlug = selectedOrganization?.slug ?? "";
  const requestedTask =
    search.task ??
    (search.model &&
    organizationSlug &&
    search.model.startsWith(`${organizationSlug}/`) &&
    !hosted.data?.data.some((entry) => entry.id === search.model)
      ? search.model.slice(organizationSlug.length + 1).split("/")[0] ||
        undefined
      : undefined);
  const versionPrefix =
    organizationSlug && requestedTask
      ? `${privateModelName(organizationSlug, requestedTask)}/`
      : "";
  const requestedVersionName =
    versionPrefix && search.model?.startsWith(versionPrefix)
      ? search.model.slice(versionPrefix.length) || undefined
      : undefined;
  const currentTask = requestedTask
    ? (tasks.data?.data ?? []).find((entry) => entry.name === requestedTask)
    : undefined;
  const currentVersions = useTaskVersions(
    requestedVersionName && currentTask ? currentTask.name : "",
  );
  const checkingRequestedVersion = Boolean(
    requestedVersionName && currentTask && currentVersions.isPending,
  );
  const hasRequestedModel = Boolean(
    requestedTask &&
    settled &&
    currentTask &&
    (requestedVersionName
      ? currentVersions.data?.some(
          (entry) =>
            entry.name === requestedVersionName && entry.status === "available",
        )
      : currentTask.production_version_id !== null),
  );
  const requestedModelMissing = Boolean(
    requestedTask &&
    settled &&
    (!currentTask ||
      (requestedVersionName
        ? currentVersions.isSuccess && !hasRequestedModel
        : currentTask.production_version_id === null)),
  );
  const { resolving } = useSwitchToResourceWorkspace({
    resourceKey: requestedTask
      ? `playground-model:${search.model ?? requestedTask}`
      : "",
    missing: requestedModelMissing,
    found: hasRequestedModel,
    probe: async (candidateId, signal) => {
      if (!requestedTask) return null;

      const candidateTask = await getTask(candidateId, requestedTask, signal);

      if (requestedVersionName) {
        const candidateVersions = (
          await listTaskVersions(candidateId, candidateTask.name, signal)
        ).data;

        return candidateVersions.some(
          (entry) =>
            entry.name === requestedVersionName && entry.status === "available",
        )
          ? { task: candidateTask, versions: candidateVersions }
          : null;
      }

      return candidateTask.production_version_id !== null
        ? { task: candidateTask, versions: null }
        : null;
    },
    onFound: (workspace, found) => {
      if (!requestedTask) return;

      queryClient.setQueryData(
        [...tasksKey(workspace.id), "task", requestedTask],
        found.task,
      );

      if (found.versions) {
        queryClient.setQueryData(
          [...tasksKey(workspace.id), "versions", found.task.name],
          found.versions,
        );
      }
    },
  });
  const holdingRequestedModel = Boolean(
    requestedTask &&
    (resolving ||
      hosted.isPending ||
      tasks.isPending ||
      checkingRequestedVersion),
  );
  const canRequestAccess = selectedOrganization?.status === "active";
  const celebrate = useFirstVisit("playground", user?.id);
  const stored = usePlaygroundStore(
    ({ conversations }) => conversations[workspaceId],
  );
  const update = usePlaygroundStore((state) => state.update);
  const options = { ...DEFAULT_SETTINGS, ...stored?.options };
  const chat = usePlaygroundChat(workspaceId);
  const mcp = usePlaygroundMcp(workspaceId, apiKey);
  const decisions = useDecisionRuns(workspaceId);

  // A model in the URL wins; otherwise reopen the last one used here.
  // Keep an approval-locked selection visible rather than silently switching models.
  const requestedModelId = search.model ?? stored?.model;
  const model =
    models.find(
      (entry) =>
        (entry.available || entry.requiresApproval) &&
        entry.id === requestedModelId,
    ) ?? models.find((entry) => entry.available);
  const modelId = model?.id;

  // Wait for tasks too, or a saved task would be replaced by a hosted fallback.
  useEffect(() => {
    if (
      settled &&
      !holdingRequestedModel &&
      model?.available &&
      modelId &&
      modelId !== stored?.model
    ) {
      update(workspaceId, (conversation) => ({
        ...conversation,
        model: modelId,
      }));
    }
  }, [
    settled,
    holdingRequestedModel,
    model?.available,
    modelId,
    stored?.model,
    update,
    workspaceId,
  ]);

  const settings: PlaygroundSettings = {
    ...options,
    model: model?.id ?? "",
    capabilities: model?.capabilities ?? NO_CAPABILITIES,
  };
  const toolsSupported = supportsTools(settings.capabilities);
  const decision = model !== undefined && model.kind !== "chat";
  const router = useRouterCandidates(model);
  const defaultDraft = useMemo(
    () =>
      model?.kind === "router"
        ? routerDraft(router.candidates ?? [])
        : exampleDraft(),
    [model?.id, model?.kind, router.candidates?.join("\n")],
  );
  const draft =
    (modelId ? stored?.decisions?.[modelId] : undefined) ?? defaultDraft;
  const modelRuns = decisions.runs.filter((run) => run.model === modelId);

  const changeDraft = (next: DecisionDraft) => {
    if (!modelId) return;

    update(workspaceId, (conversation) => ({
      ...conversation,
      decisions: { ...conversation.decisions, [modelId]: next },
    }));
  };

  const changeSettings = ({
    model: nextModel,
    ...patch
  }: PlaygroundSettingsPatch) => {
    if (nextModel !== undefined) {
      void navigate({
        search: (current) =>
          nextModel === current.model ? current : { model: nextModel },
        replace: true,
      });
    }

    update(workspaceId, (conversation) => ({
      ...conversation,
      options: { ...conversation.options, ...patch },
    }));
  };

  return (
    <ConsolePage
      page="playground"
      title="Playground"
      description="Try hosted and fine-tuned models in a chat before calling them from code."
      actions={
        decision ? (
          <>
            <CodeDialog
              subject="request"
              snippet={(language) =>
                decisionSnippet(language, decisionRequest(model.id, draft))
              }
              disabled={hasProblems(
                draftProblems(draft, { router: model.kind === "router" }),
              )}
            />
            <Button
              variant="outline"
              disabled={!modelRuns.length}
              onClick={() => decisions.clear(model.id)}
            >
              <RotateCcw />
              Clear
            </Button>
          </>
        ) : (
          <>
            <CodeDialog
              snippet={(language) =>
                requestSnippet(
                  language,
                  chatRequest(
                    settings,
                    chat.messages,
                    toolsSupported ? functionTools(mcp.tools) : [],
                  ),
                )
              }
              disabled={!model || !chat.messages.length}
            />
            <Button
              variant="outline"
              disabled={!chat.messages.length}
              onClick={chat.clear}
            >
              <RotateCcw />
              Clear
            </Button>
          </>
        )
      }
    >
      {celebrate.show ? (
        <PixelConfetti onStart={celebrate.seen} onDone={celebrate.done} />
      ) : null}
      {hosted.isError ? (
        <LoadFailed
          subject="models"
          retrying={hosted.isFetching}
          onRetry={() => void hosted.refetch()}
          className="min-h-64 rounded-xl border bg-card"
        />
      ) : holdingRequestedModel ? (
        <div
          role="status"
          aria-label="Loading model"
          className="grid min-h-[28rem] place-items-center rounded-xl border bg-card"
        >
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <section
            aria-label="Conversation"
            className="flex h-[calc(100svh-15rem)] min-h-[28rem] flex-col overflow-hidden rounded-xl border bg-card shadow-sm"
          >
            {decision ? (
              <DecisionPlayground
                model={model}
                draft={draft}
                candidates={router.candidates}
                runs={modelRuns}
                running={decisions.running}
                onChange={changeDraft}
                onStop={decisions.stop}
                onRun={() =>
                  void decisions.run({ apiKey, model: model.id, draft })
                }
              />
            ) : (
              <>
                <Conversation messages={chat.messages} model={model} />
                <div className="border-t p-3">
                  <ChatComposer
                    disabled={!model || !model.available}
                    streaming={chat.streaming}
                    placeholder={
                      model?.requiresApproval
                        ? "Approval required before messaging this model"
                        : `Message ${model?.label ?? "the model"}`
                    }
                    onStop={chat.stop}
                    tools={
                      <McpPicker mcp={mcp} toolsSupported={toolsSupported} />
                    }
                    onSend={(content) =>
                      void chat.send({
                        apiKey,
                        settings,
                        content,
                        tools: mcp.tools,
                        callTool: mcp.callTool,
                      })
                    }
                  />
                </div>
              </>
            )}
          </section>
          <aside
            aria-label="Settings"
            className="space-y-6 rounded-xl border bg-card p-5 shadow-sm lg:max-h-[max(calc(100svh-15rem),28rem)] lg:self-start lg:overflow-y-auto"
          >
            {decision ? (
              <div className="space-y-5">
                <ModelPicker
                  models={models}
                  loading={hosted.isLoading}
                  value={model.id}
                  onChange={(next) => changeSettings({ model: next })}
                  canRequestAccess={canRequestAccess}
                />
                <DecisionModelNotes
                  model={model}
                  failed={router.failed}
                  onReset={() => changeDraft(defaultDraft)}
                />
              </div>
            ) : (
              <PlaygroundSettingsPanel
                models={models}
                loading={hosted.isLoading}
                tiers={hosted.data?.service_tiers ?? []}
                canRequestAccess={canRequestAccess}
                settings={settings}
                onChange={changeSettings}
              />
            )}
          </aside>
        </div>
      )}
    </ConsolePage>
  );
};

const DecisionModelNotes = ({
  model,
  failed,
  onReset,
}: {
  model: PlaygroundModel;
  failed: boolean;
  onReset: () => void;
}) => (
  <div className="space-y-4 text-sm">
    <p className="text-muted-foreground">
      {model.kind === "router"
        ? "A router picks which of its candidate models to call for a conversation. It answers one choice question over the candidates with each one's chance of success."
        : (model.description ??
          "A decision model answers typed questions about a state with calibrated probabilities instead of generated text.")}
    </p>
    {failed ? (
      <p role="alert" className="text-destructive">
        The router&apos;s candidates could not be loaded.
      </p>
    ) : null}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" size="sm" onClick={onReset}>
        <RotateCcw />
        {model.kind === "router" ? "Reset request" : "Load example"}
      </Button>
      <Button variant="ghost" size="sm" asChild>
        <a
          href="https://gradiated.com/docs/systemone-sdk/"
          target="_blank"
          rel="noreferrer"
        >
          SystemOne docs
        </a>
      </Button>
    </div>
  </div>
);

const PINNED_THRESHOLD_PX = 32;

const Conversation = ({
  messages,
  model,
}: {
  messages: readonly PlaygroundMessage[];
  model: PlaygroundModel | undefined;
}) => {
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const element = scroller.current;
    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [messages]);

  return (
    <div
      ref={scroller}
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        pinned.current =
          scrollHeight - scrollTop - clientHeight < PINNED_THRESHOLD_PX;
      }}
    >
      {messages.length ? (
        <div className="mx-auto max-w-3xl space-y-6 p-5">
          {messages.map((message) => (
            <ChatMessage key={message.id} message={message} />
          ))}
        </div>
      ) : (
        <div className="grid h-full place-items-center p-6 text-center">
          <div className="max-w-sm">
            <span className="mx-auto grid size-11 place-items-center rounded-xl bg-muted">
              {model ? (
                <ModelIcon id={model.iconId} className="size-6" />
              ) : (
                <MessagesSquare className="size-5 text-muted-foreground" />
              )}
            </span>
            <p className="mt-4 font-medium">
              {model ? `Try ${model.label}` : "Choose a model"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Messages use the model and parameters in the settings panel.
              Change them at any point in the conversation.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
