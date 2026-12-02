import type { IntegrationProvider } from "@/lib/grad/types";

export const SCHEDULE_OPTIONS = [
  { value: "*/15 * * * *", label: "Every 15 minutes" },
  { value: "0 * * * *", label: "Every hour" },
  { value: "0 */6 * * *", label: "Every 6 hours" },
  { value: "0 0 * * *", label: "Daily" },
  { value: "manual", label: "Only when I sync" },
] as const;

export type ScheduleChoice = (typeof SCHEDULE_OPTIONS)[number]["value"];

export interface SourceFormValues {
  project: string;
  tags: string;
  environment: string;
  hasFeedback: boolean;
  minScore: string;
  schedule: ScheduleChoice;
  samplePercent: string;
}

export const emptySourceForm = (): SourceFormValues => ({
  project: "",
  tags: "",
  environment: "",
  hasFeedback: false,
  minScore: "",
  schedule: "*/15 * * * *",
  samplePercent: "100",
});

/** Braintrust needs a project id or name and PostHog a numeric project id. */
export const projectField = (
  provider: IntegrationProvider,
): { label: string; required: boolean; placeholder: string } => {
  switch (provider) {
    case "braintrust":
      return { label: "Project", required: true, placeholder: "support-bot" };
    case "posthog":
      return { label: "Project ID", required: true, placeholder: "48213" };
    default:
      return {
        label: "Project (optional)",
        required: false,
        placeholder: "All projects the key can read",
      };
  }
};

export const sourceFilters = (
  values: SourceFormValues,
): Record<string, unknown> => {
  const tags = values.tags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
  const environment = values.environment.trim();
  const minScore = values.minScore.trim();

  return {
    ...(tags.length ? { tags } : {}),
    ...(environment ? { environment } : {}),
    ...(values.hasFeedback ? { has_feedback: true } : {}),
    ...(minScore ? { min_score: Number(minScore) } : {}),
  };
};

export const sourceFormError = (
  provider: IntegrationProvider,
  values: SourceFormValues,
): string | null => {
  const project = values.project.trim();
  if (projectField(provider).required && !project) {
    return `${projectField(provider).label} is required.`;
  }
  if (provider === "posthog" && project && !/^\d+$/.test(project)) {
    return "The PostHog project ID is a number.";
  }
  const minScore = values.minScore.trim();
  if (minScore && !Number.isFinite(Number(minScore))) {
    return "Minimum score must be a number.";
  }
  const percent = Number(values.samplePercent);
  if (!Number.isFinite(percent) || percent <= 0 || percent > 100) {
    return "Sample more than 0 and at most 100 percent of traces.";
  }

  return null;
};

// Every percentage the form accepts (more than 0, at most 100) is sent as is.
export const sampleRate = (values: SourceFormValues) =>
  Math.min(1, Number(values.samplePercent) / 100);
