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
 * (`history`), only `ready` versions on its loaded pages qualify (pending ones
 * aren't folded yet and superseded ones were folded into a later version),
 * plus every version older than those pages. Without it (still
 * loading, or an older Grad server without the history route) every version
 * up to `readyVersion` is offered, as before.
 */
export const recordVersions = ({
  unreadable = [],
  ...input
}: VersionInput & {
  /** Versions the records API refused: never offered; a link to one falls back. */
  unreadable?: readonly number[];
}): RecordVersions => {
  const choice = chooseVersion(input);
  const refused = new Set(unreadable);
  refused.delete(input.readyVersion);
  const options = choice.options.filter((version) => !refused.has(version));
  if (!refused.has(choice.version)) return { ...choice, options };

  return {
    options,
    version: input.readyVersion,
    notice: `Version ${choice.version} can't be read on its own; it may have been folded into a later version. Showing version ${input.readyVersion}, the current one.`,
  };
};

interface VersionInput {
  requested: number | undefined;
  readyVersion: number;
  latestVersion: number;
  history:
    { versions: readonly DatasetVersion[]; complete: boolean } | undefined;
}

const chooseVersion = ({
  requested,
  readyVersion,
  latestVersion,
  history,
}: VersionInput): RecordVersions => {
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
  // Versions on history pages not loaded yet stay selectable; the records
  // request answers for them, and a refusal lands in `unreadable`.
  if (!history.complete) {
    const oldest = Math.min(
      readyVersion,
      ...history.versions.map((version) => version.version),
    );
    for (let version = 1; version < oldest; version += 1) ready.add(version);
  }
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

  return fallback(missing);
};
