import { createHash, randomBytes } from "node:crypto";

import {
  createOAuthDeviceService,
  createOrganizationService,
  createWorkspaceApiKeyService,
  type ControlDatabase,
} from "@gradiated/control";
import { expect } from "vitest";

import {
  createTestDatabase,
  type TestDatabase,
} from "../../../../packages/control/test/support/postgres.js";
import { builtInOAuthClients } from "../../src/auth/oauth.js";
import type { ServiceAccountConfiguration } from "../../src/auth/service-accounts.js";
import { createAuthService } from "../../src/auth/service.js";
import type { AuthService } from "../../src/types.js";
import { createTestApp } from "../support.js";

export const baseUrl = "https://api.gradiated.test";
export const consoleUrl = "https://console.gradiated.test";
export const mcpResource = "https://mcp.gradiated.test/mcp";
export const trainingResource = baseUrl;
export const redirectUri = "http://127.0.0.1:43123/callback";

const sessionCookie = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .join("; ");

export const redirectLocation = async (response: Response) => {
  const location =
    response.headers.get("location") ??
    ((await response.json()) as { url?: string; redirect_uri?: string }).url ??
    "";

  return new URL(location);
};

export const pkcePair = () => {
  const verifier = randomBytes(32).toString("base64url");

  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
};

export interface SignedInUser {
  cookie: string;
  userId: string;
  organizationId: string;
  workspaceId: string;
  role: string;
}

export const authSecret = "local-only-not-secret-change-in-production-0001";

export const createOAuthHarness = async (
  options: {
    serviceAccounts?: ServiceAccountConfiguration;
    serviceAccountFetch?: typeof fetch;
  } = {},
) => {
  const testDatabase: TestDatabase = await createTestDatabase();
  const clock = { now: new Date() };
  let otpCode = "";

  const db = testDatabase.database as unknown as ControlDatabase;
  const organizations = createOrganizationService(db);
  const workspaces = createWorkspaceApiKeyService(db);
  const oauthDevice = createOAuthDeviceService(db, { now: () => clock.now });
  const createAuth = (legacyTokenIssuance: boolean): AuthService =>
    createAuthService(db, {
      baseUrl,
      oauth: {
        consoleUrl,
        mcpResource,
        trainingResource: baseUrl,
        legacyTokenIssuance,
      },
      oauthDevice,
      ...options,
      describeMember: (userId, workspaceId) =>
        workspaces.describeTrainingMember(userId, workspaceId),
      secret: authSecret,
      trustedOrigins: [baseUrl, consoleUrl],
      onUserCreated: async (created) => {
        await organizations.ensureForNewUser(created);
      },
      sendMagicLink: async () => undefined,
      sendOtp: async (message) => {
        otpCode = message.code;
      },
    });
  const createApp = (auth: AuthService) =>
    createTestApp({
      auth,
      consoleUrl,
      oauthResources: auth.resources,
      services: { organizations, workspaces, oauthDevice },
    });

  const auth = createAuth(false);
  const app = createApp(auth);
  const legacyApp = createApp(createAuth(true));
  await oauthDevice.ensureBuiltInClients(builtInOAuthClients(auth.resources));

  const request = (path: string, init?: RequestInit) =>
    app.request(`${baseUrl}${path}`, init);

  const signInNewUser = async (email: string): Promise<SignedInUser> => {
    const send = await request("/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: consoleUrl },
      body: JSON.stringify({ email, type: "sign-in" }),
    });
    expect(send.status).toBe(200);

    const signIn = await request("/api/auth/sign-in/email-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: consoleUrl },
      body: JSON.stringify({ email, otp: otpCode, name: "OAuth User" }),
    });
    expect(signIn.status).toBe(200);
    const cookie = sessionCookie(signIn);

    const me = await request("/api/v1/me", { headers: { Cookie: cookie } });
    expect(me.status).toBe(200);
    const body = (await me.json()) as {
      id: string;
      organizations: {
        id: string;
        default_workspace_id: string;
        role: string;
      }[];
    };
    const organization = body.organizations[0]!;

    return {
      cookie,
      userId: body.id,
      organizationId: organization.id,
      workspaceId: organization.default_workspace_id,
      role: organization.role,
    };
  };

  const fetchJwks = async () => {
    const response = await request("/api/auth/jwks");
    expect(response.status).toBe(200);

    return (await response.json()) as { keys: Record<string, unknown>[] };
  };

  return {
    app,
    auth,
    clock,
    db,
    organizations,
    workspaces,
    oauthDevice,
    request,
    legacyRequest: (path: string, init?: RequestInit) =>
      legacyApp.request(`${baseUrl}${path}`, init),
    signInNewUser,
    fetchJwks,
    pool: testDatabase.pool,
    dispose: () => testDatabase.dispose(),
  };
};

export type OAuthHarness = Awaited<ReturnType<typeof createOAuthHarness>>;
