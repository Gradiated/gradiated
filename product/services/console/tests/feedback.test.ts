import { afterEach, describe, expect, it, vi } from "vitest";

const conversations = {
  isAvailable: vi.fn(() => true),
  getUnavailableReason: vi.fn(() => "disabled_in_project"),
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
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  conversations.isAvailable.mockReturnValue(true);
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

    await expect(sendFeedback("Hello", USER)).rejects.toThrow();
    expect(conversations.sendMessage).not.toHaveBeenCalled();
  });

  it("fails with the SDK's reason when support is unavailable", async () => {
    conversations.isAvailable.mockReturnValue(false);
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow(
      "disabled_in_project",
    );
    expect(conversations.sendMessage).not.toHaveBeenCalled();
  });

  it("fails when the SDK drops the message", async () => {
    conversations.sendMessage.mockResolvedValue(null);
    const { sendFeedback } = await load("phc_test");

    await expect(sendFeedback("Hello", USER)).rejects.toThrow();
  });
});
