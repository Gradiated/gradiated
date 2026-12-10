import type { CurrentUser } from "@/api/queries";
import { storageGet, storageRemove, storageSet } from "@/lib/safe-storage";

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
          organization.status === "active" &&
          (!requestedOrganizationId ||
            organization.id === requestedOrganizationId),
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

/* "Skip for now" on the welcome: the user goes into the product with that
   organization still to set up, and is not sent back to onboarding for it.
   Kept per browser, per person and organization, until its setup is saved;
   another organization needing setup still gets onboarding. */
const skipKey = (userId: string, organizationId: string) =>
  `gradiated:onboarding-skipped:${userId}:${organizationId}`;

/* Also kept in memory, so skipping works for this visit when the browser
   blocks storage. */
const skippedThisVisit = new Set<string>();

export const skipOnboarding = (userId: string, organizationId: string) => {
  skippedThisVisit.add(skipKey(userId, organizationId));
  storageSet(skipKey(userId, organizationId), "1");
};

export const onboardingSkipped = (
  userId: string | undefined,
  organizationId: string | undefined,
) => {
  if (!userId || !organizationId) return false;
  const key = skipKey(userId, organizationId);

  return skippedThisVisit.has(key) || Boolean(storageGet(key));
};

export const clearOnboardingSkipped = (
  userId: string,
  organizationId: string,
) => {
  skippedThisVisit.delete(skipKey(userId, organizationId));
  storageRemove(skipKey(userId, organizationId));
};
