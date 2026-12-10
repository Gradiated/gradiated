import { Link } from "@tanstack/react-router";
import { Check, ChevronRight, Circle } from "@/components/pixel-icons";

import type { CurrentUser } from "@/api/queries";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { onboardingSkipped, organizationToOnboard } from "@/lib/onboarding";
import { readFlag } from "@/lib/quickstart";

/* What is left of onboarding for someone who skipped part of it: the
   organization's details, and the quickstart (where training is on). Someone
   who never started onboarding, such as an existing member, has nothing
   left. */
export const onboardingTasks = (
  user: CurrentUser | undefined,
  workspaceId: string,
) => {
  if (!user) return null;

  const organizationPending = Boolean(organizationToOnboard(user));
  const quickstartSkipped =
    onboardingSkipped(user.id) || readFlag("skipped", workspaceId);
  const quickstartPending =
    TRAINING_AVAILABLE &&
    quickstartSkipped &&
    !readFlag("complete", workspaceId);

  if (!organizationPending && !quickstartPending) return null;

  return {
    organizationPending,
    quickstartPending,
    tasks: [
      { label: "Organization details", done: !organizationPending },
      ...(TRAINING_AVAILABLE
        ? [{ label: "Quickstart", done: !quickstartPending }]
        : []),
    ],
  };
};

export const ONBOARDING_BANNER_HEIGHT = "2.5rem";

/* Above the whole console, sidebar included, until onboarding is done. Not
   dismissible: it goes when the last task does. */
export const OnboardingBanner = ({
  tasks,
}: {
  tasks: NonNullable<ReturnType<typeof onboardingTasks>>;
}) => (
  <div
    role="region"
    aria-label="Onboarding"
    className="sticky top-0 z-20 flex h-[var(--onboarding-banner)] items-center justify-center gap-x-6 overflow-hidden bg-foreground px-4 text-sm text-background"
  >
    <span className="truncate font-medium">
      Please complete onboarding to continue.
    </span>
    <ul className="hidden items-center gap-4 md:flex">
      {tasks.tasks.map((task) => (
        <li
          className="flex items-center gap-1.5 text-background/70 data-[done]:text-background/50 data-[done]:line-through"
          data-done={task.done || undefined}
          key={task.label}
        >
          {task.done ? (
            <Check aria-hidden className="size-3.5" />
          ) : (
            <Circle aria-hidden className="size-3" />
          )}
          {task.label}
          {task.done ? <span className="sr-only">(done)</span> : null}
        </li>
      ))}
    </ul>
    <Link
      className="flex shrink-0 items-center gap-0.5 font-medium underline-offset-4 hover:underline"
      {...(tasks.organizationPending
        ? { to: "/onboarding", search: { step: "organization" } }
        : { to: "/quickstart" })}
    >
      {tasks.organizationPending
        ? "Set up your organization"
        : "Continue the quickstart"}
      <ChevronRight aria-hidden className="size-4" />
    </Link>
  </div>
);
