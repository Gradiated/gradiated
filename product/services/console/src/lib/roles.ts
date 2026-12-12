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
  subject = "these settings",
): string | null => {
  if (!organization) return null;

  switch (organization.status) {
    case "suspended":
      return `This organization is suspended, so ${subject} can't be changed.`;
    case "active":
      return organization.role === "admin"
        ? null
        : `Only organization admins can change ${subject}. Ask an admin if something needs to change.`;
    default:
      return organization.status satisfies never;
  }
};
