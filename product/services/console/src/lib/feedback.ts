import { posthog, posthogKey } from "./posthog";

export const FEEDBACK_EMAIL = "team@gradiated.com";
export const MAX_FEEDBACK_LENGTH = 5000;

const LOAD_TIMEOUT_MS = 5000;
const LOAD_POLL_MS = 200;
const LOADING_REASONS: readonly string[] = [
  "remote_config_pending",
  "initializing",
];

export const feedbackMailto = (message: string) =>
  `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent("Feedback on grad")}&body=${encodeURIComponent(message)}`;

// Support loads after the page does, so a send right after load waits for it.
const unavailableReason = async () => {
  const deadline = Date.now() + LOAD_TIMEOUT_MS;

  for (;;) {
    const reason = posthog.conversations.getUnavailableReason();
    const loading = reason !== null && LOADING_REASONS.includes(reason);
    if (!loading || Date.now() >= deadline) return reason;

    await new Promise((resolve) => setTimeout(resolve, LOAD_POLL_MS));
  }
};

export const sendFeedback = async (
  message: string,
  user: { name: string; email: string },
): Promise<string> => {
  if (!posthogKey) throw new Error("no_key");

  const reason = await unavailableReason();
  if (reason) throw new Error(reason);

  // Each submission opens its own ticket instead of extending the last one.
  const sent = await posthog.conversations.sendMessage(
    message,
    { name: user.name, email: user.email },
    true,
  );

  if (!sent) throw new Error("not_loaded");

  return sent.ticket_id;
};
