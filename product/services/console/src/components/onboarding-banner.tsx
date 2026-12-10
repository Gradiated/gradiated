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

  return { organizationPending, quickstartPending };
};

export const ONBOARDING_BANNER_HEIGHT = "4rem";

/* Above the whole console, sidebar included, until onboarding is done. Not
   dismissible: it goes when the last task does. Teary Chippy in the
   middle, the ask on its left and the way in on its right. */
export const OnboardingBanner = ({
  tasks,
}: {
  tasks: NonNullable<ReturnType<typeof onboardingTasks>>;
}) => (
  <div
    role="region"
    aria-label="Onboarding"
    className="sticky top-0 z-20 grid h-[var(--onboarding-banner)] grid-cols-[1fr_auto_1fr] items-center gap-6 overflow-hidden bg-foreground px-4 text-sm font-medium text-background"
  >
    <span className="truncate text-right">
      Chippy wants you to complete the onboarding.
    </span>
    <SadChippy className="h-[52px] w-[55px]" />
    <Link
      className="onboarding-banner-link flex w-fit items-center gap-2"
      {...(tasks.organizationPending
        ? { to: "/onboarding", search: { step: "organization" } }
        : { to: "/quickstart" })}
    >
      Start now
      <PixelArrow />
    </Link>
  </div>
);
