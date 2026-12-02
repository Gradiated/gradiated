import { api, requireData } from "./client";
import type { components } from "./schema";

export type EngineerOnboarding = components["schemas"]["EngineerOnboarding"];
export type EngineerOnboardingSubmission =
  components["schemas"]["EngineerOnboardingSubmission"];
export type GithubInstallation = components["schemas"]["GithubInstallation"];
export type NdaDetails = NonNullable<components["schemas"]["NdaDetails"]>;
export type NdaDocument = components["schemas"]["NdaDocument"];

const organization = (organization_id: string) => ({ organization_id });

export const getEngineerOnboarding = (organizationId: string) =>
  requireData(
    api.GET("/api/v1/organizations/{organization_id}/engineer-onboarding", {
      params: { path: organization(organizationId) },
    }),
  );

export const submitEngineerOnboarding = (
  organizationId: string,
  body: EngineerOnboardingSubmission,
) =>
  requireData(
    api.POST(
      "/api/v1/organizations/{organization_id}/engineer-onboarding/submission",
      { params: { path: organization(organizationId) }, body },
    ),
  );

export const getGithubInstallations = (
  organizationId: string,
  { installationId }: { installationId?: number | undefined } = {},
) =>
  requireData(
    api.GET("/api/v1/organizations/{organization_id}/github-installations", {
      params: {
        path: organization(organizationId),
        query: {
          ...(installationId ? { installation_id: installationId } : {}),
        },
      },
    }),
  );

const installation = (organizationId: string, installationId: number) => ({
  params: {
    path: {
      ...organization(organizationId),
      installation_id: installationId,
    },
  },
});

/** Verifies an installation with GitHub and connects it to the organization. */
export const connectGithubInstallation = (
  organizationId: string,
  installationId: number,
) =>
  requireData(
    api.PUT(
      "/api/v1/organizations/{organization_id}/github-installations/{installation_id}",
      installation(organizationId, installationId),
    ),
  );

/** Stops the organization using an installation; it stays installed on GitHub. */
export const disconnectGithubInstallation = (
  organizationId: string,
  installationId: number,
) =>
  requireData(
    api.DELETE(
      "/api/v1/organizations/{organization_id}/github-installations/{installation_id}",
      installation(organizationId, installationId),
    ),
  );

export const createSlackInvitation = (
  organizationId: string,
  invitation: {
    email: string;
    channelName?: string | undefined;
  },
) =>
  requireData(
    api.POST("/api/v1/organizations/{organization_id}/slack-invitations", {
      params: { path: organization(organizationId) },
      body: {
        email: invitation.email,
        ...(invitation.channelName
          ? { channel_name: invitation.channelName }
          : {}),
      },
    }),
  );

export const createNdaDocument = (organizationId: string, body: NdaDetails) =>
  requireData(
    api.POST("/api/v1/organizations/{organization_id}/nda-documents", {
      params: { path: organization(organizationId) },
      body,
    }),
  );

export const getNdaDocument = (organizationId: string, documentId: string) =>
  requireData(
    api.GET(
      "/api/v1/organizations/{organization_id}/nda-documents/{document_id}",
      {
        params: {
          path: { ...organization(organizationId), document_id: documentId },
        },
      },
    ),
  );

export const createNdaSession = (organizationId: string, documentId: string) =>
  requireData(
    api.POST(
      "/api/v1/organizations/{organization_id}/nda-documents/{document_id}/signing-sessions",
      {
        params: {
          path: { ...organization(organizationId), document_id: documentId },
        },
      },
    ),
  );
