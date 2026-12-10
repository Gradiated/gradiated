import type { CurrentUser } from "@/api/queries";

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
