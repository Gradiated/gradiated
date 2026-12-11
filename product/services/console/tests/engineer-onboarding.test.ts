import { describe, expect, it } from "vitest";
import {
  loginSearchFor,
  parseOnboardingSearch,
  signInCallbacks,
} from "@/lib/engineer-onboarding";
import { parseLoginSearch } from "@/lib/login-search";

const origin = "https://console.gradiated.com";

describe("onboarding search and sign-in callbacks", () => {
  it("preserves a valid organization selection and drops invalid IDs", () => {
    const organization = "0198ae59-294a-73a9-9d2f-962449d34226";
    expect(parseOnboardingSearch({ organization })).toEqual({ organization });
    expect(
      parseOnboardingSearch({ organization: "https://example.com" }),
    ).toEqual({});
  });

  it("ignores any journey query parameter and defaults into normal onboarding", () => {
    for (const journey of [
      "post-training",
      "https://evil.example",
      "//evil.example",
      "engineer",
      "post-training?url=evil",
    ]) {
      expect(parseLoginSearch({ journey })).toEqual({});
      expect(parseOnboardingSearch({ journey })).toEqual({});
    }
  });

  it("keeps invitation acceptance ahead of onboarding", () => {
    const invitation = "A".repeat(43);
    const callbacks = signInCallbacks({ invitation }, origin);
    expect(callbacks.callbackURL).toBe(
      `${origin}/invitations/accept?token=${invitation}`,
    );
    expect(callbacks.newUserCallbackURL).toBe(callbacks.callbackURL);
  });

  it("preserves the standard sign-in and signup destinations", () => {
    expect(signInCallbacks({}, origin)).toEqual({
      callbackURL: `${origin}/api-keys`,
      newUserCallbackURL: `${origin}/onboarding`,
      errorCallbackURL: `${origin}/login`,
    });
  });

  it("returns an expired session on onboarding to sign-in", () => {
    expect(
      loginSearchFor({
        pathname: "/onboarding",
        search: { journey: "post-training" },
        href: "/onboarding?journey=post-training",
      }),
    ).toEqual({});
    expect(
      loginSearchFor({
        pathname: "/onboarding",
        search: {},
        href: "/onboarding",
      }),
    ).toEqual({});
  });

  it("returns an expired session to the page it was on", () => {
    expect(
      loginSearchFor({
        pathname: "/playground",
        search: { model: "m" },
        href: "/playground?model=m",
      }),
    ).toEqual({ next: "/playground?model=m" });
    expect(
      loginSearchFor({ pathname: "/login", search: {}, href: "/login" }),
    ).toEqual({});
    for (const href of ["/", "/api-keys"])
      expect(loginSearchFor({ pathname: href, search: {}, href })).toEqual({});
  });

  it("preserves safe onboarding next paths and drops unsafe ones", () => {
    const paperNext =
      "/training/runs/new?paper=dpo&recipe=dpo&model=qwen%2Fqwen3-8b&hf_limit=4000";
    expect(parseOnboardingSearch({ next: paperNext })).toEqual({
      next: paperNext,
    });
    expect(parseOnboardingSearch({ next: "https://evil.example/foo" })).toEqual(
      {},
    );
    expect(parseOnboardingSearch({ next: "/onboarding?next=/foo" })).toEqual(
      {},
    );
    expect(
      loginSearchFor({
        pathname: "/onboarding",
        search: { next: paperNext },
        href: `/onboarding?next=${encodeURIComponent(paperNext)}`,
      }),
    ).toEqual({ next: paperNext });
  });

  it("signs in to the requested page and preserves next through new-account onboarding", () => {
    expect(signInCallbacks({ next: "/tasks/abc?tab=1" }, origin)).toEqual({
      callbackURL: `${origin}/tasks/abc?tab=1`,
      newUserCallbackURL: `${origin}/onboarding?next=%2Ftasks%2Fabc%3Ftab%3D1`,
      errorCallbackURL: `${origin}/login?next=%2Ftasks%2Fabc%3Ftab%3D1`,
    });
  });

  it("sends a new account through onboarding before an OAuth authorization", () => {
    const next = "/oauth/login?client_id=abc";
    expect(signInCallbacks({ next }, origin)).toEqual({
      callbackURL: `${origin}${next}`,
      newUserCallbackURL: `${origin}/onboarding?next=${encodeURIComponent(next)}`,
      errorCallbackURL: `${origin}/login?next=${encodeURIComponent(next)}`,
    });
  });
});
