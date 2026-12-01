import type { Environment } from "@/lib/grad/types";

/**
 * Normalizes a route param for `GET /v1/environments/{id}`:
 * accepts `env_...`, `name@version`, `name@latest`, or bare `name` (resolved to `name@latest`).
 */
export const resolveEnvironmentRef = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("env_") || trimmed.includes("@")) return trimmed;
  return `${trimmed}@latest`;
};

export const environmentDisplayRef = (
  env: Pick<Environment, "name" | "version">,
): string => `${env.name}@${env.version}`;

export const environmentDescription = (env: Environment): string | null => {
  const extra = env as Environment & {
    description?: unknown;
    metadata?: Record<string, unknown>;
  };
  if (typeof extra.description === "string" && extra.description.trim()) {
    return extra.description.trim();
  }
  const metaDesc = extra.metadata?.description;
  if (typeof metaDesc === "string" && metaDesc.trim()) {
    return metaDesc.trim();
  }
  const specDesc = env.defaultSpec?.description;
  if (typeof specDesc === "string" && specDesc.trim()) {
    return specDesc.trim();
  }
  return null;
};

export const environmentUpdatedAt = (env: Environment): string => {
  const extra = env as Environment & { updatedAt?: unknown };
  return typeof extra.updatedAt === "string" && extra.updatedAt
    ? extra.updatedAt
    : env.createdAt;
};

export const formatTaskTimeout = (seconds: number): string => {
  if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
};

export const formatTaskMemory = (mb: number): string =>
  mb >= 1024 && mb % 1024 === 0 ? `${mb / 1024} GiB` : `${mb} MiB`;

export const environmentQuickStartSnippet = (ref = "my-env@latest"): string =>
  [
    "# Register or update a versioned environment bundle",
    "grad envs init my-env",
    "grad envs push ./my-env --name my-env",
    "grad envs list",
    "",
    "# Inspect this environment from the CLI",
    `grad envs get ${ref}`,
  ].join("\n");

export const environmentByoRolloutSnippet = (
  name = "my-env",
  version = "latest",
): string =>
  [
    "# Capture BYO agent rollouts locally and push them as a training dataset",
    `grad proxy --dataset ${name}-rollouts --model qwen/qwen3-8b`,
    "",
    "# Point your local agent or harness at the proxy's OpenAI-compatible URL,",
    `# run your ${name}@${version} tasks, and score or train directly on the recorded trajectories.`,
  ].join("\n");
