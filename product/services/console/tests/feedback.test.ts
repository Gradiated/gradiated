import { afterEach, describe, expect, it, vi } from "vitest";

const conversations = {
  getUnavailableReason: vi.fn<() => string | null>(() => null),
  sendMessage: vi.fn(),
};

vi.mock("posthog-js", () => ({
  default: { init: vi.fn(), conversations },
}));

const USER = { name: "Ada Lovelace", email: "ada@example.com" };

const load = async (key: string) => {
  vi.resetModules();
  vi.stubEnv("VITE_POSTHOG_KEY", key);

  return import("@/lib/feedback");
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  conversations.getUnavailableReason.mockReturnValue(null);
});

describe("sendFeedback", () => {
  it("opens a new support ticket for the signed-in user", async () => {
    conversations.sendMessage.mockResolvedValue({ ticket_id: "ticket-1" });
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Love the run page", USER)).resolves.toBe(
      "ticket-1",
    );
    expect(conversations.sendMessage).toHaveBeenCalledWith(
      "Love the run page",
      USER,
      true,
    );
  });

  it("fails when analytics has no key", async () => {
    const { sendFeedback } = await load("");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow("no_key");
    expect(conversations.sendMessage).not.toHaveBeenCalled();
  });

  it("fails with the SDK's reason when support is unavailable", async () => {
    conversations.getUnavailableReason.mockReturnValue("disabled_in_project");
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow(
      "disabled_in_project",
    );
    expect(conversations.sendMessage).not.toHaveBeenCalled();
  });

  it("waits for support to finish loading", async () => {
    vi.useFakeTimers();
    conversations.getUnavailableReason
      .mockReturnValueOnce("remote_config_pending")
      .mockReturnValueOnce("initializing")
      .mockReturnValue(null);
    conversations.sendMessage.mockResolvedValue({ ticket_id: "ticket-2" });
    const { sendFeedback } = await load("phc_test");

    const sent = sendFeedback("Hello", USER);
    await vi.advanceTimersByTimeAsync(1000);

    await expect(sent).resolves.toBe("ticket-2");
  });

  it("gives up when support never loads", async () => {
    vi.useFakeTimers();
    conversations.getUnavailableReason.mockReturnValue("initializing");
    const { sendFeedback } = await load("phc_test");

    const sent = sendFeedback("Hello", USER);
    const failed = expect(sent).rejects.toThrow("initializing");
    await vi.advanceTimersByTimeAsync(6000);

    await failed;
    expect(conversations.sendMessage).not.toHaveBeenCalled();
  });

  it("gives up on a send that never settles", async () => {
    vi.useFakeTimers();
    conversations.sendMessage.mockReturnValue(new Promise(() => undefined));
    const { sendFeedback } = await load("phc_test");

    const failed = expect(sendFeedback("Hello", USER)).rejects.toThrow(
      "timeout",
    );
    await vi.advanceTimersByTimeAsync(15_000);

    await failed;
  });

  it("leaves no pending timeout when the SDK throws", async () => {
    vi.useFakeTimers();
    conversations.sendMessage.mockImplementation(() => {
      throw new Error("broken");
    });
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow("broken");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails when the SDK drops the message", async () => {
    conversations.sendMessage.mockResolvedValue(null);
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow("not_loaded");
  });
});

describe("feedbackMailto", () => {
  it("cuts a long message to a length mail clients accept", async () => {
    const { feedbackMailto } = await load("phc_test");

    const link = feedbackMailto("é".repeat(5000));

    expect(link.length).toBeLessThan(1700);
    expect(link.endsWith(encodeURIComponent("é…"))).toBe(true);
    expect(() => decodeURIComponent(link)).not.toThrow();
  });

  it("carries the typed message as the email body", async () => {
    const { feedbackMailto } = await load("phc_test");

    expect(feedbackMailto("Runs & evals?")).toBe(
      "mailto:team@gradiated.com?subject=Feedback%20on%20grad&body=Runs%20%26%20evals%3F",
    );
  });
});
