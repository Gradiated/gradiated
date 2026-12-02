import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  type RouterHistory,
} from "@tanstack/react-router";

import { TrainingGate } from "@/components/training/training-gate";
import { ApiKeysPage } from "@/pages/api-keys-page";
import { BillingPage } from "@/pages/billing-page";
import { parseLoginSearch } from "@/lib/login-search";
import { parseOnboardingSearch } from "@/lib/engineer-onboarding";
import { parseNewRunSearch } from "@/lib/grad/paper-repro";
import { parseRunsSearch } from "@/lib/grad/runs-unified";
import { LoginPage } from "@/pages/login-page";
import { ModelsPage } from "@/pages/models-page";
import { OnboardingPage } from "@/pages/onboarding-page";

const rootRoute = createRootRoute({ component: Outlet });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/api-keys" });
  },
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: parseLoginSearch,
  component: LoginPage,
});

const invitationAcceptRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/invitations/accept",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.token === "string" ? { token: search.token } : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/invitation-accept-page"),
    "InvitationAcceptPage",
  ),
});

const oauthLoginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/login",
  component: lazyRouteComponent(
    () => import("@/pages/oauth-page"),
    "OAuthLoginPage",
  ),
});

const oauthConsentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/consent",
  component: lazyRouteComponent(
    () => import("@/pages/oauth-page"),
    "OAuthConsentPage",
  ),
});

const oauthDeviceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/oauth/device",
  component: lazyRouteComponent(
    () => import("@/pages/oauth-page"),
    "OAuthDevicePage",
  ),
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding",
  validateSearch: parseOnboardingSearch,
  component: OnboardingPage,
});

const githubReturnRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/github-connected",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.error === "string" ? { error: search.error } : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/engineer-onboarding/github-return"),
    "GithubReturnPage",
  ),
});

const onboardingJourneyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding/$journey",
  beforeLoad: ({ params }) => {
    throw redirect({
      to: "/onboarding",
      search: parseOnboardingSearch({ journey: params.journey }),
    });
  },
});

const apiKeysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/api-keys",
  component: ApiKeysPage,
});

const modelsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/models",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(search.welcome === true || search.welcome === "true"
      ? { welcome: true }
      : {}),
  }),
  component: ModelsPage,
});

const playgroundRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/playground",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.model === "string" && search.model
      ? { model: search.model }
      : {}),
    ...(typeof search.task === "string" && search.task
      ? { task: search.task }
      : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/playground-page"),
    "PlaygroundPage",
  ),
});

const tasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks",
  component: lazyRouteComponent(
    () => import("@/pages/tasks-page"),
    "TasksPage",
  ),
});

const taskRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks/$taskId",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.traceId === "string" && search.traceId
      ? { traceId: search.traceId }
      : {}),
  }),
  component: lazyRouteComponent(() => import("@/pages/task-page"), "TaskPage"),
});

const reportSearch = (search: Record<string, unknown>) => ({
  ...(typeof search.eval === "string" && search.eval
    ? { eval: search.eval }
    : {}),
  ...(typeof search.case === "string" && search.case
    ? { case: search.case }
    : {}),
});

const versionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks/$taskId/versions/$versionId",
  validateSearch: reportSearch,
  component: lazyRouteComponent(
    () => import("@/pages/version-page"),
    "VersionPage",
  ),
});

const sharedReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/share/$versionId/$signature",
  validateSearch: reportSearch,
  component: lazyRouteComponent(
    () => import("@/pages/shared-report-page"),
    "SharedReportPage",
  ),
});

// Pathless parent of the training pages: with the flag off they never mount.
const trainingRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "_training",
  component: () => (
    <TrainingGate>
      <Outlet />
    </TrainingGate>
  ),
});

const trainingIndexRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training",
  beforeLoad: () => {
    throw redirect({ to: "/training/runs" });
  },
});

const trainingRunsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/runs",
  validateSearch: parseRunsSearch,
  component: lazyRouteComponent(
    () => import("@/pages/training/runs-page"),
    "RunsPage",
  ),
});

const trainingNewRunRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/runs/new",
  validateSearch: parseNewRunSearch,
  component: lazyRouteComponent(
    () => import("@/pages/training/new-run-page"),
    "NewRunPage",
  ),
});

const trainingRunRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/runs/$runId",
  component: lazyRouteComponent(
    () => import("@/pages/training/run-page"),
    "RunPage",
  ),
});

const trainingTrainersRedirectRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/trainers",
  beforeLoad: () => {
    throw redirect({
      to: "/training/runs",
      search: { kind: "interactive" },
    });
  },
});

const trainingTrainerRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/trainers/$trainerId",
  component: lazyRouteComponent(
    () => import("@/pages/training/trainer-page"),
    "TrainerPage",
  ),
});

const trainingEnvironmentsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/environments",
  component: lazyRouteComponent(
    () => import("@/pages/training/environments-page"),
    "EnvironmentsPage",
  ),
});

const trainingEnvironmentRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/environments/$name",
  component: lazyRouteComponent(
    () => import("@/pages/training/environment-page"),
    "EnvironmentPage",
  ),
});

const trainingArtifactsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/artifacts",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.checkpoint === "string" && search.checkpoint
      ? { checkpoint: search.checkpoint }
      : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/training/artifacts-page"),
    "ArtifactsPage",
  ),
});

const trainingArtifactRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/artifacts/$artifactId",
  component: lazyRouteComponent(
    () => import("@/pages/training/artifact-page"),
    "ArtifactPage",
  ),
});

const trainingPlaygroundRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/playground",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.checkpoint === "string" && search.checkpoint
      ? { checkpoint: search.checkpoint }
      : {}),
    ...(typeof search.artifact === "string" && search.artifact
      ? { artifact: search.artifact }
      : {}),
    ...(typeof search.model === "string" && search.model
      ? { model: search.model }
      : {}),
    ...(search.compare === true ||
    search.compare === "true" ||
    search.compare === "1"
      ? { compare: true }
      : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/training/training-playground-page"),
    "TrainingPlaygroundPage",
  ),
});

const trainingSettingsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/settings",
  beforeLoad: () => {
    throw redirect({ to: "/settings/workspace/integrations" });
  },
});

const trainingDatasetsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/datasets",
  component: lazyRouteComponent(
    () => import("@/pages/training/datasets-page"),
    "DatasetsPage",
  ),
});

const DATASET_TABS = ["records", "versions", "sources", "imports"] as const;

const trainingDatasetRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/datasets/$datasetName",
  validateSearch: (search: Record<string, unknown>) => {
    const tab = DATASET_TABS.find((value) => value === search.tab);
    const version = Number(search.version);

    return {
      ...(tab ? { tab } : {}),
      ...(Number.isInteger(version) && version > 0 ? { version } : {}),
    };
  },
  component: lazyRouteComponent(
    () => import("@/pages/training/dataset-page"),
    "DatasetPage",
  ),
});

const trainingEvalsRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/evals",
  component: lazyRouteComponent(
    () => import("@/pages/training/evals-page"),
    "EvalsPage",
  ),
});

const trainingEvalRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/evals/$evalId",
  component: lazyRouteComponent(
    () => import("@/pages/training/eval-page"),
    "EvalPage",
  ),
});

const trainingUsageRoute = createRoute({
  getParentRoute: () => trainingRoute,
  path: "/training/usage",
  beforeLoad: () => {
    throw redirect({ to: "/usage", search: { tab: "training" } });
  },
});

const billingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/billing",
  component: BillingPage,
});

const usageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/usage",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(search.tab === "inference" || search.tab === "training"
      ? { tab: search.tab }
      : {}),
  }),
  component: lazyRouteComponent(
    () => import("@/pages/usage-page"),
    "UsagePage",
  ),
});

const logsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/logs",
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.apiKeyId === "string"
      ? { apiKeyId: search.apiKeyId }
      : {}),
  }),
  component: lazyRouteComponent(() => import("@/pages/logs-page"), "LogsPage"),
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: lazyRouteComponent(
    () => import("@/pages/settings/settings-layout"),
    "SettingsLayout",
  ),
});

const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/settings/workspace" });
  },
});

const workspaceSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "workspace",
  component: lazyRouteComponent(
    () => import("@/pages/settings/workspace-settings-page"),
    "WorkspaceSettingsPage",
  ),
});

const workspacePrivacySettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "workspace/privacy",
  component: lazyRouteComponent(
    () => import("@/pages/settings/workspace-privacy-settings-page"),
    "WorkspacePrivacySettingsPage",
  ),
});

const workspaceIntegrationsSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "workspace/integrations",
  component: lazyRouteComponent(
    () => import("@/pages/settings/integrations-settings-page"),
    "IntegrationsSettingsPage",
  ),
});

const organizationSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "organization",
  component: lazyRouteComponent(
    () => import("@/pages/settings/organization-settings-page"),
    "OrganizationSettingsPage",
  ),
});

const membersSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "members",
  component: lazyRouteComponent(
    () => import("@/pages/settings/members-settings-page"),
    "MembersSettingsPage",
  ),
});

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: lazyRouteComponent(
    () => import("@/pages/admin-page"),
    "AdminPage",
  ),
});

const adminOrganizationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/organizations/$organizationId",
  component: lazyRouteComponent(
    () => import("@/pages/admin-organization-page"),
    "AdminOrganizationPage",
  ),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  adminRoute,
  adminOrganizationRoute,
  loginRoute,
  invitationAcceptRoute,
  oauthLoginRoute,
  oauthConsentRoute,
  oauthDeviceRoute,
  onboardingRoute,
  githubReturnRoute,
  onboardingJourneyRoute,
  apiKeysRoute,
  modelsRoute,
  playgroundRoute,
  tasksRoute,
  taskRoute,
  versionRoute,
  sharedReportRoute,
  trainingRoute.addChildren([
    trainingIndexRoute,
    trainingDatasetsRoute,
    trainingDatasetRoute,
    trainingEnvironmentsRoute,
    trainingEnvironmentRoute,
    trainingRunsRoute,
    trainingNewRunRoute,
    trainingRunRoute,
    trainingTrainersRedirectRoute,
    trainingTrainerRoute,
    trainingEvalsRoute,
    trainingEvalRoute,
    trainingArtifactsRoute,
    trainingArtifactRoute,
    trainingPlaygroundRoute,
    trainingUsageRoute,
    trainingSettingsRoute,
  ]),
  billingRoute,
  usageRoute,
  logsRoute,
  settingsRoute.addChildren([
    settingsIndexRoute,
    workspaceSettingsRoute,
    workspacePrivacySettingsRoute,
    workspaceIntegrationsSettingsRoute,
    organizationSettingsRoute,
    membersSettingsRoute,
  ]),
]);

export const createConsoleRouter = (history?: RouterHistory) =>
  createRouter({ routeTree, ...(history ? { history } : {}) });

export const router = createConsoleRouter();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
