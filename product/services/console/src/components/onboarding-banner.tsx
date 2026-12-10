import { Link } from "@tanstack/react-router";

import type { CurrentUser } from "@/api/queries";
import { TRAINING_AVAILABLE } from "@/lib/grad/config";
import { onboardingSkipped, organizationToOnboard } from "@/lib/onboarding";
import { readFlag } from "@/lib/quickstart";
import { SadChippy } from "@/components/sad-chippy";
import { PixelArrow } from "@/onboarding/pixel-arrow";

/* What is left of onboarding for someone who skipped part of it: the
   organization's details, and the quickstart (where training is on). Someone
   who never started onboarding, such as an existing member, has nothing
   left. */
export const onboardingTasks = (
  user: CurrentUser | undefined,
  organizationId: string,
  workspaceId: string,
) => {
  if (!user) return null;

  const pendingOrganization = organizationToOnboard(user);
  const organizationPending = Boolean(pendingOrganization);
  /* The welcome's skip covers the quickstart in the organization's default
     workspace, where it would have run; a skip from the guide itself covers
     its own workspace. Other workspaces aren't nagged. */
  const defaultWorkspaceId = user.organizations.find(
    (organization) => organization.id === organizationId,
  )?.default_workspace_id;
  const quickstartSkipped =
    (onboardingSkipped(user.id, organizationId) &&
      workspaceId === defaultWorkspaceId) ||
    readFlag("skipped", workspaceId);
  const quickstartPending =
    TRAINING_AVAILABLE &&
    quickstartSkipped &&
    !readFlag("complete", workspaceId);

  if (!organizationPending && !quickstartPending) return null;

  return {
    organizationPending,
    organizationId: pendingOrganization?.id,
    quickstartPending,
  };
};

export const ONBOARDING_BANNER_HEIGHT = "4rem";

/* Above the whole console, sidebar included, until onboarding is done. Not
   dismissible: it goes when the last task does. Teary Chippy peeping up,
   then the ask, which is the way in. */
export const OnboardingBanner = ({
  tasks,
}: {
  tasks: NonNullable<ReturnType<typeof onboardingTasks>>;
}) => (
  <div
    role="region"
    aria-label="Onboarding"
    className="sticky top-0 z-20 flex h-[var(--onboarding-banner)] items-center justify-center gap-4 overflow-hidden bg-foreground px-4 text-sm font-medium text-background"
  >
    {/* Peeping up from the bottom edge: 100px wide, the banner shows its
        crown, brows, teary eyes and frown; the rest is below the edge. */}
    <span className="relative h-full w-[100px] shrink-0">
      <SadChippy className="absolute top-2 left-0 h-[94px] w-[100px]" />
    </span>
    <Link
      className="onboarding-banner-link flex min-w-0 items-center gap-2"
      {...(tasks.organizationPending
        ? {
            to: "/onboarding",
            search: {
              step: "organization",
              // The organization still to set up, not the first one the
              // person administers.
              ...(tasks.organizationId
                ? { organization: tasks.organizationId }
                : {}),
            },
          }
        : { to: "/quickstart" })}
    >
      <span className="truncate">
        Chippy wants you to complete the onboarding
      </span>
      <PixelArrow />
    </Link>
  </div>
);
