import { describe, expect, it } from "vitest";

import type { CurrentUser } from "@/api/queries";
import { manageBlockedReason } from "@/lib/roles";

type Organization = CurrentUser["organizations"][number];

const organization = (patch: Partial<Organization>) =>
  ({ role: "admin", status: "active", ...patch }) as Organization;

describe("manageBlockedReason", () => {
  it("is silent for active admins and while the organization loads", () => {
    expect(manageBlockedReason(organization({}))).toBeNull();
    expect(manageBlockedReason(undefined)).toBeNull();
  });

  it("tells members that admins own the settings", () => {
    expect(manageBlockedReason(organization({ role: "member" }))).toMatch(
      /^Only organization admins can change these settings\./,
    );
  });

  it("explains a suspended organization to its admins", () => {
    expect(manageBlockedReason(organization({ status: "suspended" }))).toMatch(
      /suspended/,
    );
  });

  it("puts suspension ahead of the role, since no admin can help", () => {
    expect(
      manageBlockedReason(
        organization({ role: "member", status: "suspended" }),
      ),
    ).toMatch(/suspended/);
  });

  it("names the settings a page covers", () => {
    expect(
      manageBlockedReason(organization({ role: "member" }), "members"),
    ).toMatch(/^Only organization admins can change members\./);
  });
});
