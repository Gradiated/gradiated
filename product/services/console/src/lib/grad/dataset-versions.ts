import type { components } from "@/api/grad-dataset-schema";
import { gradErrorCode } from "@/lib/grad/errors";

export type DatasetVersion = components["schemas"]["DatasetVersionSummary"];

export interface RecordVersions {
  /** Readable versions for the picker, newest first. */
  options: number[];
  /** The version to show records of. */
  version: number;
  /** Why a requested version isn't shown, if it isn't. */
  notice: string | null;
}

// The codes Grad answers a records read with when the version itself can't be
// read. Others (such as 410 dataset_part_missing) keep their own error.
const VERSION_REFUSALS = new Set([
  "dataset_version_not_found",
  "dataset_version_pending",
  "dataset_version_superseded",
]);

/** The server's reason when a records read was refused for its version. */
export const versionRefusal = (error: unknown): string | null => {
  const code = gradErrorCode(error);
  if (!code || !VERSION_REFUSALS.has(code)) return null;
  const detail =
    error instanceof Error && "detail" in error ? error.detail : undefined;

  return typeof detail === "string" && detail
    ? detail
    : "This version can't be read.";
};

/**
 * The versions whose records can be read. With the version history loaded
 * (`history`), the picker offers the `ready` versions on its loaded pages
 * (pending ones aren't folded yet and superseded ones were folded into a later
 * version); older ones appear as more pages load. Without it (still loading,
 * or an older Grad server without the history route) every version up to
 * `readyVersion` is offered, as before. A requested version falls back to
 * the current one, with a notice, when it isn't readable.
 */
export const recordVersions = ({
  requested,
  readyVersion,
  latestVersion,
  history,
  unreadable = {},
}: {
  requested: number | undefined;
  readyVersion: number;
  latestVersion: number;
  history:
    { versions: readonly DatasetVersion[]; complete: boolean } | undefined;
  /** Versions the records API refused, with the server's reason. */
  unreadable?: Readonly<Record<number, string>>;
}): RecordVersions => {
  const readable = history
    ? new Set(
        history.versions
          .filter((version) => version.state === "ready" && version.version > 0)
          .map((version) => version.version),
      )
    : new Set(Array.from({ length: readyVersion }, (_, i) => i + 1));
  readable.add(readyVersion);
  for (const version of Object.keys(unreadable).map(Number))
    if (version !== readyVersion) readable.delete(version);
  const options = [...readable].sort((a, b) => b - a);
  const fallback = (reason: string): RecordVersions => ({
    options,
    version: readyVersion,
    notice: `${reason} Showing version ${readyVersion}, the current one.`,
  });

  if (requested === undefined || readable.has(requested))
    return { options, version: requested ?? readyVersion, notice: null };
  const refused = unreadable[requested];
  if (refused) return fallback(refused);

  const pending = `Version ${requested} is still being prepared.`;
  const missing = `Version ${requested} doesn't exist.`;
  if (!history)
    return fallback(
      requested >= 1 && requested <= latestVersion ? pending : missing,
    );

  const listed = history.versions.find(
    (version) => version.version === requested,
  );
  if (listed?.state === "pending") return fallback(pending);
  if (listed?.state === "superseded")
    return fallback(
      `Version ${requested} was folded into a later version, so its records can't be read on their own.`,
    );
  if (listed) return fallback(`Version ${requested} can't be read.`);

  // Older than the loaded history pages: offer it, and let the records
  // request answer (a refusal lands in `unreadable`).
  const oldest = Math.min(
    ...history.versions.map((version) => version.version),
  );
  if (!history.complete && requested >= 1 && requested < oldest)
    return {
      options: [...options, requested],
      version: requested,
      notice: null,
    };

  return fallback(missing);
};
