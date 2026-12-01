import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  Play,
  Sparkles,
  Square,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { TrainerStatusBadge } from "@/components/training/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { gradErrorMessage } from "@/lib/grad/errors";
import { formatCost, formatCount, formatTokens } from "@/lib/grad/format";
import {
  isSessionActive,
  type CheckpointOption,
  type PlaygroundTarget,
  type SlotReply,
  type TargetKind,
  type TokenEntry,
} from "@/lib/grad/playground";
import { formatComputeMs } from "@/lib/grad/trainers";
import type { Artifact, TrainableModel, Trainer } from "@/lib/grad/types";
import { cn } from "@/lib/utils";

export interface PlaygroundSlotState {
  target: PlaygroundTarget;
  trainer: Trainer | null;
  hotSwapped: boolean;
  starting: boolean;
  closing: boolean;
  sending: boolean;
  error: unknown;
  pendingSwitch: PlaygroundTarget | null;
}

export const emptyPlaygroundSlot = (
  target: PlaygroundTarget,
): PlaygroundSlotState => ({
  target,
  trainer: null,
  hotSwapped: false,
  starting: false,
  closing: false,
  sending: false,
  error: null,
  pendingSwitch: null,
});

const TARGET_KINDS: readonly { value: TargetKind; label: string }[] = [
  { value: "checkpoint", label: "Checkpoint" },
  { value: "artifact", label: "Artifact" },
  { value: "model", label: "Model" },
];

const SELECT_CLASS =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 font-mono text-xs shadow-xs transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";

