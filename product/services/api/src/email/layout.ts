export interface EmailContent {
  html: string;
  text: string;
}

interface EmailShellContent {
  body: string;
  eyebrow?: string;
  preheader: string;
  title: string;
}

const htmlEntities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (character) => htmlEntities[character] ?? character,
  );

export const emailColors = {
  page: "#f4f4f5",
  panel: "#ffffff",
  ink: "#09090b",
  body: "#52525b",
  muted: "#71717a",
  rule: "#e4e4e7",
  well: "#f4f4f5",
};

export const emailFonts = {
  title: "'Instrument Sans',Helvetica,Arial,sans-serif",
  body: "Barlow,Helvetica,Arial,sans-serif",
  code: "'JetBrains Mono',Menlo,Consolas,monospace",
};

export const emailParagraph = (html: string, margin = "0 0 20px"): string =>
  `<p style="margin:${margin};font-family:${emailFonts.body};font-size:16px;line-height:1.6;color:${emailColors.body};">${html}</p>`;

export const emailNote = (html: string, margin = "0 0 12px"): string =>
  `<p style="margin:${margin};font-family:${emailFonts.body};font-size:13px;line-height:1.6;color:${emailColors.muted};">${html}</p>`;

export const emailStrong = (html: string): string =>
  `<strong style="font-weight:600;color:${emailColors.ink};">${html}</strong>`;

export const emailNotes = (html: string): string =>
  `<div style="margin:36px 0 0;padding:24px 0 0;border-top:1px solid ${emailColors.rule};">
                  ${html}
                </div>`;

export const emailButton = (safeUrl: string, label: string): string =>
  `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
                  <tr>
                    <td bgcolor="${emailColors.ink}" style="background-color:${emailColors.ink};border-radius:5px;">
                      <a href="${safeUrl}" style="display:inline-block;padding:15px 24px;font-family:${emailFonts.body};font-size:12px;font-weight:600;line-height:1;letter-spacing:0.96px;text-transform:uppercase;text-decoration:none;color:#ffffff;border-radius:5px;">${label}</a>
                    </td>
                  </tr>
                </table>`;

export const emailLinkFallback = (safeUrl: string): string =>
  `${emailNote("If the button does not work, copy and paste this link into your browser:")}
                  <p style="margin:0;font-family:${emailFonts.body};font-size:12px;line-height:1.6;word-break:break-all;"><a href="${safeUrl}" style="color:${emailColors.ink};text-decoration:underline;">${safeUrl}</a></p>`;

export const createEmailShell = ({
  body,
  eyebrow,
  preheader,
  title,
}: EmailShellContent): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>${escapeHtml(title)}</title>
    <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@600&family=Barlow:wght@400;600&family=JetBrains+Mono:wght@600&display=swap" rel="stylesheet">
    <style>
      @media only screen and (max-width: 480px) {
        .email-card { padding: 32px 24px !important; }
        .email-title { font-size: 26px !important; }
        .email-code { font-size: 26px !important; letter-spacing: 5px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:${emailColors.page};color:${emailColors.ink};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${emailColors.page}" style="width:100%;background-color:${emailColors.page};border-collapse:collapse;">
      <tr>
        <td align="center" style="padding:48px 16px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;border-collapse:separate;border-spacing:0;">
            <tr>
              <td style="padding:0 0 28px;">
                <img src="https://gradiated.com/brand/png/gradiated-wordmark-dark-540.png" width="180" height="20" alt="Gradiated" style="display:block;border:0;width:180px;height:20px;">
              </td>
            </tr>
            <tr>
              <td class="email-card" bgcolor="${emailColors.panel}" style="border-radius:5px;background-color:${emailColors.panel};padding:44px 44px 40px;">
                ${eyebrow ? `<p style="margin:0 0 16px;font-family:${emailFonts.body};font-size:11px;font-weight:600;line-height:1.3;letter-spacing:0.88px;text-transform:uppercase;color:${emailColors.muted};">${escapeHtml(eyebrow)}</p>` : ""}
                <h1 class="email-title" style="margin:0 0 20px;font-family:${emailFonts.title};font-size:32px;font-weight:600;line-height:1.15;letter-spacing:-0.64px;color:${emailColors.ink};">${escapeHtml(title)}</h1>
                ${body}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
