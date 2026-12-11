import {
  MODEL_CATALOG,
  RETIRED_TRAINING_ONLY_MODELS,
  catalogModel,
  modelDisplayName,
  modelProviderIcon,
} from "@gradiated/contracts/model-catalog";
import { Boxes } from "@/components/pixel-icons";

import type { Option } from "@/components/option-select";
import { cn } from "@/lib/utils";

const resolveModelEntry = (id: string) => {
  const exact = catalogModel(id);
  if (exact) return exact;
  const lower = id.trim().toLowerCase();
  return [...MODEL_CATALOG, ...RETIRED_TRAINING_ONLY_MODELS].find((entry) => {
    const entryLower = entry.id.toLowerCase();
    if (entryLower === lower) return true;
    const slash = entryLower.indexOf("/");
    return slash >= 0 && entryLower.slice(slash + 1) === lower;
  });
};

const resolvedProviderIcon = (id: string): string | null => {
  const direct = modelProviderIcon(id);
  if (direct) return direct;
  const entry = resolveModelEntry(id);
  if (entry?.icon) return entry.icon;
  const lower = id.trim().toLowerCase();
  if (lower.startsWith("gradiated/")) return "/brand/gradiated-icon.svg";
  if (lower.startsWith("qwen") || lower.startsWith("qwen/")) {
    return "/model-providers/qwen.svg";
  }
  if (lower.startsWith("deepseek")) return "/model-providers/deepseek.svg";
  if (lower.startsWith("glm") || lower.startsWith("z-ai/")) {
    return "/model-providers/zai.svg";
  }
  if (lower.startsWith("gpt-") || lower.startsWith("openai/")) {
    return "/model-providers/openai.svg";
  }
  if (lower.startsWith("claude-") || lower.startsWith("anthropic/")) {
    return "/model-providers/anthropic.svg";
  }
  if (lower.startsWith("thinkingmachines/") || lower.startsWith("inkling")) {
    return "/model-providers/thinkingmachines.svg";
  }
  return null;
};

export const resolvedModelDisplayName = (
  id: string | null | undefined,
): string => {
  if (!id) return "—";
  const entry = resolveModelEntry(id);
  if (entry) return entry.displayName;
  return modelDisplayName(id);
};

export const ModelIcon = ({
  id,
  className,
}: {
  id: string;
  className?: string;
}) => {
  const icon = resolvedProviderIcon(id);

  return icon ? (
    <img
      src={icon}
      alt=""
      aria-hidden="true"
      className={cn("size-4 shrink-0 dark:invert", className)}
    />
  ) : (
    <Boxes aria-hidden="true" className={cn("size-4 shrink-0", className)} />
  );
};

export const ModelLabel = ({
  id,
  label = resolvedModelDisplayName(id),
  className,
  iconClassName,
}: {
  id: string | null | undefined;
  label?: string;
  className?: string;
  iconClassName?: string;
}) => (
  <span
    className={cn(
      "inline-flex min-w-0 items-center gap-2 align-middle",
      className,
    )}
  >
    {id ? <ModelIcon id={id} className={cn(iconClassName)} /> : null}
    <span className="truncate">{label}</span>
  </span>
);

export const modelOption = <Id extends string>(id: Id) => ({
  value: id,
  label: modelDisplayName(id),
});

export const ModelOption = ({ value, label }: Option<string>) => (
  <ModelLabel id={value} label={label} />
);
