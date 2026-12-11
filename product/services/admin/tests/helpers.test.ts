import { describe, expect, it } from "vitest";

import { consoleDestinationUrl, resolveAdminConfig } from "@/config";
import { parseEmails } from "@/lib/emails";
import { errorMessage, httpStatus, isClientError } from "@/lib/errors";
import { organizationSlugError, slugFromName } from "@/lib/model-name";

describe("admin runtime config", () => {
  it("prefers runtime config over build-time env and trims trailing slashes", () => {
    expect(
      resolveAdminConfig(
        {
          apiUrl: "https://api.gradiated.com/",
          consoleUrl: "https://console.gradiated.com///",
        },
        {
          VITE_API_URL: "http://127.0.0.1:3001",
          VITE_CONSOLE_URL: "http://localhost:3000",
        },
      ),
    ).toEqual({
      apiUrl: "https://api.gradiated.com",
      consoleUrl: "https://console.gradiated.com",
    });
  });

  it("builds console destination URLs cleanly", () => {
    expect(
      consoleDestinationUrl("/api-keys", "https://console.gradiated.com/"),
    ).toBe("https://console.gradiated.com/api-keys");
    expect(consoleDestinationUrl("api-keys", "http://localhost:3000")).toBe(
      "http://localhost:3000/api-keys",
    );
  });
});

describe("admin helpers", () => {
  it("parses deduplicated valid and invalid email lists", () => {
    expect(
      parseEmails("Alice@Acme.com, bob@acme.com; alice@acme.com\nnot-an-email"),
    ).toEqual({
      emails: ["alice@acme.com", "bob@acme.com"],
      invalid: ["not-an-email"],
    });
  });

  it("derives and validates organization slugs", () => {
    expect(slugFromName("Acme Corp!")).toBe("acme-corp");
    expect(organizationSlugError("acme-corp")).toBeNull();
    expect(organizationSlugError("a")).not.toBeNull();
    expect(organizationSlugError("")).toBe("Enter a slug.");
  });

  it("extracts HTTP status and error messages", () => {
    expect(httpStatus({ status: 403 })).toBe(403);
    expect(isClientError({ status: 403 })).toBe(true);
    expect(isClientError({ status: 503 })).toBe(false);
    expect(errorMessage(new Error("Denied"), "Fallback")).toBe("Denied");
    expect(errorMessage("unknown", "Fallback")).toBe("Fallback");
  });
});
