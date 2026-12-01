import { Link, useSearch } from "@tanstack/react-router";
import {
  AlertCircle,
  Check,
  Columns2,
  Copy,
  FileAudio,
  LoaderCircle,
  MessagesSquare,
  Paperclip,
  RotateCcw,
  Send,
  Square,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { toast } from "sonner";

import {
  emptyPlaygroundSlot,
  ReplyCard,
  TargetSlotCard,
  type PlaygroundSlotState,
} from "@/components/training/playground-views";
import { SectionCard } from "@/components/training/training-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useGrad } from "@/hooks/use-grad";
import { useProductContext } from "@/hooks/use-product-context";
import { gradErrorMessage } from "@/lib/grad/errors";
import { formatCount } from "@/lib/grad/format";
import {
  buildMessages,
  buildPythonSnippet,
  canShareWarmSession,
  clampPlaygroundMaxTokens,
  formatPlaygroundTargetLabel,
  isHotSwappedTarget,
  isSessionActive,
  isTrainerPending,
  isTrainerReadyForSample,
  PLAYGROUND_EXAMPLES,
  resolveSampleOp,
  resolveTargetBaseModel,
  resolveTurnTargetLabel,
  runSharedCompareTurn,
  submitSampleWithResync,
  targetWeights,
  uploadAttachment,
  waitForTrainerReady,
  type ChatTurn,
  type CheckpointOption,
  type PlaygroundAttachment,
  type PlaygroundExample,
  type PlaygroundSession,
  type PlaygroundTarget,
  type SlotReply,
} from "@/lib/grad/playground";
import type {
  Artifact,
  Checkpoint,
  TrainableModel,
  Trainer,
  TrainerOp,
} from "@/lib/grad/types";
import { ConsolePage } from "@/pages/console-page";

const createLinkedAbort = (
  signals: Array<AbortSignal | undefined>,
): { signal: AbortSignal | undefined; cleanup: () => void } => {
  const active = signals.filter((s): s is AbortSignal => Boolean(s));
  if (active.length === 0) return { signal: undefined, cleanup: () => {} };
  if (active.length === 1) return { signal: active[0], cleanup: () => {} };
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  for (const s of active) {
    if (s.aborted) {
      ctrl.abort();
      return { signal: ctrl.signal, cleanup: () => {} };
    }
    s.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      for (const s of active) {
        s.removeEventListener("abort", onAbort);
      }
    },
  };
};

const raceWithAbort = <T,>(
  promise: Promise<T>,
  signal?: AbortSignal,
): Promise<T | null> => {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
};

const targetLabel = formatPlaygroundTargetLabel;

export const TrainingPlaygroundPage = () => {
  const { workspaceId } = useProductContext();

  return <TrainingPlaygroundBody key={workspaceId} />;
};

