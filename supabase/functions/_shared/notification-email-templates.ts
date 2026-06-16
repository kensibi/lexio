type TemplatePayload = Record<string, unknown>;

export interface RenderedEmail {
  subject: string;
  html: string;
}

function text(value: unknown, fallback = ""): string {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function layout({
  preheader,
  title,
  body,
  cta,
  footer,
}: {
  preheader: string;
  title: string;
  body: string;
  cta?: { label: string; url: string };
  footer?: string;
}): string {
  const ctaHtml = cta
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 4px 0;"><tr><td style="border-radius:8px;background:#8b5cf6;"><a href="${escapeHtml(cta.url)}" target="_blank" style="display:inline-block;padding:13px 24px;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;border-radius:8px;font-family:Arial,Helvetica,sans-serif;">${escapeHtml(cta.label)}</a></td></tr></table>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif;color:#171723;">
  <div style="display:none;font-size:1px;color:#f6f7fb;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(preheader)}</div>
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="background:#f6f7fb;">
    <tr>
      <td style="padding:32px 16px;">
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="600" align="center" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e7eaf2;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:22px 32px;background:#08090f;">
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td style="width:32px;height:32px;border-radius:8px;background:#8b5cf6;text-align:center;vertical-align:middle;color:#ffffff;font-size:16px;font-weight:800;">L</td>
                  <td style="padding-left:10px;color:#ffffff;font-size:18px;font-weight:800;letter-spacing:-0.3px;">Lexio</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 32px 30px 32px;">
              <h1 style="margin:0 0 12px 0;font-size:24px;line-height:1.25;color:#171723;letter-spacing:-0.4px;">${escapeHtml(title)}</h1>
              <div style="font-size:15px;line-height:1.65;color:#3d4356;">${body}</div>
              ${ctaHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background:#f7f8fb;border-top:1px solid #e7eaf2;">
              <p style="margin:0;font-size:12px;line-height:1.55;color:#8991a5;">${footer ? footer : "You received this email because you use Lexio."}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function renderNotificationEmail(templateKey: string, payload: TemplatePayload): RenderedEmail {
  switch (templateKey) {
    case "registration_successful": {
      const name = escapeHtml(text(payload.display_name, "there"));
      const appUrl = text(payload.app_url, "https://lexio.studio/app/dashboard");
      return {
        subject: "Your Lexio workspace is ready",
        html: layout({
          preheader: "Your Lexio workspace has been created.",
          title: "Welcome to Lexio",
          body: `<p style="margin:0 0 14px 0;">Hi ${name}, your Lexio workspace is ready.</p><p style="margin:0;">You can now version prompts, compare model outputs, and add CI checks for prompt regressions.</p>`,
          cta: { label: "Open Lexio", url: appUrl },
        }),
      };
    }

    case "password_reset": {
      const resetUrl = text(payload.reset_url);
      return {
        subject: "Reset your Lexio password",
        html: layout({
          preheader: "Use this secure link to reset your Lexio password.",
          title: "Reset your password",
          body: `<p style="margin:0 0 14px 0;">We received a request to reset your Lexio password.</p><p style="margin:0;">If this was you, use the secure link below. If you did not request this, you can ignore this email.</p>`,
          cta: resetUrl ? { label: "Reset password", url: resetUrl } : undefined,
          footer: "For security, password reset links expire automatically.",
        }),
      };
    }

    case "evaluation_result": {
      const status = escapeHtml(text(payload.status, "complete"));
      const comparisonId = escapeHtml(text(payload.comparison_id));
      const succeeded = Number(payload.succeeded ?? 0);
      const failed = Number(payload.failed ?? 0);
      const appUrl = text(payload.app_url, comparisonId ? `https://lexio.studio/app/compare/${comparisonId}` : "https://lexio.studio/app/compare");
      return {
        subject: `Evaluation ${status}: ${succeeded} passed, ${failed} failed`,
        html: layout({
          preheader: `Your Lexio evaluation finished with status ${status}.`,
          title: "Evaluation result",
          body: `<p style="margin:0 0 14px 0;">Your comparison run has finished.</p><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:18px 0;border-collapse:collapse;"><tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;font-size:13px;color:#687084;">Status</td><td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;font-weight:700;color:#171723;">${status}</td></tr><tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;font-size:13px;color:#687084;">Succeeded</td><td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;font-weight:700;color:#171723;">${succeeded}</td></tr><tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;font-size:13px;color:#687084;">Failed</td><td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;font-weight:700;color:#171723;">${failed}</td></tr></table>`,
          cta: { label: "View evaluation", url: appUrl },
        }),
      };
    }

    default:
      throw new Error(`Unknown notification template: ${templateKey}`);
  }
}
