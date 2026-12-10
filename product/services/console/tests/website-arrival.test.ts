import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("window", {
  location: { pathname: "/", search: "" },
  localStorage: { getItem: () => null, setItem: () => undefined },
});

const { isWebsiteArrival } = await import("@/lib/website-arrival");

describe("isWebsiteArrival", () => {
  it("is the sign-in opened from the website", () => {
    expect(
      isWebsiteArrival({ pathname: "/login", search: "?from=website" }),
    ).toBe(true);
    expect(
      isWebsiteArrival({
        pathname: "/login",
        search: "?from=x&from=website&journey=post-training",
      }),
    ).toBe(true);
  });

  it("is nothing else", () => {
    expect(
      isWebsiteArrival({ pathname: "/api-keys", search: "?from=website" }),
    ).toBe(false);
    expect(
      isWebsiteArrival({ pathname: "/login", search: "?from=websites" }),
    ).toBe(false);
    expect(isWebsiteArrival({ pathname: "/login", search: "" })).toBe(false);
  });
});
