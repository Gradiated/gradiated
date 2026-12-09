import type { components } from "@/api/grad-dataset-schema";

export type DatasetVersion = components["schemas"]["DatasetVersionSummary"];

export interface RecordVersions {
  /** Readable versions for the picker, newest first. */
  options: number[];
  /** The version to show records of. */
  version: number;
  /** Why a requested version isn't shown, if it isn't. */
  notice: string | null;
}

/**
 * The versions whose records can be read. With the version history loaded
 * (`history`), only `ready` versions qualify: pending ones aren't folded yet
 * and superseded ones were folded into a later version. Without it (still
 * loading, or an older Grad server without the history route) every version
 * up to `readyVersion` is offered, as before.
 */
export const recordVersions = ({
  requested,
  readyVersion,
  latestVersion,
  history,
}: {
  requested: number | undefined;
  readyVersion: number;
  latestVersion: number;
  history:
    { versions: readonly DatasetVersion[]; complete: boolean } | undefined;
}): RecordVersions => {
  const fallback = (reason: string): RecordVersions => ({
    options,
    version: readyVersion,
    notice: `${reason} Showing version ${readyVersion}, the current one.`,
  });
  const missing = `Version ${requested} doesn't exist.`;
  const pending = `Version ${requested} is still being prepared.`;

  let options: number[];
  if (!history) {
    options = Array.from({ length: readyVersion }, (_, i) => readyVersion - i);
    if (requested === undefined || options.includes(requested))
      return { options, version: requested ?? readyVersion, notice: null };

    return fallback(
      requested >= 1 && requested <= latestVersion ? pending : missing,
    );
  }

  const ready = new Set(
    history.versions
      .filter((version) => version.state === "ready" && version.version > 0)
      .map((version) => version.version),
  );
  ready.add(readyVersion);
  options = [...ready].sort((a, b) => b - a);
  if (requested === undefined || ready.has(requested))
    return { options, version: requested ?? readyVersion, notice: null };

  const listed = history.versions.find(
    (version) => version.version === requested,
  );
  if (listed?.state === "pending") return fallback(pending);
  if (listed?.state === "superseded")
    return fallback(
      `Version ${requested} was folded into a later version, so its records can't be read on their own.`,
    );
  if (listed) return fallback(`Version ${requested} can't be read.`);
  if (history.complete || requested < 1 || requested > latestVersion)
    return fallback(missing);

  // An older version on a page of history not loaded yet: let the records
  // request answer for it.
  return {
    options: [...options, requested].sort((a, b) => b - a),
    version: requested,
    notice: null,
  };
};
