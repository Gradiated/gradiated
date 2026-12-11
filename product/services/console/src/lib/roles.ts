import type { CurrentUser, OrganizationRole } from "@/api/queries";

export const ROLE_OPTIONS = [
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
] as const satisfies readonly { value: OrganizationRole; label: string }[];

export const roleLabel = (role: OrganizationRole) =>
  ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role;

export const canManageOrganization = (
  organization: CurrentUser["organizations"][number] | undefined,
) => organization?.status === "active" && organization.role === "admin";

export const manageBlockedReason = (
  organization: CurrentUser["organizations"][number] | undefined,
) => {
  if (!organization || canManageOrganization(organization)) return null;

  return organization.status === "active"
    ? "Only organization admins can change these settings. Ask an admin if something needs to change."
    : "This organization is suspended, so its settings can't be changed.";
};
