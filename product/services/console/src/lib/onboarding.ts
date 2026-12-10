import type { CurrentUser } from "@/api/queries";
import { storageGet, storageSet } from "@/lib/safe-storage";

export const organizationToOnboard = (
  user: CurrentUser | undefined,
  requestedOrganizationId?: string,
) =>
  user?.is_staff
    ? undefined
    : user?.organizations.find(
        (organization) =>
          organization.role === "admin" &&
          !organization.onboarding_completed &&
          (!requestedOrganizationId ||
            (organization.id === requestedOrganizationId &&
              organization.status === "active")),
      );

/* Back from the quickstart: the organization already set up, to change its
   name or slug. Setup only renames it; the sign-up credit was granted once,
   when it was created, so going back grants nothing. */
export const organizationToRevisit = (
  user: CurrentUser | undefined,
  organizationId?: string,
) =>
  user?.is_staff
    ? undefined
    : user?.organizations.find(
        (organization) =>
          organization.role === "admin" &&
          organization.status === "active" &&
          (!organizationId || organization.id === organizationId),
      );

export const suggestedOrganizationName = (domain: string | null) => {
  const label = domain?.split(".")[0] ?? "";

  return label.charAt(0).toUpperCase() + label.slice(1);
};

/* "Skip for now" on the welcome: the user goes into the product with their
   organization still to set up, and is not sent back to onboarding. Kept per
   browser until the setup is done. */
const skipKey = (userId: string) => `gradiated:onboarding-skipped:${userId}`;

export const skipOnboarding = (userId: string) =>
  storageSet(skipKey(userId), "1");

export const onboardingSkipped = (userId: string | undefined) =>
  Boolean(userId && storageGet(skipKey(userId)));
