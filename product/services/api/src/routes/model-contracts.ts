import { createHash } from "node:crypto";

import type { ModelContract, TaskVersionAdapter } from "@gradiated/contracts";

const KINDS: Partial<
  Record<TaskVersionAdapter["format"], ModelContract["kind"]>
> = {
  decision_bundle: "decision",
  router_bundle: "router",
};

const compareCodePoints = (a: string, b: string): number => {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d !== 0) return d;
  }

  return x.length - y.length;
};

/** Sorted keys (by code point), no whitespace, strings as JSON.stringify writes them. */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object")
    return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => compareCodePoints(a, b));

  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
};

const fingerprint = (structure: unknown) =>
  createHash("sha256").update(canonicalJson(structure), "utf8").digest("hex");

/** The contract, or none for a legacy row it can't be derived from (a list never fails on one row). */
export const safeContract = (
  version: Parameters<typeof modelContract>[0],
): ModelContract | undefined => {
  try {
    return modelContract(version);
  } catch {
    return undefined;
  }
};

/**
 * A version's contract for typed SDK handles (grad docs/MODEL_CONTRACTS.md),
 * derived from its adapter: the shape, its structure's fingerprint and what a
 * call needs (a decision model's trained questions, a router's candidates).
 */
export const modelContract = (version: {
  id: string;
  name: string;
  baseModelId: string;
  adapter: TaskVersionAdapter;
}): ModelContract => {
  const adapter = version.adapter;
  const kind = KINDS[adapter.format] ?? "chat";
  const common = {
    version: version.name,
    version_id: version.id,
  };

  if (adapter.format === "decision_bundle") {
    const structure = Object.fromEntries(
      Object.entries(adapter.questions).map(([name, q]) => [
        name,
        { type: q.type, options: q.options },
      ]),
    );

    return {
      kind,
      ...common,
      fingerprint: fingerprint(structure),
      input: "state",
      decision: { questions: adapter.questions },
    };
  }
  if (adapter.format === "router_bundle") {
    const candidates = [...adapter.candidates];

    return {
      kind,
      ...common,
      fingerprint: fingerprint({
        candidates: [...candidates].sort(compareCodePoints),
        fallback: adapter.fallback_model,
      }),
      input: "messages",
      router: { candidates, fallback: adapter.fallback_model },
    };
  }

  return {
    kind,
    ...common,
    fingerprint: fingerprint({ base_model: version.baseModelId }),
    input: "messages",
    chat: { base_model: version.baseModelId },
  };
};