export const TargetSlotCard = ({
  slotKey,
  title,
  state,
  hotSwapped,
  sharedWithA = false,
  sharedTrainer = null,
  sharedStarting = false,
  activeWeights,
  loadingTargets,
  models,
  artifacts,
  checkpoints,
  onChangeTarget,
  onStart,
  onClose,
  onConfirmSwitch,
  onCancelSwitch,
  renderSessionLink,
}: {
  slotKey: "A" | "B";
  title: string;
  state: PlaygroundSlotState;
  hotSwapped: boolean;
  sharedWithA?: boolean;
  sharedTrainer?: Trainer | null;
  sharedStarting?: boolean;
  activeWeights?: string | undefined;
  loadingTargets: boolean;
  models: readonly TrainableModel[];
  artifacts: readonly Artifact[];
  checkpoints: readonly CheckpointOption[];
  onChangeTarget: (next: PlaygroundTarget) => void;
  onStart: () => void;
  onClose: () => void;
  onConfirmSwitch: () => void;
  onCancelSwitch: () => void;
  renderSessionLink?: (trainerId: string) => ReactNode;
}) => {
  const t = sharedWithA ? sharedTrainer : state.trainer;
  const active = isSessionActive(t);
  const kind = state.target.kind;

  const switchKind = (nextKind: TargetKind) => {
    const firstId =
      nextKind === "model"
        ? (models[0]?.id ?? "")
        : nextKind === "artifact"
          ? (artifacts[0]?.id ?? "")
          : (checkpoints[0]?.id ?? "");
    onChangeTarget({ kind: nextKind, id: firstId });
  };

  return (
    <Card className="overflow-hidden shadow-sm">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-sm font-semibold">{title}</CardTitle>
          {sharedWithA ? (
            <Badge
              variant="outline"
              className="border-[#7a9a1f]/40 bg-[#7a9a1f]/10 text-[#5b6f19]"
            >
              1 GPU · shared warm session
            </Badge>
          ) : null}
          {!sharedWithA && hotSwapped ? (
            <Badge
              variant="outline"
              className="border-[#7a9a1f]/40 bg-[#7a9a1f]/10 text-[#5b6f19]"
            >
              Warm hot-swap
            </Badge>
          ) : null}
          {t ? <TrainerStatusBadge status={t.status} /> : null}
        </div>
        <div className="flex items-center gap-2">
          {sharedWithA ? (
            !active ? (
              <Button
                type="button"
                size="sm"
                disabled={
                  sharedStarting || state.starting || !state.target.id.trim()
                }
                onClick={onStart}
              >
                {sharedStarting || state.starting ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Play />
                )}
                Start session
              </Button>
            ) : null
          ) : active ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="text-destructive hover:text-destructive"
              disabled={state.closing}
              onClick={onClose}
            >
              {state.closing ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Square />
              )}
              Close session
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={state.starting || !state.target.id.trim()}
              onClick={onStart}
            >
              {state.starting ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Play />
              )}
              Start session
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-3 p-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div
            role="radiogroup"
            aria-label={`${title} source`}
            className="inline-flex shrink-0 rounded-md border bg-muted/40 p-0.5"
          >
            {TARGET_KINDS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={kind === option.value}
                className={cn(
                  "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                  kind === option.value
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => switchKind(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          {kind === "model" ? (
            <select
              className={SELECT_CLASS}
              aria-label={`${title} model`}
              value={state.target.id}
              disabled={loadingTargets && models.length === 0}
              onChange={(event) =>
                onChangeTarget({ kind: "model", id: event.target.value })
              }
            >
              {models.length === 0 ? (
                <option value="">No catalog LLMs</option>
              ) : null}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id}
                  {!m.recipes.includes("sft") ? " (eval-only)" : ""}
                </option>
              ))}
            </select>
          ) : null}

          {kind === "artifact" ? (
            <select
              className={SELECT_CLASS}
              aria-label={`${title} artifact`}
              value={state.target.id}
              onChange={(event) =>
                onChangeTarget({ kind: "artifact", id: event.target.value })
              }
            >
              {artifacts.length === 0 ? (
                <option value="">No peft_lora artifacts</option>
              ) : null}
              {state.target.id &&
              !artifacts.some((a) => a.id === state.target.id) ? (
                <option value={state.target.id}>{state.target.id}</option>
              ) : null}
              {artifacts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.id} ({a.baseModel})
                </option>
              ))}
            </select>
          ) : null}

          {kind === "checkpoint" ? (
            <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row">
              {checkpoints.length > 0 ? (
                <select
                  className={SELECT_CLASS}
                  aria-label={`${title} saved checkpoints`}
                  value={
                    checkpoints.some((c) => c.id === state.target.id)
                      ? state.target.id
                      : ""
                  }
                  onChange={(event) => {
                    if (event.target.value) {
                      onChangeTarget({
                        kind: "checkpoint",
                        id: event.target.value,
                      });
                    }
                  }}
                >
                  <option value="">Pick a saved checkpoint…</option>
                  {checkpoints.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : null}
              <Input
                id={`pg-ckpt-${slotKey.toLowerCase()}`}
                aria-label={`${title} checkpoint id`}
                className="h-9 font-mono text-xs"
                placeholder="ckpt_..."
                value={state.target.id}
                onChange={(event) =>
                  onChangeTarget({
                    kind: "checkpoint",
                    id: event.target.value,
                  })
                }
              />
            </div>
          ) : null}
        </div>

        {t ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {renderSessionLink ? (
              renderSessionLink(t.id)
            ) : (
              <a
                href={`/training/trainers/${encodeURIComponent(t.id)}`}
                className="font-mono text-[11px] underline-offset-4 hover:text-foreground hover:underline"
              >
                {t.id}
              </a>
            )}
            <span>·</span>
            <code className="font-mono text-[11px]">{t.model}</code>
            {activeWeights ? (
              <>
                <span>·</span>
                <span>
                  weights:{" "}
                  <code className="font-mono text-[11px] text-foreground">
                    {activeWeights}
                  </code>
                </span>
              </>
            ) : null}
            <span>·</span>
            <span className="tabular-nums">
              {formatCost(t.usage.costUsd)} / {formatCost(t.maxCostUsd)}
            </span>
            {t.maxSeqLen > 0 ? (
              <>
                <span>·</span>
                <span className="tabular-nums">
                  ctx {formatCount(t.maxSeqLen)}
                </span>
              </>
            ) : null}
          </div>
        ) : null}

        {state.pendingSwitch ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs"
          >
            <span>
              Switch to{" "}
              <code className="font-mono">
                {state.pendingSwitch.kind}: {state.pendingSwitch.id}
              </code>
              ? This closes the current session because it uses a different base
              model.
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={onCancelSwitch}
              >
                Keep session
              </Button>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2 text-xs"
                onClick={onConfirmSwitch}
              >
                Close &amp; switch
              </Button>
            </div>
          </div>
        ) : null}

        {state.error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span>
              {gradErrorMessage(state.error, "Session request failed.")}
            </span>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
};

const tokenToneClass = (prob: number): string => {
  if (prob >= 0.8) return "bg-[#7a9a1f]/15 text-foreground border-[#7a9a1f]/30";
  if (prob >= 0.45)
    return "bg-amber-500/15 text-foreground border-amber-500/30";
  return "bg-destructive/10 text-foreground border-destructive/30";
};

const formatTokenDisplay = (text: string): string => text.replace(/\n/g, "↵\n");

