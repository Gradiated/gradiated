import { useEffect, useRef } from "react";

import { InferenceError, systemOne } from "@/api/inference";
import { errorMessage } from "@/lib/errors";
import {
  decisionRequest,
  MAX_DECISION_RUNS,
  type DecisionDraft,
  type DecisionRun,
} from "@/lib/decision";
import { usePlaygroundStore } from "@/store/playground";

const NO_RUNS: DecisionRun[] = [];

export const useDecisionRuns = (workspaceId: string) => {
  const runs = usePlaygroundStore(
    ({ conversations }) => conversations[workspaceId]?.decisionRuns ?? NO_RUNS,
  );
  const update = usePlaygroundStore((state) => state.update);
  const controller = useRef<AbortController | undefined>(undefined);
  const running = runs.some(({ status }) => status === "running");

  useEffect(() => () => controller.current?.abort(), [workspaceId]);

  const setRuns = (change: (current: DecisionRun[]) => DecisionRun[]) =>
    update(workspaceId, (conversation) => ({
      ...conversation,
      decisionRuns: change(conversation.decisionRuns),
    }));

  const finish = (id: string, patch: Partial<DecisionRun>) =>
    setRuns((current) =>
      current.map((run) => (run.id === id ? { ...run, ...patch } : run)),
    );

  const run = async ({
    apiKey,
    model,
    draft,
  }: {
    apiKey: (renew: boolean) => Promise<string>;
    model: string;
    draft: DecisionDraft;
  }) => {
    const abort = new AbortController();
    const id = crypto.randomUUID();
    const started = performance.now();
    const request = decisionRequest(model, draft);

    controller.current = abort;
    setRuns((current) =>
      [
        {
          id,
          model,
          draft,
          status: "running" as const,
          startedAt: new Date().toISOString(),
        },
        ...current,
      ].slice(0, MAX_DECISION_RUNS),
    );

    const answer = async (renew: boolean) =>
      systemOne({ apiKey: await apiKey(renew), request, signal: abort.signal });

    try {
      // The hidden playground key can expire mid-session; renew it once.
      const response = await answer(false).catch((error: unknown) => {
        if (error instanceof InferenceError && error.status === 401)
          return answer(true);
        throw error;
      });

      finish(id, {
        status: "complete",
        answers: response.answers,
        usage: response.usage,
        totalMs: performance.now() - started,
      });
    } catch (error) {
      finish(id, {
        status: "failed",
        error: abort.signal.aborted
          ? "Stopped before an answer."
          : errorMessage(error, "The model did not answer."),
        totalMs: performance.now() - started,
      });
    } finally {
      if (controller.current === abort) controller.current = undefined;
    }
  };

  const stop = () => controller.current?.abort();

  const clear = (model: string) => {
    stop();
    setRuns((current) => current.filter((entry) => entry.model !== model));
  };

  return { runs, running, run, stop, clear };
};
