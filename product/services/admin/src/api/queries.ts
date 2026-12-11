import type { components } from "./schema";
import {
  api,
  ApiError,
  needsStaffSessionRecovery,
  requireData,
} from "./client";

export type CurrentUser = components["schemas"]["CurrentUser"];
export type OrganizationRole = components["schemas"]["OrganizationRole"];

let staffRecovery: Promise<CurrentUser> | undefined;

export const getCurrentUser = async (): Promise<CurrentUser> => {
  try {
    return await requireData(api.GET("/api/v1/me"));
  } catch (error) {
    if (!needsStaffSessionRecovery(error)) throw error;

    staffRecovery ??= (async () => {
      try {
        await stopImpersonation();
      } catch (restoreError) {
        if (!(restoreError instanceof ApiError) || restoreError.status !== 401)
          throw restoreError;
      }

      return requireData(api.GET("/api/v1/me"));
    })().finally(() => {
      staffRecovery = undefined;
    });

    return staffRecovery;
  }
};

export const listStaffOrganizations = (search: string, offset: number) =>
  requireData(
    api.GET("/api/v1/admin/organizations", {
      params: { query: { search, limit: 20, offset } },
    }),
  );

export const getStaffOrganization = (organizationId: string) =>
  requireData(
    api.GET("/api/v1/admin/organizations/{organization_id}", {
      params: { path: { organization_id: organizationId } },
    }),
  );

export const createStaffOrganization = (
  body: components["schemas"]["CreateOrganization"],
) => requireData(api.POST("/api/v1/admin/organizations", { body }));

export const updateStaffOrganization = (
  organizationId: string,
  body: components["schemas"]["UpdateStaffOrganization"],
) =>
  requireData(
    api.PATCH("/api/v1/admin/organizations/{organization_id}", {
      params: { path: { organization_id: organizationId } },
      body,
    }),
  );

export const listMembers = (organizationId: string) =>
  requireData(
    api.GET("/api/v1/organizations/{organization_id}/members", {
      params: { path: { organization_id: organizationId } },
    }),
  );

export const createInvitations = (
  organizationId: string,
  body: components["schemas"]["CreateInvitations"],
  staffUserId: string,
) =>
  requireData(
    api.POST("/api/v1/organizations/{organization_id}/invitations", {
      params: { path: { organization_id: organizationId } },
      headers: { "X-Gradiated-Session-Identity": `${staffUserId}:` },
      body,
    }),
  );

export const startImpersonation = (userId: string) =>
  requireData(
    api.POST("/api/v1/admin/impersonations", { body: { user_id: userId } }),
  );

export const stopImpersonation = () =>
  requireData(api.POST("/api/v1/admin/impersonations/stop"));
