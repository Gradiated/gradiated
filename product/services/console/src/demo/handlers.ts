import { http, HttpResponse } from "msw";

import type { components } from "@/api/schema";
import { DEMO_SERVER, demoState, patchState } from "@/demo/state";
import { gradHandlers } from "@/stories/grad-handlers";
import {
  acmeAdmin,
  oauthConsentHandlers,
  onboardingCompanyUser,
  task,
} from "@/stories/handlers";
import {
  GRAD,
  wire,
  yodaDataset,
  yodaRun,
  yodaTask,
} from "@/stories/quickstart-fixtures";

type CurrentUser = components["schemas"]["CurrentUser"];

const currentUser = (): CurrentUser => {
  const state = demoState();

  if (!state.onboarded) return onboardingCompanyUser;

  return {
    ...acmeAdmin,
    organizations: acmeAdmin.organizations.map((organization, index) =>
      index === 0
        ? {
            ...organization,
            name: state.organizationName ?? organization.name,
            slug: state.organizationSlug ?? organization.slug,
          }
        : organization,
    ),
  };
};

const session = () => {
  const user = currentUser();

  return {
    session: {
      id: "demo-session",
      userId: user.id,
      expiresAt: "2027-01-01T00:00:00Z",
    },
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: true,
    },
  };
};

const signIn = async () => {
  await patchState({ signedIn: true });

  return "/onboarding";
};

const demoHandlers = [
  http.get("/api/auth/get-session", () =>
    HttpResponse.json(demoState().signedIn ? session() : null),
  ),
  http.get("/api/v1/me", () =>
    demoState().signedIn
      ? HttpResponse.json(currentUser())
      : HttpResponse.json({ error: "unauthorized" }, { status: 401 }),
  ),
  http.post("/api/auth/sign-in/magic-link", () =>
    HttpResponse.json({ status: true }),
  ),
  http.get("/api/auth/test/magic-link", async () =>
    HttpResponse.json({ url: await signIn() }),
  ),
  http.post("/api/auth/sign-in/social", async () =>
    HttpResponse.json({ url: await signIn(), redirect: true }),
  ),
  http.post("/api/auth/sign-out", async () => {
    await patchState({ signedIn: false });

    return HttpResponse.json({ success: true });
  }),
  http.patch("/api/v1/organizations/:organizationId", async ({ request }) => {
    const patch = (await request.json()) as {
      name?: string;
      slug?: string;
    };

    await patchState({
      onboarded: true,
      organizationName: patch.name ?? null,
      organizationSlug: patch.slug ?? null,
    });

    return HttpResponse.json(currentUser().organizations[0]);
  }),
  http.get("/api/auth/oauth2/public-client", () =>
    HttpResponse.json({ client_name: "grad CLI" }),
  ),
  http.put(
    "/api/v1/me/oauth-workspace",
    () => new HttpResponse(null, { status: 204 }),
  ),
  /* grad login's default: a device code, confirmed on /oauth/device. */
  http.get("/api/v1/me/oauth-device", () =>
    HttpResponse.json({
      client_name: "grad CLI",
      scopes: ["training", "offline_access"],
      resources: [],
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }),
  ),
  http.post("/api/v1/me/oauth-device", async ({ request }) => {
    const body = (await request.json()) as { accept?: boolean };

    if (body.accept) await patchState({ cliSignedIn: true });

    return HttpResponse.json({ status: body.accept ? "approved" : "denied" });
  }),
  http.post("/api/auth/oauth2/consent", async ({ request }) => {
    const body = (await request.json()) as { accept: boolean };

    if (body.accept) await patchState({ cliSignedIn: true });

    return HttpResponse.json({
      url: `${DEMO_SERVER}/callback${body.accept ? "" : "?denied=1"}`,
    });
  }),
  http.get(`${GRAD}/datasets`, () =>
    wire({ data: demoState().dataset ? [yodaDataset] : [], nextCursor: null }),
  ),
  http.get(`${GRAD}/runs`, () => {
    const { run } = demoState();

    return wire({
      data: run === "none" ? [] : [yodaRun(run)],
      nextCursor: null,
    });
  }),
  http.get("/api/v1/workspaces/:workspaceId/tasks", () =>
    HttpResponse.json({
      data: demoState().deployed ? [{ ...task, ...yodaTask }] : [],
      next_cursor: null,
    }),
  ),
  http.get("/api/v1/workspaces/:workspaceId/tasks/:task", () =>
    HttpResponse.json({ ...task, ...yodaTask }),
  ),
];

export const handlers = [
  ...demoHandlers,
  ...gradHandlers(),
  ...oauthConsentHandlers(acmeAdmin),
];