export const TokenInspector = ({
  tokens,
}: {
  tokens: readonly TokenEntry[];
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  if (tokens.length === 0) return null;
  const active = tokens[selectedIndex] ?? tokens[0];
  const showingIdsOnly = tokens.every((tok) => !tok.hasText);

  return (
    <div
      className="mt-3 space-y-3 rounded-lg border bg-muted/30 p-3"
      aria-label="Token logprobs inspector"
    >
      {showingIdsOnly ? (
        <p className="text-[11px] text-muted-foreground">
          Showing exact token IDs and logprobs (per-token decoded strings were
          not returned by the server).
        </p>
      ) : null}
      <div className="flex flex-wrap gap-1 font-mono text-xs leading-relaxed">
        {tokens.map((tok) => (
          <button
            key={tok.index}
            type="button"
            onClick={() => setSelectedIndex(tok.index)}
            title={`id ${tok.tokenId} · p=${(tok.prob * 100).toFixed(1)}% · lp=${tok.logprob.toFixed(3)}`}
            className={cn(
              "rounded border px-1 py-0.5 whitespace-pre-wrap transition-all",
              tokenToneClass(tok.prob),
              active?.index === tok.index && "ring-2 ring-ring",
            )}
          >
            {tok.hasText ? formatTokenDisplay(tok.text) : tok.text}
          </button>
        ))}
      </div>

      {active ? (
        <div className="rounded-md border bg-card p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <span className="font-medium">
              Token #{active.index + 1}:{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono">
                {active.hasText ? JSON.stringify(active.text) : active.text}
              </code>
            </span>
            <span className="font-mono text-muted-foreground tabular-nums">
              id={active.tokenId} · p={(active.prob * 100).toFixed(2)}% ·
              logprob={active.logprob.toFixed(4)}
            </span>
          </div>

          {active.topLogprobs.length > 0 ? (
            <div className="mt-2 space-y-1.5">
              <p className="text-[11px] font-medium text-muted-foreground">
                Top alternatives
              </p>
              {active.topLogprobs.map((alt, idx) => (
                <div
                  key={`${alt.tokenId}-${idx}`}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(60px,120px)_48px] items-center gap-2 font-mono text-[11px]"
                >
                  <span className="truncate">
                    {alt.text !== undefined
                      ? JSON.stringify(alt.text)
                      : `#${alt.tokenId}`}
                    <span className="ml-1.5 text-muted-foreground">
                      (id {alt.tokenId})
                    </span>
                  </span>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-[#7a9a1f]"
                      style={{
                        width: `${Math.max(2, Math.round(alt.prob * 100))}%`,
                      }}
                    />
                  </div>
                  <span className="text-right text-muted-foreground tabular-nums">
                    {(alt.prob * 100).toFixed(1)}%
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-muted-foreground">
              Enable Top 5 logprobs to inspect alternative candidates.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
};

export const ReplyCard = ({
  label,
  targetSummary,
  reply,
}: {
  label?: string | undefined;
  targetSummary?: string | undefined;
  reply: SlotReply;
}) => {
  const [showThinking, setShowThinking] = useState(false);
  const [showTokens, setShowTokens] = useState(false);

  return (
    <div className="flex min-w-0 flex-col rounded-xl border bg-card p-4 shadow-xs">
      {label || targetSummary || reply.streaming ? (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            {label ? <Badge variant="outline">{label}</Badge> : null}
            {targetSummary ? (
              <code className="truncate font-mono text-[11px] text-muted-foreground">
                {targetSummary}
              </code>
            ) : null}
          </div>
          {reply.streaming ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#5b6f19]">
              <span className="size-1.5 animate-pulse rounded-full bg-[#7a9a1f]" />
              Streaming
            </span>
          ) : null}
        </div>
      ) : null}

      {reply.thinking ? (
        <div className="mb-3 rounded-lg border bg-muted/30 px-3 py-2 text-xs">
          <button
            type="button"
            className="flex w-full items-center gap-1.5 text-left font-medium text-muted-foreground hover:text-foreground"
            onClick={() => setShowThinking((v) => !v)}
          >
            {showThinking ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            Reasoning
          </button>
          {showThinking ? (
            <pre className="mt-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
              {reply.thinking}
            </pre>
          ) : null}
        </div>
      ) : null}

      {reply.error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>{reply.error}</span>
        </div>
      ) : reply.loading && !reply.content ? (
        <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin" />
          <span>Waiting for model…</span>
        </div>
      ) : (
        <div className="text-sm leading-6 whitespace-pre-wrap break-words">
          {reply.content}
          {reply.streaming ? (
            <span
              aria-hidden="true"
              className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-foreground/70 align-middle"
            />
          ) : null}
        </div>
      )}

      {!reply.loading && !reply.error ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2 tabular-nums">
            {reply.stopped ? <Badge variant="secondary">Stopped</Badge> : null}
            {reply.finishReason ? (
              <span>finish: {reply.finishReason}</span>
            ) : null}
            {reply.sampledTokens !== undefined ? (
              <span>{formatTokens(reply.sampledTokens)} tokens</span>
            ) : null}
            {reply.computeMs !== null && reply.computeMs !== undefined ? (
              <span>{formatComputeMs(reply.computeMs)}</span>
            ) : null}
          </div>
          {reply.tokens.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setShowTokens((v) => !v)}
            >
              <Sparkles className="size-3" />
              {showTokens ? "Hide logprobs" : "Inspect logprobs"}
            </Button>
          ) : null}
        </div>
      ) : null}

      {showTokens ? <TokenInspector tokens={reply.tokens} /> : null}
    </div>
  );
};
