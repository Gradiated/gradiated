import { describe, expect, it } from "vitest";

import { isOAuthNext, parseLoginSearch } from "@/lib/login-search";
import {
  authorizeUrl,
  formatDeviceUserCode,
  isOAuthPath,
  normalizeDeviceUserCode,
  OAUTH_SCOPE_DESCRIPTIONS,
  oauthPostAuthDestination,
  organizationLabel,
} from "@/lib/oauth";

const API = "https://api.gradiated.com";

describe("authorizeUrl", () => {
  it("restarts the original authorization without the console's signature", () => {
    const url = new URL(
      authorizeUrl(
        "?response_type=code&client_id=abc&scope=mcp+offline_access&prompt=login+consent&exp=1&sig=s&ba_iat=2&ba_param=client_id",
        API,
      ),
    );

    expect(url.pathname).toBe("/api/auth/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "abc",
      scope: "mcp offline_access",
      prompt: "consent",
    });
  });

  it("drops a prompt that only asked to sign in", () => {
    const url = new URL(authorizeUrl("?client_id=abc&prompt=login", API));

    expect(url.searchParams.has("prompt")).toBe(false);
  });
});

describe("parseLoginSearch", () => {
  it.each([
    ["/oauth/login?client_id=abc", { next: "/oauth/login?client_id=abc" }],
    ["/oauth/consent", { next: "/oauth/consent" }],
    [
      "/oauth/device?user_code=BCDF-GHJK",
      { next: "/oauth/device?user_code=BCDF-GHJK" },
    ],
    ["/playground?model=m&task=t#x", { next: "/playground?model=m&task=t#x" }],
    ["https://evil.example/oauth/login", {}],
    ["//evil.example/oauth/login", {}],
    ["/\\evil.example", {}],
    ["api-keys", {}],
    ["/login?next=/api-keys", {}],
    ["/onboarding", {}],
    ["//[", {}],
    ["//console.invalid/tasks", {}],
    ["///console.invalid/tasks", {}],
    ["/\t/console.invalid/tasks", {}],
  ])("accepts only a console page as next: %s", (next, expected) => {
    expect(parseLoginSearch({ next })).toEqual(expected);
  });
});

describe("organizationLabel", () => {
  const organizations = [
    { name: "Acme", slug: "acme" },
    { name: "Acme", slug: "acme-labs" },
    { name: "Globex", slug: "globex" },
  ];

  it("adds the slug only to names that are shared", () => {
    expect(
      organizations.map((organization) =>
        organizationLabel(organization, organizations),
      ),
    ).toEqual(["Acme (acme)", "Acme (acme-labs)", "Globex"]);
  });
});

describe("OAuth device helpers", () => {
  it("treats /oauth/device as an OAuth path for login redirection", () => {
    expect(isOAuthPath("/oauth/device")).toBe(true);
    expect(isOAuthPath("/oauth/device?user_code=BCDF-GHJK")).toBe(true);
    expect(isOAuthNext({ next: "/oauth/device?user_code=BCDF-GHJK" })).toBe(
      true,
    );
    expect(isOAuthPath("/oauth/unknown")).toBe(false);
  });

  it("describes training, mcp, and offline_access scopes", () => {
    expect(OAUTH_SCOPE_DESCRIPTIONS.mcp).toBeTruthy();
    expect(OAUTH_SCOPE_DESCRIPTIONS.training).toBeTruthy();
    expect(OAUTH_SCOPE_DESCRIPTIONS.offline_access).toBeTruthy();
  });

  it("normalizes and formats user codes into XXXX-XXXX", () => {
    expect(normalizeDeviceUserCode("bcdf - ghjk")).toBe("BCDFGHJK");
    expect(formatDeviceUserCode("bcdfghjk")).toBe("BCDF-GHJK");
    expect(formatDeviceUserCode("bcdf-ghjk-extra")).toBe("BCDF-GHJK");
    expect(formatDeviceUserCode("bcd")).toBe("BCD");
  });

  it("picks the post-auth console destination from requested scopes, training availability, and quickstart state", () => {
    expect(
      oauthPostAuthDestination(["training", "offline_access"], true, true),
    ).toBe("/training/runs");
    expect(
      oauthPostAuthDestination(["training", "offline_access"], true, false),
    ).toBe("/quickstart");
    expect(
      oauthPostAuthDestination(["training", "offline_access"], false, false),
    ).toBe("/");
    expect(
      oauthPostAuthDestination(["mcp", "offline_access"], true, false),
    ).toBe("/");
  });
});
