import { describe, expect, it } from "vitest";

import { EmailDeliveryError } from "../src/email/resend.js";
import {
  createResendWaitlistWelcomeSender,
  waitlistWelcomeContent,
} from "../src/email/waitlist-welcome.js";

const captureRequests = () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init: init ?? {} });

    return new Response(JSON.stringify({ id: "email-id" }), { status: 200 });
  };

  return { requests, fetch };
};

const configuration = {
  apiKey: "test-key",
  from: "Gradiated <hello@mail.gradiated.com>",
};

describe("waitlist welcome email", () => {
  it("greets the person by first name through Resend with a plain-text fallback", async () => {
    const { requests, fetch } = captureRequests();

    await createResendWaitlistWelcomeSender({ ...configuration, fetch })({
      email: "founder@example.com",
      fullName: "  Ada   Lovelace ",
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "https://api.resend.com/emails",
      init: {
        method: "POST",
        headers: { Authorization: "Bearer test-key" },
      },
    });

    const body = JSON.parse(String(requests[0]?.init.body));

    expect(body).toMatchObject({
      from: configuration.from,
      to: ["founder@example.com"],
      subject: "You're on the Gradiated waitlist",
    });
    expect(body.text).toMatch(
      /^Hey Ada\n\nYou’re on the waitlist!\n\nThanks for your interest/,
    );
    expect(body.text).toContain("Library (https://gradiated.com/library/)");
    expect(body.html).not.toContain("sand-to-thought");
    expect(body.text).toMatch(/Best,\nJames$/);
    expect(body.html).toContain(">Hey Ada</p>");
    expect(body.html).toContain('href="https://gradiated.com/library/"');
    expect(body.html).toContain("gradiated-wordmark-logo-dark.png");
    expect(body.html).toContain("gradiated-wordmark-logo-light.png");
    expect(body.html).toContain("prefers-color-scheme: dark");
    expect(body.html).toContain(
      "[data-ogsc] .logo-light { display: none !important; }",
    );
    expect(body.html).not.toContain("console");
  });

  it("says hey there without a name and escapes a hostile one", () => {
    expect(waitlistWelcomeContent({ email: "a@example.com" }).text).toMatch(
      /^Hey there\n/,
    );

    const hostile = waitlistWelcomeContent({
      email: "a@example.com",
      fullName: "<script>alert(1)</script> Smith",
    });

    expect(hostile.html).not.toContain("<script>");
    expect(hostile.html).toContain("Hey &lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("reports a provider failure with a bounded code only", async () => {
    const rejection = await createResendWaitlistWelcomeSender({
      ...configuration,
      fetch: async () =>
        new Response("private-provider-content", { status: 500 }),
    })({ email: "founder@example.com" }).catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(EmailDeliveryError);
    expect(rejection).toMatchObject({
      code: "500",
      message: expect.not.stringMatching(
        /test-key|founder@example\.com|private/,
      ),
    });
  });
});
