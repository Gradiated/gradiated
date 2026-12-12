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

/* Each version's tab label: shortened where that leaves every label
   distinct, the full name where two would read the same. */
export const versionLabels = (
  task: string,
  versions: readonly Pick<VersionView, "id" | "name">[],
): Map<string, string> => {
  const short = versions.map((version) => versionLabel(task, version.name));
  return new Map(
    versions.map((version, index) => [
      version.id,
      short.filter((label) => label === short[index]).length > 1
        ? version.name
        : short[index]!,
    ]),
  );
};

/* The version tabs: the live version first, then the rest in their order. */
export const versionTabs = (
  versions: readonly VersionView[],
): VersionView[] => [
  ...versions.filter((version) => version.is_production),
  ...versions.filter((version) => !version.is_production),
];
