const MODEL_DISPLAY_NAMES: Record<string, string> = {
  "qwen/qwen3-0.6b": "Qwen3 0.6B",
  "qwen/qwen3-1.7b": "Qwen3 1.7B",
  "qwen/qwen3-4b": "Qwen3 4B",
  "qwen/qwen3-8b": "Qwen3 8B",
  "qwen/qwen3-14b": "Qwen3 14B",
  "qwen/qwen3-32b": "Qwen3 32B",
  "qwen/qwen3-embedding-0.6b": "Qwen3 Embedding 0.6B",
  "qwen/qwen3.5-0.8b": "Qwen3.5 0.8B",
  "qwen/qwen3.5-2b": "Qwen3.5 2B",
  "qwen/qwen3.5-4b": "Qwen3.5 4B",
  "qwen/qwen3.5-9b": "Qwen3.5 9B",
  "qwen/qwen3.6-35b-a3b": "Qwen3.6 35B A3B",
  "qwen/qwen3.8-27b": "Qwen3.8 27B",
  "thinkingmachines/inkling-2-mini": "Inkling 2 Mini",
  "google/gemma-4-e2b-it": "Gemma 4 E2B IT",
  "google/gemma-4-e4b-it": "Gemma 4 E4B IT",
  "google/gemma-4-12b-it": "Gemma 4 12B IT",
  "google/gemma-4-26b-a4b-it": "Gemma 4 26B A4B IT",
  "gradiated/linden-1": "Linden 1",
  "baai/bge-small-en-v1.5": "BGE Small EN v1.5",
  "baai/bge-base-en-v1.5": "BGE Base EN v1.5",
  "baai/bge-large-en-v1.5": "BGE Large EN v1.5",
  "baai/bge-m3": "BGE-M3",
  "nomic-ai/nomic-embed-text-v1.5": "Nomic Embed Text v1.5",
  "deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "z-ai/glm-5.3-flash": "GLM-5.3 Flash",
  "z-ai/glm-5.3": "GLM-5.3",
};

const PROVIDER_ICONS: ReadonlyArray<readonly [string, string]> = [
  ["qwen/", "/model-providers/qwen.svg"],
  ["google/", "/model-providers/gemma.svg"],
  ["meta-llama/", "/model-providers/meta.svg"],
  ["meta/", "/model-providers/meta.svg"],
  ["deepseek/", "/model-providers/deepseek.svg"],
  ["deepseek-ai/", "/model-providers/deepseek.svg"],
  ["z-ai/", "/model-providers/zai.svg"],
  ["zai-org/", "/model-providers/zai.svg"],
  ["openai/", "/model-providers/openai.svg"],
  ["anthropic/", "/model-providers/anthropic.svg"],
  ["gradiated/", "/model-providers/gradiated.svg"],
  ["baai/", "/model-providers/baai.svg"],
  ["nomic-ai/", "/model-providers/nomic.svg"],
  ["thinkingmachines/", "/model-providers/thinkingmachines.svg"],
];

const PROVIDER_NAMES: ReadonlyArray<readonly [string, string]> = [
  ["qwen/", "Qwen"],
  ["google/", "Google"],
  ["meta-llama/", "Meta"],
  ["meta/", "Meta"],
  ["deepseek/", "DeepSeek"],
  ["deepseek-ai/", "DeepSeek"],
  ["z-ai/", "Z.ai"],
  ["zai-org/", "Z.ai"],
  ["openai/", "OpenAI"],
  ["anthropic/", "Anthropic"],
  ["gradiated/", "Gradiated"],
  ["baai/", "BAAI"],
  ["nomic-ai/", "Nomic"],
  ["thinkingmachines/", "Thinking Machines"],
];

export const paperModelIcon = (id: string): string | null => {
  const lower = id.toLowerCase();

  for (const [prefix, icon] of PROVIDER_ICONS) {
    if (lower.startsWith(prefix)) return icon;
  }

  return null;
};

export const paperModelProviderName = (id: string): string | null => {
  const lower = id.toLowerCase();

  for (const [prefix, name] of PROVIDER_NAMES) {
    if (lower.startsWith(prefix)) return name;
  }

  return null;
};

const humanizeModelLeaf = (id: string): string => {
  const leaf = id.includes("/") ? (id.split("/").pop() ?? id) : id;

  return leaf
    .split("-")
    .map((part) => {
      if (/^\d+(?:\.\d+)?[bm]$/i.test(part)) return part.toUpperCase();
      if (/^[ae]\d+(?:\.\d+)?b$/i.test(part)) return part.toUpperCase();
      if (part.toLowerCase() === "it") return "IT";
      if (part.toLowerCase() === "en") return "EN";
      if (/^v\d/.test(part.toLowerCase())) return part.toLowerCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
};

export const paperModelDisplayName = (id: string): string => {
  const lower = id.toLowerCase();

  return MODEL_DISPLAY_NAMES[lower] ?? humanizeModelLeaf(id);
};

const replaceInlineModelIds = (text: string): string =>
  text.replace(
    /\b(?:qwen|google|meta-llama|deepseek|z-ai|gradiated|baai|nomic-ai|thinkingmachines)\/[a-z0-9._-]+\b/gi,
    (match) => paperModelDisplayName(match),
  );

const stripMemoryFragments = (raw: string): string => {
  const parts = raw
    .split("·")
    .map((part) => part.trim())
    .filter(
      (part) =>
        part.length > 0 &&
        !/^\d+(?:\.\d+)?\s*gb(?:\s*\+\s*\d+(?:\.\d+)?\s*gb)?$/i.test(part),
    );

  return parts.join(" · ");
};

export const paperModelNote = (id: string, label: string): string | null => {
  let rest = label.trim();
  const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  rest = rest.replace(new RegExp(`^${escapedId}\\s*`, "i"), "").trim();

  if (!rest) return null;

  rest = rest.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    const cleaned = stripMemoryFragments(inner);

    return cleaned ? `(${cleaned})` : "";
  });

  rest = rest.replace(/\s+/g, " ").trim();

  if (rest.startsWith("(") && rest.endsWith(")")) {
    const inner = rest.slice(1, -1).trim();

    if (!inner.includes("(") && !inner.includes(")")) {
      rest = inner;
    }
  }

  rest = replaceInlineModelIds(rest).trim();

  if (!rest || rest.toLowerCase() === paperModelDisplayName(id).toLowerCase()) {
    return null;
  }

  return rest;
};

export const paperModelSelectLabel = (id: string, label: string): string => {
  const name = paperModelDisplayName(id);
  const note = paperModelNote(id, label);

  return note ? `${name} (${note})` : name;
};
