import type { ConversationsUnavailableReason } from "posthog-js";

import { posthog, posthogKey } from "./posthog";

export const FEEDBACK_EMAIL = "team@gradiated.com";
export const MAX_FEEDBACK_LENGTH = 5000;
// The request cannot be cancelled, so a timed-out send may still arrive.
export const FEEDBACK_UNCONFIRMED = "timeout";

const LOAD_TIMEOUT_MS = 5000;
const LOAD_POLL_MS = 200;
const SEND_TIMEOUT_MS = 15_000;
// Mail clients drop or cut a mailto past roughly 2,000 characters.
const MAILTO_BODY_LIMIT = 1500;
const LOADING_REASONS: readonly ConversationsUnavailableReason[] = [
  "remote_config_pending",
  "initializing",
];

const mailtoBody = (message: string) => {
  const whole = encodeURIComponent(message);
  if (whole.length <= MAILTO_BODY_LIMIT) return whole;

  let body = "";

  for (const character of message) {
    const next = encodeURIComponent(character);
    if (body.length + next.length > MAILTO_BODY_LIMIT) break;

    body += next;
  }

  return `${body}${encodeURIComponent("…")}`;
};

export const feedbackMailto = (message: string) =>
  `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent("Feedback on grad")}&body=${mailtoBody(message)}`;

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

const withTimeout = <Result>(work: () => Promise<Result>) =>
  new Promise<Result>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(FEEDBACK_UNCONFIRMED)),
      SEND_TIMEOUT_MS,
    );

    void Promise.resolve()
      .then(work)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });

export const sendFeedback = async (
  message: string,
  user: { name: string; email: string },
): Promise<string> => {
  if (!posthogKey) throw new Error("no_key");

  const reason = await unavailableReason();
  if (reason) throw new Error(reason);

  // Each submission opens its own ticket instead of extending the last one.
  const sent = await withTimeout(() =>
    posthog.conversations.sendMessage(
      message,
      { name: user.name, email: user.email },
      true,
    ),
  );

  if (!sent) throw new Error("not_loaded");

  return sent.ticket_id;
};
