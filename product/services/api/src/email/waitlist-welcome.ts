import { serviceLog } from "../logging.js";
import {
  createEmailShell,
  emailParagraph,
  escapeHtml,
  type EmailContent,
} from "./layout.js";
import { sendResendEmail, type ResendConfiguration } from "./resend.js";

export interface WaitlistWelcomeMessage {
  email: string;
  fullName?: string | undefined;
}

export type WaitlistWelcomeSender = (
  message: WaitlistWelcomeMessage,
) => Promise<void>;

const title = "You're on the waitlist!";
const body =
  "Thank you for your interest in Gradiated. We'll be in touch with you real soon!";

const greeting = (fullName: string | undefined) => {
  const firstName = fullName?.trim().split(/\s+/)[0];

  return firstName ? `Hey ${firstName}` : "Hey there";
};

export const waitlistWelcomeContent = ({
  fullName,
}: WaitlistWelcomeMessage): EmailContent => {
  const hello = greeting(fullName);

  return {
    html: createEmailShell({
      eyebrow: hello,
      title,
      preheader: body,
      body: emailParagraph(escapeHtml(body), "0"),
    }),
    text: `${hello}\n\n${title}\n\n${body}`,
  };
};

export const createResendWaitlistWelcomeSender =
  (configuration: ResendConfiguration): WaitlistWelcomeSender =>
  (message) =>
    sendResendEmail(configuration, {
      to: message.email,
      subject: "You're on the Gradiated waitlist",
      content: waitlistWelcomeContent(message),
    });

export const createLoggingWaitlistWelcomeSender =
  (): WaitlistWelcomeSender => async () => {
    serviceLog("info", "waitlist_welcome_skipped");
  };
