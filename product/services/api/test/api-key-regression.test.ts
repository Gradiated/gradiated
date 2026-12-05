import { describe, expect, it, vi } from "vitest";

import {
  apiKeyId,
  apiKeySecret,
  createTestApp,
  organizationId,
  user,
  workspaceId,
} from "./support.js";
import { requestRoute, routePath, sessionRoutes } from "./support/routes.js";

// grad_ keys must keep exactly the access they had before access tokens
// (docs/AUTH_TOKENS.md §7). These are main's rules, frozen here on purpose:
// a key acts only under its own workspace, except on these paths.
const DENIED_ON_MAIN =
  /^\/(api-keys|integrations|playground-credentials|training-tokens)(\/|$)/;

// Outside any workspace path, main answers a key on these two routes.
const CREDENTIAL_ROUTES: Record<string, number> = {
  "GET /api/v1/credentials/current": 200,
  "POST /api/v1/credentials/current/inference-keys": 403,
};

const allowedOnMain = (path: string) => {
  const prefix = `/api/v1/workspaces/${workspaceId}`;
  if (path === prefix || path === `${prefix}/`) return false;
  if (!path.startsWith(`${prefix}/`)) return false;

  return !DENIED_ON_MAIN.test(path.slice(prefix.length));
};

const owner = {
  credential: "api_key" as const,
  credentialId: apiKeyId,
  organizationId,
  workspaceId,
  user,
};

const appWithKey = () =>
  createTestApp({
    services: {
      workspaces: {
        authenticateCredential: vi.fn(async (secret: string) =>
          secret === apiKeySecret ? owner : undefined,
        ),
        describeCredential: vi.fn(async (secret: string) =>
          secret === apiKeySecret
            ? {
                ...owner,
                workspaceName: "Default",
                organizationName: "Acme",
                organizationSlug: "acme",
              }
            : undefined,
        ),
      },
    },
  });

describe("grad_ API keys on every route", () => {
  const cases = sessionRoutes
    .filter((route) => !(route in CREDENTIAL_ROUTES))
    .map((route) => ({ route, allowed: allowedOnMain(routePath(route)) }));

  it.each(Object.entries(CREDENTIAL_ROUTES))(
    "%s answers a key with %i",
    async (route, status) => {
      for (const headers of [
        { Authorization: `Bearer ${apiKeySecret}` },
        { "x-api-key": apiKeySecret },
      ])
        expect((await requestRoute(route, headers, appWithKey())).status).toBe(
          status,
        );
    },
  );

  it("covers the workspace routes a key can use", () => {
    expect(cases.filter(({ allowed }) => allowed).length).toBeGreaterThan(20);
  });

  it.each(cases)(
    "$route: allowed=$allowed through Authorization and x-api-key",
    async ({ route, allowed }) => {
      for (const headers of [
        { Authorization: `Bearer ${apiKeySecret}` },
        { "x-api-key": apiKeySecret },
      ]) {
        const response = await requestRoute(route, headers, appWithKey());

        if (allowed) expect(response.status, route).not.toBe(401);
        else expect(response.status, route).toBe(401);
      }
    },
  );

  it.each(sessionRoutes.filter((route) => allowedOnMain(routePath(route))))(
    "%s: an unknown, revoked or malformed key is refused",
    async (route) => {
      for (const secret of [`grad_${"b".repeat(43)}`, "grad_", "grad"]) {
        const response = await requestRoute(
          route,
          { Authorization: `Bearer ${secret}` },
          appWithKey(),
        );

        expect(response.status, `${route} ${secret}`).toBe(401);
      }
    },
  );
});
