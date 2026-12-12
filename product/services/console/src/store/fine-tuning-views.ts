import type { VersionView } from "./fine-tuning-types";

export const currentVersion = (
  versions: readonly VersionView[],
): VersionView | undefined =>
  versions.find((version) => version.is_production) ?? versions[0];

/* The model's name is just above the tabs, so a version named after it reads
   by what follows: support-assistant-v2 is v2. */
export const versionLabel = (task: string, version: string) => {
  const rest = version.startsWith(task) ? version.slice(task.length) : "";
  const label = rest.replace(/^[-_.\s/]+/, "");
  return label && label !== rest ? label : version;
};

/* The version tabs: the live version first, then the rest in their order. */
export const versionTabs = (
  versions: readonly VersionView[],
): VersionView[] => [
  ...versions.filter((version) => version.is_production),
  ...versions.filter((version) => !version.is_production),
];
