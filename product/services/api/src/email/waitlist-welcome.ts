import { serviceLog } from "../logging.js";
import { escapeHtml, type EmailContent } from "./layout.js";
import { sendResendEmail, type ResendConfiguration } from "./resend.js";

export interface WaitlistWelcomeMessage {
  email: string;
  fullName?: string | undefined;
}

export type WaitlistWelcomeSender = (
  message: WaitlistWelcomeMessage,
) => Promise<void>;

const libraryUrl = "https://gradiated.com/library/";
const logo = (tone: "dark" | "light") =>
  `https://gradiated.com/brand/png/gradiated-wordmark-logo-${tone}.png`;

const greeting = (fullName: string | undefined) => {
  const firstName = fullName?.trim().split(/\s+/)[0];

  return firstName ? `Hey ${firstName}` : "Hey there";
};

const paragraph = (html: string, margin = "0 0 24px") =>
  `<p class="ink" style="margin:${margin};max-width:412px;font-family:Helvetica,Arial,sans-serif;font-size:23px;line-height:36px;color:#000000;">${html}</p>`;

const link = (url: string, label: string) =>
  `<a class="ink" href="${url}" style="color:#000000;text-decoration:underline;">${label}</a>`;

export const waitlistWelcomeContent = ({
  fullName,
}: WaitlistWelcomeMessage): EmailContent => {
  const hello = greeting(fullName);
  const preheader =
    "Thanks for your interest in Gradiated. We’ll be in touch with you soon.";

  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta name="supported-color-schemes" content="light dark">
    <title>You’re on the waitlist!</title>
    <style>
      :root { color-scheme: light dark; }
      @media (prefers-color-scheme: dark) {
        .page { background-color: #000000 !important; }
        .ink { color: #d4d4d8 !important; }
        .logo-light { display: none !important; }
        .logo-dark { display: block !important; max-height: none !important; overflow: visible !important; }
      }
      [data-ogsb] .page { background-color: #000000 !important; }
      [data-ogsc] .ink { color: #d4d4d8 !important; }
      [data-ogsc] .logo-light { display: none !important; }
      [data-ogsc] .logo-dark { display: block !important; max-height: none !important; overflow: visible !important; }
      @media only screen and (max-width: 480px) {
        .column { padding: 48px 24px !important; }
      }
    </style>
  </head>
  <body class="page" style="margin:0;padding:0;background-color:#ffffff;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
    <table role="presentation" class="page" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="width:100%;background-color:#ffffff;border-collapse:collapse;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:532px;border-collapse:collapse;">
            <tr>
              <td class="column" style="padding:104px 48px 104px;">
                <img class="logo-light" src="${logo("dark")}" width="432" height="47" alt="Gradiated" style="display:block;border:0;width:100%;max-width:432px;height:auto;">
                <div class="logo-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">
                  <img src="${logo("light")}" width="432" height="47" alt="Gradiated" style="display:block;border:0;width:100%;max-width:432px;height:auto;">
                </div>
                <div style="height:96px;line-height:96px;font-size:0;">&nbsp;</div>
                ${paragraph(escapeHtml(hello))}
                ${paragraph("You’re on the waitlist!")}
                ${paragraph(`Thanks for your interest in Gradiated. We’ll be in touch with you soon. In the mean time you can read more about our work in our ${link(libraryUrl, "Library")}, which includes a 72 minute piece on How to Fit an LLM onto an FPGA, amongst other things :)`)}
                ${paragraph("Best,<br>James", "0")}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = [
    hello,
    "You’re on the waitlist!",
    `Thanks for your interest in Gradiated. We’ll be in touch with you soon. In the mean time you can read more about our work in our Library (${libraryUrl}), which includes a 72 minute piece on How to Fit an LLM onto an FPGA, amongst other things :)`,
    "Best,\nJames",
  ].join("\n\n");

  return { html, text };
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
