import { LoaderCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useUpdateCheckpoint } from "@/hooks/use-grad";
import { gradErrorMessage, isCheckpointExpiredError } from "@/lib/grad/errors";
import { formatBytes, formatDateTime } from "@/lib/grad/format";
import type {
  TrainerCheckpoint,
  UpdateCheckpointRequest,
} from "@/lib/grad/trainer-types";
import {
  MAX_CHECKPOINT_METADATA_BYTES,
  parseCustomTtl,
  validateMetadataJson,
} from "@/lib/grad/trainers";
import { cn } from "@/lib/utils";

export type TtlChoice =
  "keep" | "1h" | "24h" | "7d" | "30d" | "custom" | "permanent";

const PRESET_SECONDS: Record<
  Exclude<TtlChoice, "keep" | "custom" | "permanent">,
  number
> = {
  "1h": 3_600,
  "24h": 86_400,
  "7d": 604_800,
  "30d": 2_592_000,
};

const TTL_OPTIONS: readonly { value: TtlChoice; label: string }[] = [
  { value: "keep", label: "Keep" },
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
  { value: "custom", label: "Custom" },
  { value: "permanent", label: "Permanent" },
];

export const CheckpointEditorDialog = ({
  open,
  checkpointId,
  expiresAt,
  metadata,
  onSaved,
  onOpenChange,
}: {
  open: boolean;
  checkpointId: string;
  expiresAt?: string | null | undefined;
  metadata?: Record<string, unknown> | undefined;
  onSaved: (checkpoint: TrainerCheckpoint) => void;
  onOpenChange: (open: boolean) => void;
}) => {
  const update = useUpdateCheckpoint();
  const initialJson = useMemo(
    () => JSON.stringify(metadata ?? {}, null, 2),
    [metadata],
  );
  const [ttlChoice, setTtlChoice] = useState<TtlChoice>("keep");
  const [customSeconds, setCustomSeconds] = useState("86400");
  const [metaText, setMetaText] = useState(initialJson);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTtlChoice("keep");
    setCustomSeconds("86400");
    setMetaText(initialJson);
    setErrorMessage(null);
    setExpired(false);
  }, [open, checkpointId, initialJson]);

  const metaCheck = useMemo(() => validateMetadataJson(metaText), [metaText]);
  const customCheck = useMemo(
    () => (ttlChoice === "custom" ? parseCustomTtl(customSeconds) : null),
    [ttlChoice, customSeconds],
  );
  const metaChanged = metaText.trim() !== initialJson.trim();
  const hasChange = ttlChoice !== "keep" || metaChanged;
  const canSave =
    !update.isPending &&
    !expired &&
    hasChange &&
    metaCheck.ok &&
    (customCheck === null || customCheck.ok);

  const save = async () => {
    if (!canSave || !metaCheck.ok) return;
    const body: UpdateCheckpointRequest = {};
    if (ttlChoice === "permanent") body.ttlS = null;
    else if (ttlChoice === "custom") {
      if (!customCheck?.ok) return;
      body.ttlS = customCheck.seconds;
    } else if (ttlChoice !== "keep") {
      body.ttlS = PRESET_SECONDS[ttlChoice];
    }
    if (metaChanged) body.metadata = metaCheck.value;

    setErrorMessage(null);
    try {
      const updated = await update.mutateAsync({ checkpointId, body });
      toast.success("Checkpoint updated");
      onSaved(updated);
      onOpenChange(false);
    } catch (error) {
      if (isCheckpointExpiredError(error)) setExpired(true);
      setErrorMessage(gradErrorMessage(error, "Could not update checkpoint."));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit checkpoint retention &amp; metadata</DialogTitle>
          <DialogDescription>
            <code className="font-mono text-xs">{checkpointId}</code>
            {expiresAt ? (
              <span> · currently expires {formatDateTime(expiresAt)}</span>
            ) : (
              <span> · currently permanent</span>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {errorMessage ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {errorMessage}
            </div>
          ) : null}

          <Field>
            <FieldLabel>Retention (TTL)</FieldLabel>
            <div
              role="radiogroup"
              aria-label="Checkpoint retention"
              className="flex flex-wrap gap-1.5"
            >
              {TTL_OPTIONS.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  size="sm"
                  variant={ttlChoice === opt.value ? "default" : "outline"}
                  disabled={expired}
                  onClick={() => setTtlChoice(opt.value)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </Field>

          {ttlChoice === "custom" ? (
            <Field>
              <FieldLabel htmlFor="checkpoint-custom-ttl">
                Custom TTL (seconds)
              </FieldLabel>
              <Input
                id="checkpoint-custom-ttl"
                type="number"
                min={300}
                max={7_776_000}
                value={customSeconds}
                disabled={expired}
                onChange={(event) => setCustomSeconds(event.target.value)}
              />
              {customCheck && !customCheck.ok ? (
                <p className="text-xs text-destructive">{customCheck.error}</p>
              ) : (
                <FieldDescription>
                  Between 300 seconds (5 min) and 7,776,000 seconds (90 days).
                </FieldDescription>
              )}
            </Field>
          ) : null}

          <Field>
            <FieldLabel htmlFor="checkpoint-metadata-json">
              Metadata (JSON object)
            </FieldLabel>
            <Textarea
              id="checkpoint-metadata-json"
              rows={5}
              className="font-mono text-xs"
              value={metaText}
              disabled={expired}
              onChange={(event) => setMetaText(event.target.value)}
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <span
                className={cn(
                  metaCheck.ok ? "text-muted-foreground" : "text-destructive",
                )}
              >
                {metaCheck.ok
                  ? "Stored alongside the checkpoint."
                  : metaCheck.error}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {formatBytes(metaCheck.sizeBytes)} /{" "}
                {formatBytes(MAX_CHECKPOINT_METADATA_BYTES)}
              </span>
            </div>
          </Field>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="button" disabled={!canSave} onClick={() => void save()}>
            {update.isPending ? (
              <LoaderCircle className="animate-spin" />
            ) : null}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