const TrainingPlaygroundBody = ({ pollMs = 400 }: { pollMs?: number }) => {
  const { session } = useGrad();
  const playgroundSession = useMemo<PlaygroundSession | undefined>(
    () =>
      session
        ? {
            baseURL: session.baseURL,
            fetch: session.fetch,
            api: session.grad.api,
          }
        : undefined,
    [session],
  );
  const search = useSearch({ from: "/_training/training/playground" });

  const initialTargetA = useMemo<PlaygroundTarget>(() => {
    if (search.checkpoint) return { kind: "checkpoint", id: search.checkpoint };
    if (search.artifact) return { kind: "artifact", id: search.artifact };
    if (search.model) return { kind: "model", id: search.model };
    return { kind: "model", id: "" };
  }, [search.artifact, search.checkpoint, search.model]);

  const [compare, setCompare] = useState(() => Boolean(search.compare));
  const [models, setModels] = useState<TrainableModel[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [checkpoints, setCheckpoints] = useState<CheckpointOption[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(true);

  const [slotA, setSlotA] = useState<PlaygroundSlotState>(() =>
    emptyPlaygroundSlot(initialTargetA),
  );
  const [slotB, setSlotB] = useState<PlaygroundSlotState>(() =>
    emptyPlaygroundSlot({ kind: "model", id: "" }),
  );

  const [systemPrompt, setSystemPrompt] = useState("");
  const [temperature, setTemperature] = useState(0.7);
  const [topP, setTopP] = useState(0.95);
  const [topK, setTopK] = useState("");
  const [maxTokens, setMaxTokens] = useState(512);
  const [topLogprobs, setTopLogprobs] = useState<0 | 5>(5);
  const [maxCostUsd, setMaxCostUsd] = useState(1.0);
  const [idleTimeoutS, setIdleTimeoutS] = useState(300);

  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<PlaygroundAttachment[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const abortRef = useRef<AbortController | null>(null);
  const turnAbortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<{ A: number; B: number }>({ A: 1, B: 1 });
  const genRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const sendingRef = useRef(false);
  const startingRef = useRef<{
    A: Promise<Trainer | null> | null;
    B: Promise<Trainer | null> | null;
  }>({ A: null, B: null });
  const slotErrorRef = useRef<{ A: unknown; B: unknown }>({ A: null, B: null });
  const slotRef = useRef<{ A: PlaygroundSlotState; B: PlaygroundSlotState }>({
    A: slotA,
    B: slotB,
  });
  slotRef.current = { A: slotA, B: slotB };
  const artifactsRef = useRef<Artifact[]>(artifacts);
  artifactsRef.current = artifacts;
  const checkpointsRef = useRef<CheckpointOption[]>(checkpoints);
  checkpointsRef.current = checkpoints;

  useEffect(() => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    return () => {
      clearTimeout(copyTimerRef.current);
      turnAbortRef.current?.abort();
      ctrl.abort();
      genRef.current.A += 1;
      genRef.current.B += 1;
      if (!session) return;
      const toClose = new Set<string>();
      for (const key of ["A", "B"] as const) {
        const active = slotRef.current[key].trainer;
        if (isSessionActive(active) && active) {
          toClose.add(active.id);
        }
      }
      for (const id of toClose) {
        void session.grad.api.closeTrainer(id, { abort: true }).catch(() => {});
      }
    };
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const ctrl = new AbortController();
    const nowMs = Date.now();

    const load = async () => {
      setLoadingTargets(true);
      const [modelsRes, artifactsRes, trainersRes, runsRes] = await Promise.all(
        [
          session.grad.api
            .listBaseModels({ signal: ctrl.signal })
            .catch(() => ({ data: [] as TrainableModel[] })),
          session.grad.api
            .listArtifacts({ limit: 100 }, { signal: ctrl.signal })
            .catch(() => ({ data: [] as Artifact[], nextCursor: null })),
          session.grad.api
            .listTrainers({ limit: 50 }, { signal: ctrl.signal })
            .catch(() => ({ data: [] as Trainer[], nextCursor: null })),
          session.grad.api
            .listRuns({ limit: 5 }, { signal: ctrl.signal })
            .catch(() => ({ data: [], nextCursor: null })),
        ],
      );
      if (ctrl.signal.aborted) return;

      const llms = modelsRes.data.filter((m) => m.family === "llm");
      const loraArts = artifactsRes.data.filter(
        (a) => a.format === "peft_lora",
      );

      const ckptMap = new Map<string, CheckpointOption>();
      for (const t of trainersRes.data) {
        if (t.lastCheckpoint && !ckptMap.has(t.lastCheckpoint)) {
          ckptMap.set(t.lastCheckpoint, {
            id: t.lastCheckpoint,
            label: `${t.name} · step ${formatCount(t.step)} (${t.model})`,
            source: "trainer",
            model: t.model,
          });
        }
      }

      const candidateRuns = runsRes.data
        .filter((r) => r.currentStep > 0)
        .slice(0, 3);
      const runCkpts = await Promise.all(
        candidateRuns.map((r) =>
          session.grad.api
            .listRunCheckpoints(r.id, { limit: 10 }, { signal: ctrl.signal })
            .then((page) => ({ run: r, data: page.data }))
            .catch(() => ({ run: r, data: [] as Checkpoint[] })),
        ),
      );
      if (ctrl.signal.aborted) return;

      for (const { run, data } of runCkpts) {
        for (const c of data) {
          if (c.expiresAt && Date.parse(c.expiresAt) <= nowMs) continue;
          if (!ckptMap.has(c.id)) {
            ckptMap.set(c.id, {
              id: c.id,
              label: `${run.name} · step ${formatCount(c.step)}${c.best ? " (best)" : c.final ? " (final)" : ""}`,
              source: "run",
              model: run.resolvedConfig.model,
            });
          }
        }
      }

      const ckptList = [...ckptMap.values()];
      setModels(llms);
      setArtifacts(loraArts);
      setCheckpoints(ckptList);
      setLoadingTargets(false);

      const defaultA: PlaygroundTarget | null = llms[0]
        ? { kind: "model", id: llms[0].id }
        : loraArts[0]
          ? { kind: "artifact", id: loraArts[0].id }
          : ckptList[0]
            ? { kind: "checkpoint", id: ckptList[0].id }
            : null;
      const defaultB: PlaygroundTarget | null = loraArts[0]
        ? { kind: "artifact", id: loraArts[0].id }
        : llms[1]
          ? { kind: "model", id: llms[1].id }
          : defaultA;

      if (defaultA) {
        setSlotA((s) => (s.target.id ? s : { ...s, target: defaultA }));
      }
      if (defaultB) {
        setSlotB((s) => (s.target.id ? s : { ...s, target: defaultB }));
      }
    };

    void load();
    return () => ctrl.abort();
  }, [session]);

  const setSlot = useCallback(
    (
      key: "A" | "B",
      updater: (prev: PlaygroundSlotState) => PlaygroundSlotState,
    ) => {
      if (key === "A") setSlotA(updater);
      else setSlotB(updater);
    },
    [],
  );

  const pollUntilReady = useCallback(
    async (
      key: "A" | "B",
      initial: Trainer,
      gen: number,
      turnSignal?: AbortSignal,
    ): Promise<Trainer | null> => {
      if (!session) return null;
      const { signal, cleanup } = createLinkedAbort([
        abortRef.current?.signal,
        turnSignal,
      ]);
      try {
        return await waitForTrainerReady({
          initial,
          getTrainer: (id, opts) => session.grad.api.getTrainer(id, opts),
          pollMs,
          signal,
          isStale: () =>
            Boolean(
              abortRef.current?.signal.aborted || genRef.current[key] !== gen,
            ),
          onUpdate: (current) => {
            seqRef.current[key] = current.nextSeq;
            setSlot(key, (s) =>
              s.trainer?.id === current.id ? { ...s, trainer: current } : s,
            );
          },
        });
      } finally {
        cleanup();
      }
    },
    [pollMs, session, setSlot],
  );

  const startSession = useCallback(
    async (key: "A" | "B"): Promise<Trainer | null> => {
      if (!session) return null;
      const inflight = startingRef.current[key];
      if (inflight) return inflight;

      const state = slotRef.current[key];
      const target = state.target;
      if (!target.id.trim()) {
        const err = new Error("Select a checkpoint, artifact, or model first.");
        slotErrorRef.current[key] = err;
        setSlot(key, (s) => ({
          ...s,
          error: err,
        }));
        return null;
      }

      const gen = genRef.current[key];
      slotErrorRef.current[key] = null;
      const run = (async (): Promise<Trainer | null> => {
        setSlot(key, (s) => ({
          ...s,
          starting: true,
          hotSwapped: false,
          error: null,
          pendingSwitch: null,
        }));
        try {
          const created = await session.grad.api.createTrainer(
            {
              mode: "sample",
              ...(target.kind === "checkpoint"
                ? { fromCheckpoint: target.id.trim() }
                : target.kind === "artifact"
                  ? { fromArtifact: target.id.trim() }
                  : { model: target.id.trim() }),
              maxCostUsd: Math.max(0.01, maxCostUsd),
              idleTimeoutS: Math.min(
                900,
                Math.max(30, Math.round(idleTimeoutS)),
              ),
              name: `playground-${key.toLowerCase()}`,
            },
            { signal: abortRef.current?.signal },
          );
          if (abortRef.current?.signal.aborted || genRef.current[key] !== gen) {
            void session.grad.api
              .closeTrainer(created.id, { abort: true })
              .catch(() => {});
            return null;
          }
          seqRef.current[key] = created.nextSeq;
          setSlot(key, (s) => ({ ...s, trainer: created }));

          const ready = await pollUntilReady(key, created, gen);
          if (
            !ready ||
            abortRef.current?.signal.aborted ||
            genRef.current[key] !== gen
          ) {
            if (
              !abortRef.current?.signal.aborted &&
              genRef.current[key] === gen
            ) {
              setSlot(key, (s) => ({ ...s, starting: false }));
            }
            return null;
          }
          setSlot(key, (s) =>
            s.trainer?.id === ready.id
              ? { ...s, trainer: ready, starting: false }
              : { ...s, starting: false },
          );
          if (!isTrainerReadyForSample(ready)) {
            const err = new Error(
              ready.status === "failed"
                ? (ready.error ?? "Session failed while loading.")
                : ready.status === "closed"
                  ? "Session closed before becoming ready."
                  : `Session is not ready yet (status: ${ready.status}).`,
            );
            slotErrorRef.current[key] = err;
            setSlot(key, (s) => ({
              ...s,
              error: err,
            }));
            return null;
          }
          return ready;
        } catch (error) {
          if (
            !abortRef.current?.signal.aborted &&
            genRef.current[key] === gen
          ) {
            slotErrorRef.current[key] = error;
            setSlot(key, (s) => ({ ...s, starting: false, error }));
          }
          return null;
        }
      })();
      startingRef.current[key] = run;
      void run.finally(() => {
        if (startingRef.current[key] === run) startingRef.current[key] = null;
      });
      return run;
    },
    [idleTimeoutS, maxCostUsd, pollUntilReady, session, setSlot],
  );

  const stopStreaming = useCallback(() => {
    turnAbortRef.current?.abort();
    turnAbortRef.current = null;
    sendingRef.current = false;
    setSlotA((s) => ({ ...s, sending: false }));
    setSlotB((s) => ({ ...s, sending: false }));
    setTurns((prev) =>
      prev.map((t) => {
        const nextReplies = { ...t.replies };
        let changed = false;
        for (const key of ["A", "B"] as const) {
          const r = nextReplies[key];
          if (r && (r.loading || r.streaming)) {
            nextReplies[key] = {
              ...r,
              loading: false,
              streaming: false,
              stopped: true,
            };
            changed = true;
          }
        }
        return changed ? { ...t, replies: nextReplies } : t;
      }),
    );
  }, []);

  const closeSession = useCallback(
    async (key: "A" | "B", nextTarget?: PlaygroundTarget) => {
      if (sendingRef.current) stopStreaming();
      genRef.current[key] += 1;
      startingRef.current[key] = null;
      const current = slotRef.current[key].trainer;
      if (!current || !session) {
        if (nextTarget) {
          setSlot(key, (s) => ({
            ...s,
            target: nextTarget,
            hotSwapped: false,
            pendingSwitch: null,
          }));
        }
        return;
      }
      setSlot(key, (s) => ({
        ...s,
        closing: true,
        sending: false,
        starting: false,
        error: null,
      }));
      try {
        const closed = await session.grad.api.closeTrainer(current.id, {
          abort: true,
        });
        setSlot(key, (s) => ({
          ...s,
          trainer: nextTarget ? null : closed,
          target: nextTarget ?? s.target,
          hotSwapped: false,
          closing: false,
          pendingSwitch: null,
        }));
        toast.success(`Closed session ${current.id}`);
      } catch (error) {
        setSlot(key, (s) => ({ ...s, closing: false, error }));
      }
    },
    [session, setSlot, stopStreaming],
  );

  const requestTargetChange = useCallback(
    (key: "A" | "B", next: PlaygroundTarget) => {
      const cur = slotRef.current[key];
      if (isSessionActive(cur.trainer) && cur.trainer) {
        const nextBase = resolveTargetBaseModel(
          next,
          artifactsRef.current,
          checkpointsRef.current,
          cur.trainer,
        );
        if (nextBase && nextBase === cur.trainer.model) {
          const changed =
            next.kind !== cur.target.kind ||
            next.id.trim() !== cur.target.id.trim();
          setSlot(key, (s) => ({
            ...s,
            target: next,
            hotSwapped:
              s.hotSwapped || changed || isHotSwappedTarget(next, cur.trainer),
            error: null,
            pendingSwitch: null,
          }));
          return;
        }
        setSlot(key, (s) => ({ ...s, pendingSwitch: next }));
      } else {
        genRef.current[key] += 1;
        startingRef.current[key] = null;
        setSlot(key, (s) => ({
          ...s,
          target: next,
          trainer: null,
          hotSwapped: false,
          error: null,
          pendingSwitch: null,
        }));
      }
    },
    [setSlot],
  );

  const prevQueryTargetRef = useRef<string>(
    `${initialTargetA.kind}:${initialTargetA.id}`,
  );
  useEffect(() => {
    const key = `${initialTargetA.kind}:${initialTargetA.id}`;
    if (key === prevQueryTargetRef.current) return;
    prevQueryTargetRef.current = key;
    if (initialTargetA.id) {
      requestTargetChange("A", initialTargetA);
    }
  }, [initialTargetA, requestTargetChange]);

  const onAttachFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    if (!playgroundSession) return;
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    if (files.length === 0) return;

    setAttachError(null);
    setUploadingAttachments(true);
    try {
      for (const file of files) {
        try {
          const att = await uploadAttachment(
            playgroundSession,
            file,
            abortRef.current?.signal,
          );
          if (abortRef.current?.signal.aborted) return;
          setAttachments((prev) => [...prev, att]);
        } catch (error) {
          if (abortRef.current?.signal.aborted) return;
          setAttachError(
            gradErrorMessage(error, `Could not attach ${file.name}.`),
          );
        }
      }
    } finally {
      if (!abortRef.current?.signal.aborted) setUploadingAttachments(false);
    }
  };

  const baseA = useMemo(
    () =>
      resolveTargetBaseModel(
        slotA.target,
        artifacts,
        checkpoints,
        slotA.trainer,
      ),
    [artifacts, checkpoints, slotA.target, slotA.trainer],
  );
  const sharedSession = useMemo(
    () =>
      canShareWarmSession(
        compare,
        slotA.target,
        slotB.target,
        artifacts,
        checkpoints,
        slotA.trainer,
      ) && !isSessionActive(slotB.trainer),
    [
      artifacts,
      checkpoints,
      compare,
      slotA.target,
      slotA.trainer,
      slotB.target,
      slotB.trainer,
    ],
  );
  const activeMaxSeqLen = useMemo(() => {
    const lens: number[] = [];
    if (
      isSessionActive(slotA.trainer) &&
      slotA.trainer &&
      slotA.trainer.maxSeqLen > 0
    ) {
      lens.push(slotA.trainer.maxSeqLen);
    }
    if (
      compare &&
      !sharedSession &&
      isSessionActive(slotB.trainer) &&
      slotB.trainer &&
      slotB.trainer.maxSeqLen > 0
    ) {
      lens.push(slotB.trainer.maxSeqLen);
    }
    return lens.length > 0 ? Math.min(...lens) : null;
  }, [compare, sharedSession, slotA.trainer, slotB.trainer]);

  const maxTokensCap =
    activeMaxSeqLen && activeMaxSeqLen > 1
      ? Math.min(8192, activeMaxSeqLen - 1)
      : 8192;

  useEffect(() => {
    if (!activeMaxSeqLen || activeMaxSeqLen <= 1) return;
    setMaxTokens((cur) => clampPlaygroundMaxTokens(cur, activeMaxSeqLen));
  }, [activeMaxSeqLen]);

  const hotSwapA =
    isSessionActive(slotA.trainer) &&
    (slotA.hotSwapped || isHotSwappedTarget(slotA.target, slotA.trainer));
  const hotSwapB =
    !sharedSession &&
    isSessionActive(slotB.trainer) &&
    (slotB.hotSwapped || isHotSwappedTarget(slotB.target, slotB.trainer));

  const ensureTrainerReady = useCallback(
    async (
      ownerKey: "A" | "B",
      gen: number,
      turnSignal?: AbortSignal,
    ): Promise<Trainer | null> => {
      let trainer = slotRef.current[ownerKey].trainer;
      if (
        !trainer ||
        trainer.status === "closed" ||
        trainer.status === "failed"
      ) {
        trainer = await raceWithAbort(startSession(ownerKey), turnSignal);
      } else if (startingRef.current[ownerKey]) {
        trainer = await raceWithAbort(
          startingRef.current[ownerKey],
          turnSignal,
        );
      } else if (isTrainerPending(trainer)) {
        slotErrorRef.current[ownerKey] = null;
        trainer = await pollUntilReady(ownerKey, trainer, gen, turnSignal);
      }
      return trainer;
    },
    [pollUntilReady, startSession],
  );

  const submitForSlot = useCallback(
    async (
      ownerKey: "A" | "B",
      trainer: Trainer,
      slotKey: "A" | "B",
      historyBefore: ChatTurn[],
      userContent: string | Array<Record<string, unknown>>,
      weights: string | undefined,
      signal: AbortSignal,
    ): Promise<TrainerOp> => {
      if (!playgroundSession) throw new Error("No active training session.");
      const messages = buildMessages(
        systemPrompt,
        historyBefore,
        slotKey,
        userContent,
      );
      const parsedTopK = topK.trim()
        ? Math.max(1, Math.min(1000, Math.round(Number(topK))))
        : undefined;

      return submitSampleWithResync({
        session: playgroundSession,
        trainer,
        messages,
        maxTokens,
        temperature,
        topP,
        topK: parsedTopK,
        topLogprobs,
        weights,
        getSeq: () => seqRef.current[ownerKey],
        setSeq: (next) => {
          seqRef.current[ownerKey] = next;
        },
        signal,
      });
    },
    [
      maxTokens,
      playgroundSession,
      systemPrompt,
      temperature,
      topK,
      topLogprobs,
      topP,
    ],
  );

  const refreshTrainer = useCallback(
    async (
      ownerKey: "A" | "B",
      trainer: Trainer,
      op: TrainerOp | null,
      fallbackTokens: number,
      gen: number,
      signal?: AbortSignal,
    ) => {
      if (!session) return;
      const refreshed = await session.grad.api
        .getTrainer(trainer.id, signal ? { signal } : undefined)
        .catch(() => null);
      if (
        abortRef.current?.signal.aborted ||
        genRef.current[ownerKey] !== gen
      ) {
        return;
      }
      if (refreshed) {
        seqRef.current[ownerKey] = refreshed.nextSeq;
        setSlot(ownerKey, (s) =>
          s.trainer?.id === refreshed.id ? { ...s, trainer: refreshed } : s,
        );
        return;
      }
      if (!op) return;
      setSlot(ownerKey, (s) =>
        s.trainer?.id === trainer.id
          ? {
              ...s,
              trainer: {
                ...s.trainer,
                usage: {
                  tokens: s.trainer.usage.tokens + op.usage.tokens,
                  costUsd: s.trainer.usage.costUsd + op.usage.costUsd,
                  sampledTokens:
                    (s.trainer.usage.sampledTokens ?? 0) +
                    (op.usage.sampledTokens ?? fallbackTokens),
                  promptTokens:
                    (s.trainer.usage.promptTokens ?? 0) +
                    (op.usage.promptTokens ?? 0),
                },
              },
            }
          : s,
      );
    },
    [session, setSlot],
  );

  const resolveForTurn = useCallback(
    (
      ownerKey: "A" | "B",
      trainer: Trainer,
      slotKey: "A" | "B",
      turnId: string,
      initialOp: TrainerOp,
      gen: number,
      signal: AbortSignal,
    ) => {
      if (!playgroundSession) {
        return Promise.resolve({ op: null, tokenCount: 0 });
      }
      return resolveSampleOp({
        session: playgroundSession,
        trainerId: trainer.id,
        initialOp,
        signal,
        isStale: () =>
          Boolean(
            abortRef.current?.signal.aborted ||
            genRef.current[ownerKey] !== gen,
          ),
        onReply: (updater) =>
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    replies: {
                      ...t.replies,
                      [slotKey]:
                        typeof updater === "function"
                          ? updater(t.replies[slotKey])
                          : updater,
                    },
                  }
                : t,
            ),
          ),
      });
    },
    [playgroundSession],
  );

  const runIndependentSlot = useCallback(
    async (
      key: "A" | "B",
      turnId: string,
      historyBefore: ChatTurn[],
      userContent: string | Array<Record<string, unknown>>,
      signal: AbortSignal,
    ) => {
      const gen = genRef.current[key];
      setSlot(key, (s) => ({ ...s, sending: true, error: null }));
      const setErrReply = (error: string) =>
        setTurns((prev) =>
          prev.map((t) =>
            t.id === turnId
              ? {
                  ...t,
                  replies: {
                    ...t.replies,
                    [key]: {
                      loading: false,
                      streaming: false,
                      content: "",
                      thinking: null,
                      tokens: [],
                      error,
                    },
                  },
                }
              : t,
          ),
        );

      try {
        const trainer = await ensureTrainerReady(key, gen, signal);
        if (
          signal.aborted ||
          abortRef.current?.signal.aborted ||
          genRef.current[key] !== gen
        ) {
          return;
        }
        if (!trainer || !isTrainerReadyForSample(trainer)) {
          setErrReply(
            gradErrorMessage(
              slotErrorRef.current[key] ?? slotRef.current[key].error,
              trainer?.status === "failed"
                ? (trainer.error ?? "Session failed while loading.")
                : "Session unavailable.",
            ),
          );
          return;
        }
        const curSlot = slotRef.current[key];
        const useWeights =
          curSlot.hotSwapped || isHotSwappedTarget(curSlot.target, trainer)
            ? targetWeights(curSlot.target)
            : undefined;
        const op = await submitForSlot(
          key,
          trainer,
          key,
          historyBefore,
          userContent,
          useWeights,
          signal,
        );
        const { op: finalOp, tokenCount } = await resolveForTurn(
          key,
          trainer,
          key,
          turnId,
          op,
          gen,
          signal,
        );
        if (
          !signal.aborted &&
          !abortRef.current?.signal.aborted &&
          genRef.current[key] === gen
        ) {
          await refreshTrainer(
            key,
            trainer,
            finalOp,
            tokenCount,
            gen,
            abortRef.current?.signal,
          );
        }
      } catch (error) {
        if (abortRef.current?.signal.aborted || genRef.current[key] !== gen) {
          return;
        }
        if (signal.aborted) {
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    replies: {
                      ...t.replies,
                      [key]: {
                        ...(t.replies[key] ?? {
                          loading: false,
                          content: "",
                          thinking: null,
                          tokens: [],
                        }),
                        loading: false,
                        streaming: false,
                        stopped: true,
                      },
                    },
                  }
                : t,
            ),
          );
          return;
        }
        setErrReply(gradErrorMessage(error, "Sample request failed."));
        setSlot(key, (s) => ({ ...s, error }));
      } finally {
        if (!abortRef.current?.signal.aborted) {
          setSlot(key, (s) => ({ ...s, sending: false }));
        }
      }
    },
    [
      ensureTrainerReady,
      refreshTrainer,
      resolveForTurn,
      setSlot,
      submitForSlot,
    ],
  );

  const send = useCallback(async () => {
    if (!session || sendingRef.current || uploadingAttachments) return;
    const text = draft.trim();
    if (!text && attachments.length === 0) return;

    const userContent: string | Array<Record<string, unknown>> =
      attachments.length === 0
        ? text
        : [
            ...(text ? [{ type: "text", text }] : []),
            ...attachments.map((a) => a.part),
          ];

    const activeSlots: ("A" | "B")[] = compare ? ["A", "B"] : ["A"];
    const turnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const historyBefore = turns;
    const initialReplies: Partial<Record<"A" | "B", SlotReply>> = {};
    for (const k of activeSlots) {
      initialReplies[k] = {
        loading: true,
        content: "",
        thinking: null,
        tokens: [],
      };
    }

    const targetLabels: Partial<Record<"A" | "B", string>> = {
      A: targetLabel(slotRef.current.A.target),
      ...(compare ? { B: targetLabel(slotRef.current.B.target) } : {}),
    };

    const newTurn: ChatTurn = {
      id: turnId,
      userText: text,
      attachments: [...attachments],
      userContent,
      targetLabels,
      replies: initialReplies,
    };

    const turnCtrl = new AbortController();
    turnAbortRef.current = turnCtrl;
    const onUnmountAbort = () => turnCtrl.abort();
    abortRef.current?.signal.addEventListener("abort", onUnmountAbort, {
      once: true,
    });

    sendingRef.current = true;
    setTurns((prev) => [...prev, newTurn]);
    setDraft("");
    setAttachments([]);
    setAttachError(null);

    try {
      if (sharedSession) {
        const genA = genRef.current.A;
        setSlotA((s) => ({ ...s, sending: true, error: null }));
        setSlotB((s) => ({ ...s, sending: true, error: null }));
        const setSharedErr = (slotKey: "A" | "B", error: string) =>
          setTurns((prev) =>
            prev.map((t) =>
              t.id === turnId
                ? {
                    ...t,
                    replies: {
                      ...t.replies,
                      [slotKey]: {
                        loading: false,
                        streaming: false,
                        content: "",
                        thinking: null,
                        tokens: [],
                        error,
                      },
                    },
                  }
                : t,
            ),
          );

        try {
          const trainer = await ensureTrainerReady("A", genA, turnCtrl.signal);
          if (
            turnCtrl.signal.aborted ||
            abortRef.current?.signal.aborted ||
            genRef.current.A !== genA
          ) {
            return;
          }
          if (!trainer || !isTrainerReadyForSample(trainer)) {
            const msg = gradErrorMessage(
              slotErrorRef.current.A ?? slotRef.current.A.error,
              trainer?.status === "failed"
                ? (trainer.error ?? "Session failed while loading.")
                : "Session unavailable.",
            );
            setSharedErr("A", msg);
            setSharedErr("B", msg);
            return;
          }

          const settled = await runSharedCompareTurn({
            targets: {
              A: slotRef.current.A.target,
              B: slotRef.current.B.target,
            },
            submitSlot: (slotKey, weights) =>
              submitForSlot(
                "A",
                trainer,
                slotKey,
                historyBefore,
                userContent,
                weights,
                turnCtrl.signal,
              ),
            resolveSlot: (slotKey, op) =>
              resolveForTurn(
                "A",
                trainer,
                slotKey,
                turnId,
                op,
                genA,
                turnCtrl.signal,
              ),
            onSubmitError: (slotKey, error) => {
              setSharedErr(
                slotKey,
                gradErrorMessage(error, "Sample request failed."),
              );
              setSlot(slotKey, (s) => ({ ...s, error }));
            },
            signal: turnCtrl.signal,
          });

          if (
            !turnCtrl.signal.aborted &&
            !abortRef.current?.signal.aborted &&
            genRef.current.A === genA
          ) {
            const lastOp = [...settled].reverse().find((r) => r.op)?.op ?? null;
            const totalFallback = settled.reduce(
              (acc, r) => acc + r.tokenCount,
              0,
            );
            await refreshTrainer(
              "A",
              trainer,
              lastOp,
              totalFallback,
              genA,
              abortRef.current?.signal,
            );
          }
        } catch (error) {
          if (
            abortRef.current?.signal.aborted ||
            genRef.current.A !== genA ||
            turnCtrl.signal.aborted
          ) {
            return;
          }
          const msg = gradErrorMessage(error, "Sample request failed.");
          slotErrorRef.current.A = error;
          setSharedErr("A", msg);
          setSharedErr("B", msg);
          setSlotA((s) => ({ ...s, error }));
        } finally {
          if (!abortRef.current?.signal.aborted) {
            setSlotA((s) => ({ ...s, sending: false }));
            setSlotB((s) => ({ ...s, sending: false }));
          }
        }
      } else {
        await Promise.all(
          activeSlots.map((k) =>
            runIndependentSlot(
              k,
              turnId,
              historyBefore,
              userContent,
              turnCtrl.signal,
            ),
          ),
        );
      }
    } finally {
      abortRef.current?.signal.removeEventListener("abort", onUnmountAbort);
      if (turnAbortRef.current === turnCtrl) {
        turnAbortRef.current = null;
        sendingRef.current = false;
      }
    }
  }, [
    attachments,
    compare,
    draft,
    ensureTrainerReady,
    refreshTrainer,
    resolveForTurn,
    runIndependentSlot,
    session,
    setSlot,
    sharedSession,
    submitForSlot,
    turns,
    uploadingAttachments,
  ]);

  const anyBusy = slotA.sending || (compare && slotB.sending);

  const onComposerKeyDown = (
    event: ReactKeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      if (!anyBusy && !uploadingAttachments && !sendingRef.current) {
        void send();
      }
    }
  };

  const toggleCompare = useCallback(() => {
    setCompare((prev) => {
      const trainerB = slotRef.current.B.trainer;
      const trainerA = slotRef.current.A.trainer;
      if (
        prev &&
        isSessionActive(trainerB) &&
        trainerB &&
        trainerB.id !== trainerA?.id
      ) {
        void closeSession("B");
      }
      return !prev;
    });
  }, [closeSession]);

  const copyPython = useCallback(async () => {
    const snippet = buildPythonSnippet({
      target: slotA.target,
      baseModel: baseA,
      hotSwapWeights: hotSwapA ? targetWeights(slotA.target) : undefined,
      attachments,
      systemPrompt,
      turns,
      draft,
      temperature,
      topP,
      topK,
      maxTokens,
      topLogprobs,
      maxCostUsd,
      idleTimeoutS,
    });
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedSnippet(true);
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedSnippet(false), 1500);
      toast.success("Copied Python snippet");
    } catch {
      toast.error("Copy failed: clipboard unavailable");
    }
  }, [
    attachments,
    baseA,
    draft,
    hotSwapA,
    idleTimeoutS,
    maxCostUsd,
    maxTokens,
    slotA.target,
    systemPrompt,
    temperature,
    topK,
    topLogprobs,
    topP,
    turns,
  ]);

  const applyExample = useCallback((example: PlaygroundExample) => {
    if (example.compare) setCompare(true);
    setDraft(example.prompt);
    promptRef.current?.focus();
  }, []);

  return (
    <ConsolePage
      page="training"
      title="Training playground"
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Badge variant="secondary">sample mode</Badge>
          <span>
            Chat with checkpoints, LoRA artifacts, or catalog models, compare
            A/B on one warm GPU, and inspect per-token logprobs.
          </span>
        </span>
      }
      width="wide"
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => void copyPython()}
          >
            {copiedSnippet ? <Check /> : <Copy />}
            {copiedSnippet ? "Copied Python" : "Copy as Python"}
          </Button>
          <Button
            type="button"
            variant={compare ? "default" : "outline"}
            aria-pressed={compare}
            onClick={toggleCompare}
          >
            <Columns2 />
            {compare ? "Compare A/B: On" : "Compare A/B"}
          </Button>
          {turns.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              disabled={anyBusy}
              onClick={() => setTurns([])}
            >
              <RotateCcw />
              Clear chat
            </Button>
          ) : null}
        </>
      }
    >
      <div className="space-y-5">
        <div className={compare ? "grid gap-4 lg:grid-cols-2" : "space-y-4"}>
          <TargetSlotCard
            slotKey="A"
            title={compare ? "Target A" : "Target"}
            state={slotA}
            hotSwapped={hotSwapA}
            activeWeights={
              hotSwapA || sharedSession
                ? targetWeights(slotA.target)
                : undefined
            }
            loadingTargets={loadingTargets}
            models={models}
            artifacts={artifacts}
            checkpoints={checkpoints}
            onChangeTarget={(next) => requestTargetChange("A", next)}
            onStart={() => void startSession("A")}
            onClose={() => void closeSession("A")}
            onConfirmSwitch={() =>
              slotA.pendingSwitch && void closeSession("A", slotA.pendingSwitch)
            }
            onCancelSwitch={() =>
              setSlotA((s) => ({ ...s, pendingSwitch: null }))
            }
            renderSessionLink={(trainerId) => (
              <Link
                to="/training/trainers/$trainerId"
                params={{ trainerId }}
                className="font-mono text-[11px] underline-offset-4 hover:text-foreground hover:underline"
              >
                {trainerId}
              </Link>
            )}
          />
          {compare ? (
            <TargetSlotCard
              slotKey="B"
              title="Target B"
              state={slotB}
              hotSwapped={hotSwapB}
              sharedWithA={sharedSession}
              sharedTrainer={sharedSession ? slotA.trainer : null}
              sharedStarting={sharedSession ? slotA.starting : false}
              activeWeights={
                hotSwapB || sharedSession
                  ? targetWeights(slotB.target)
                  : undefined
              }
              loadingTargets={loadingTargets}
              models={models}
              artifacts={artifacts}
              checkpoints={checkpoints}
              onChangeTarget={(next) => requestTargetChange("B", next)}
              onStart={() => void startSession(sharedSession ? "A" : "B")}
              onClose={() => void closeSession("B")}
              onConfirmSwitch={() =>
                slotB.pendingSwitch &&
                void closeSession("B", slotB.pendingSwitch)
              }
              onCancelSwitch={() =>
                setSlotB((s) => ({ ...s, pendingSwitch: null }))
              }
              renderSessionLink={(trainerId) => (
                <Link
                  to="/training/trainers/$trainerId"
                  params={{ trainerId }}
                  className="font-mono text-[11px] underline-offset-4 hover:text-foreground hover:underline"
                >
                  {trainerId}
                </Link>
              )}
            />
          ) : null}
        </div>

        <SectionCard title="Sampling &amp; session controls">
          <div className="space-y-4">
            <Field>
              <FieldLabel htmlFor="pg-system-prompt">System prompt</FieldLabel>
              <Textarea
                id="pg-system-prompt"
                rows={2}
                placeholder="Optional system instruction…"
                value={systemPrompt}
                onChange={(event) => setSystemPrompt(event.target.value)}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7">
              <Field>
                <FieldLabel htmlFor="pg-temp">
                  Temperature ({temperature.toFixed(1)})
                </FieldLabel>
                <Input
                  id="pg-temp"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(event) =>
                    setTemperature(
                      Math.min(2, Math.max(0, Number(event.target.value) || 0)),
                    )
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pg-top-p">Top-p</FieldLabel>
                <Input
                  id="pg-top-p"
                  type="number"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={topP}
                  onChange={(event) =>
                    setTopP(
                      Math.min(
                        1,
                        Math.max(0.05, Number(event.target.value) || 1),
                      ),
                    )
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pg-top-k">Top-k</FieldLabel>
                <Input
                  id="pg-top-k"
                  type="number"
                  min={1}
                  max={1000}
                  placeholder="off"
                  value={topK}
                  onChange={(event) => setTopK(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pg-max-tokens">Max tokens</FieldLabel>
                <Input
                  id="pg-max-tokens"
                  type="number"
                  min={1}
                  max={maxTokensCap}
                  value={maxTokens}
                  onChange={(event) =>
                    setMaxTokens(
                      Math.min(
                        maxTokensCap,
                        Math.max(1, Number(event.target.value) || 1),
                      ),
                    )
                  }
                />
              </Field>
              <Field>
                <FieldLabel>Top logprobs</FieldLabel>
                <div className="inline-flex h-9 w-full rounded-md border bg-muted/40 p-0.5">
                  {([0, 5] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={
                        topLogprobs === n
                          ? "flex-1 rounded bg-card px-2 text-xs font-medium text-foreground shadow-xs"
                          : "flex-1 rounded px-2 text-xs text-muted-foreground hover:text-foreground"
                      }
                      onClick={() => setTopLogprobs(n)}
                    >
                      {n === 0 ? "Off" : "Top 5"}
                    </button>
                  ))}
                </div>
              </Field>
              <Field>
                <FieldLabel htmlFor="pg-max-cost">Max cost ($)</FieldLabel>
                <Input
                  id="pg-max-cost"
                  type="number"
                  min={0.05}
                  max={500}
                  step={0.25}
                  value={maxCostUsd}
                  onChange={(event) =>
                    setMaxCostUsd(
                      Math.max(0.05, Number(event.target.value) || 0.05),
                    )
                  }
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="pg-idle-timeout">Idle (sec)</FieldLabel>
                <Input
                  id="pg-idle-timeout"
                  type="number"
                  min={30}
                  max={900}
                  step={30}
                  value={idleTimeoutS}
                  onChange={(event) =>
                    setIdleTimeoutS(
                      Math.min(
                        900,
                        Math.max(30, Number(event.target.value) || 30),
                      ),
                    )
                  }
                />
              </Field>
            </div>
          </div>
        </SectionCard>

        <section
          aria-label="Conversation"
          className="flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm"
        >
          <div className="min-h-72 space-y-5 p-5">
            {turns.length === 0 ? (
              <div className="grid min-h-60 place-items-center py-8 text-center">
                <div className="max-w-lg space-y-4">
                  <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                    <MessagesSquare className="size-5" />
                  </span>
                  <div>
                    <p className="text-sm font-medium">
                      Send a prompt to start sampling
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Sessions start automatically on send in{" "}
                      <code className="font-mono">sample</code> mode and close
                      when you leave the page.
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {PLAYGROUND_EXAMPLES.map((example) => (
                      <Button
                        key={example.label}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => applyExample(example)}
                      >
                        {example.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              turns.map((turn) => (
                <div key={turn.id} className="space-y-3">
                  <div className="ml-auto max-w-3xl rounded-xl border bg-muted/40 px-4 py-3 text-sm">
                    {turn.attachments.length > 0 ? (
                      <div className="mb-2 flex flex-wrap gap-2">
                        {turn.attachments.map((att) =>
                          att.kind === "image" && att.previewUrl ? (
                            <img
                              key={att.id}
                              src={att.previewUrl}
                              alt={att.name}
                              className="h-20 w-20 rounded-md border object-cover"
                            />
                          ) : (
                            <Badge
                              key={att.id}
                              variant="outline"
                              className="gap-1.5"
                            >
                              <FileAudio className="size-3" />
                              {att.name}
                            </Badge>
                          ),
                        )}
                      </div>
                    ) : null}
                    {turn.userText ? (
                      <p className="whitespace-pre-wrap break-words">
                        {turn.userText}
                      </p>
                    ) : null}
                  </div>

                  <div
                    className={
                      turn.replies.B ? "grid gap-3 lg:grid-cols-2" : "space-y-3"
                    }
                  >
                    {turn.replies.A ? (
                      <ReplyCard
                        label={turn.replies.B ? "Target A" : undefined}
                        targetSummary={resolveTurnTargetLabel(
                          turn,
                          "A",
                          slotA.target,
                        )}
                        reply={turn.replies.A}
                      />
                    ) : null}
                    {turn.replies.B ? (
                      <ReplyCard
                        label="Target B"
                        targetSummary={resolveTurnTargetLabel(
                          turn,
                          "B",
                          slotB.target,
                        )}
                        reply={turn.replies.B}
                      />
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="space-y-3 border-t bg-muted/20 p-4">
            {attachError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="size-3.5 shrink-0" />
                <span>{attachError}</span>
              </div>
            ) : null}

            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <span
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs"
                  >
                    {att.kind === "image" && att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="size-5 rounded object-cover"
                      />
                    ) : (
                      <FileAudio className="size-3.5 text-muted-foreground" />
                    )}
                    <span className="max-w-40 truncate">{att.name}</span>
                    {att.mediaId ? (
                      <code className="font-mono text-[10px] text-muted-foreground">
                        {att.mediaId.slice(0, 10)}
                      </code>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      className="text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((item) => item.id !== att.id),
                        )
                      }
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}

            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <Textarea
                ref={promptRef}
                aria-label="Prompt"
                rows={3}
                placeholder="Write a prompt… (Ctrl/Cmd + Enter to send)"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={onComposerKeyDown}
                className="min-h-20 flex-1 bg-card"
              />
              <div className="flex shrink-0 items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,audio/wav,.wav"
                  multiple
                  className="hidden"
                  onChange={(event) => void onAttachFiles(event)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Attach image or WAV audio"
                  disabled={uploadingAttachments}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadingAttachments ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Paperclip />
                  )}
                </Button>
                {anyBusy ? (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={stopStreaming}
                  >
                    <Square />
                    Stop
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled={
                      uploadingAttachments ||
                      (!draft.trim() && attachments.length === 0)
                    }
                    onClick={() => void send()}
                  >
                    <Send />
                    Send
                  </Button>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </ConsolePage>
  );
};
