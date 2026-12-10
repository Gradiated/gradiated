import { Link } from "@tanstack/react-router";

import type { CurrentUser } from "@/api/queries";
import { organizationToOnboard } from "@/lib/onboarding";
import { SadChippy } from "@/components/sad-chippy";
import { PixelArrow } from "@/onboarding/pixel-arrow";

/* What is left of onboarding for someone who skipped organization setup. */
export const onboardingTasks = (user: CurrentUser | undefined) => {
  if (!user) return null;

  const pendingOrganization = organizationToOnboard(user);
  if (!pendingOrganization) return null;

  return {
    organizationId: pendingOrganization.id,
  };
};

export const ONBOARDING_BANNER_HEIGHT = "4rem";

/* Above the whole console, sidebar included, until organization setup is done.
   Teary Chippy peeping up, then the ask, which is the way in. */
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
      to="/onboarding"
      search={{
        step: "organization",
        organization: tasks.organizationId,
      }}
    >
      <span className="truncate">
        Chippy wants you to complete the onboarding
      </span>
      <PixelArrow />
    </Link>
  </div>
);
