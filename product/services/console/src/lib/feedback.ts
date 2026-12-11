import { posthog, posthogKey } from "./posthog";

export const FEEDBACK_EMAIL = "team@gradiated.com";
export const MAX_FEEDBACK_LENGTH = 5000;

export const sendFeedback = async (
  message: string,
  user?: { name: string; email: string },
): Promise<string> => {
  if (!posthogKey) throw new Error("no_key");

  if (!posthog.conversations.isAvailable()) {
    throw new Error(posthog.conversations.getUnavailableReason() ?? "unknown");
  }

  // Each submission opens its own ticket instead of extending the last one.
  const sent = await posthog.conversations.sendMessage(
    message,
    user ? { name: user.name, email: user.email } : undefined,
    true,
  );

  if (!sent) throw new Error("not_loaded");

  return sent.ticket_id;
};
