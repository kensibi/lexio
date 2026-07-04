from __future__ import annotations

import html


def _text(value: object, fallback: str = "") -> str:
    if isinstance(value, str) and value.strip():
        return value
    if isinstance(value, (int, float)):
        return str(value)
    return fallback


def _layout(
    *,
    preheader: str,
    title: str,
    body: str,
    cta: dict[str, str] | None = None,
    footer: str | None = None,
) -> str:
    cta_html = ""
    if cta:
        cta_html = (
            '<table role="presentation" cellspacing="0" cellpadding="0" border="0"'
            ' style="margin:28px 0 4px 0;"><tr>'
            '<td style="border-radius:8px;background:#8b5cf6;">'
            f'<a href="{html.escape(cta["url"])}" target="_blank"'
            ' style="display:inline-block;padding:13px 24px;color:#ffffff;'
            'text-decoration:none;font-size:14px;font-weight:700;border-radius:8px;'
            f'font-family:Arial,Helvetica,sans-serif;">{html.escape(cta["label"])}</a>'
            "</td></tr></table>"
        )

    footer_text = footer if footer else "You received this email because you use Lexio."

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{html.escape(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f6f7fb;font-family:Arial,Helvetica,sans-serif;color:#171723;">
  <div style="display:none;font-size:1px;color:#f6f7fb;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">{html.escape(preheader)}</div>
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
              <h1 style="margin:0 0 12px 0;font-size:24px;line-height:1.25;color:#171723;letter-spacing:-0.4px;">{html.escape(title)}</h1>
              <div style="font-size:15px;line-height:1.65;color:#3d4356;">{body}</div>
              {cta_html}
            </td>
          </tr>
          <tr>
            <td style="padding:20px 32px;background:#f7f8fb;border-top:1px solid #e7eaf2;">
              <p style="margin:0;font-size:12px;line-height:1.55;color:#8991a5;">{footer_text}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def render_notification_email(template_key: str, payload: dict) -> dict[str, str]:
    if template_key == "registration_successful":
        name = html.escape(_text(payload.get("display_name"), "there"))
        app_url = _text(payload.get("app_url"), "https://lexio.studio/app/dashboard")
        return {
            "subject": "Your Lexio workspace is ready",
            "html": _layout(
                preheader="Your Lexio workspace has been created.",
                title="Welcome to Lexio",
                body=(
                    f'<p style="margin:0 0 14px 0;">Hi {name}, your Lexio workspace is ready.</p>'
                    '<p style="margin:0;">You can now version prompts, compare model outputs, '
                    "and add CI checks for prompt regressions.</p>"
                ),
                cta={"label": "Open Lexio", "url": app_url},
            ),
        }

    if template_key == "password_reset":
        reset_url = _text(payload.get("reset_url"), "")
        return {
            "subject": "Reset your Lexio password",
            "html": _layout(
                preheader="Use this secure link to reset your Lexio password.",
                title="Reset your password",
                body=(
                    '<p style="margin:0 0 14px 0;">We received a request to reset your Lexio password.</p>'
                    '<p style="margin:0;">If this was you, use the secure link below. '
                    "If you did not request this, you can ignore this email.</p>"
                ),
                cta={"label": "Reset password", "url": reset_url} if reset_url else None,
                footer="For security, password reset links expire automatically.",
            ),
        }

    if template_key == "evaluation_result":
        status = html.escape(_text(payload.get("status"), "complete"))
        comparison_id = html.escape(_text(payload.get("comparison_id"), ""))
        succeeded = int(payload.get("succeeded") or 0)
        failed = int(payload.get("failed") or 0)
        default_url = (
            f"https://lexio.studio/app/compare/{comparison_id}"
            if comparison_id
            else "https://lexio.studio/app/compare"
        )
        app_url = _text(payload.get("app_url"), default_url)
        return {
            "subject": f"Evaluation {status}: {succeeded} passed, {failed} failed",
            "html": _layout(
                preheader=f"Your Lexio evaluation finished with status {status}.",
                title="Evaluation result",
                body=(
                    '<p style="margin:0 0 14px 0;">Your comparison run has finished.</p>'
                    '<table role="presentation" cellspacing="0" cellpadding="0" border="0"'
                    ' style="width:100%;margin:18px 0;border-collapse:collapse;">'
                    '<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
                    'font-size:13px;color:#687084;">Status</td>'
                    f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                    f'font-weight:700;color:#171723;">{status}</td></tr>'
                    '<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
                    'font-size:13px;color:#687084;">Succeeded</td>'
                    f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                    f'font-weight:700;color:#171723;">{succeeded}</td></tr>'
                    '<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
                    'font-size:13px;color:#687084;">Failed</td>'
                    f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                    f'font-weight:700;color:#171723;">{failed}</td></tr></table>'
                ),
                cta={"label": "View evaluation", "url": app_url},
            ),
        }

    if template_key == "health_check_report":
        results = payload.get("results", [])
        summary = payload.get("summary", {})
        checked_at = _text(payload.get("checked_at", ""), "unknown")
        total = summary.get("total", len(results))
        healthy = summary.get("healthy", 0)
        failed_count = summary.get("failed", 0)
        all_ok = failed_count == 0

        rows_html = ""
        for r in results:
            status_icon = "✅" if r.get("ok") else "❌"
            status_color = "#15803d" if r.get("ok") else "#dc2626"
            rows_html += (
                f'<tr>'
                f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                f'font-family:monospace;color:#171723;">{html.escape(str(r.get("endpoint","")))}' f'</td>'
                f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                f'font-weight:700;color:{status_color};">{status_icon} {r.get("actual_status","")}</td>'
                f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
                f'color:#687084;">{r.get("latency_ms","")} ms</td>'
                f'</tr>'
            )

        body = (
            f'<p style="margin:0 0 16px 0;font-size:15px;color:#171723;">'
            f'{"All endpoints are healthy." if all_ok else f"{failed_count} endpoint(s) failed."}'
            f'</p>'
            f'<table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%"'
            f' style="border-collapse:collapse;margin:0 0 20px 0;">'
            f'<thead><tr>'
            f'<th style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:12px;text-align:left;color:#687084;">Endpoint</th>'
            f'<th style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:12px;text-align:left;color:#687084;">Status</th>'
            f'<th style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:12px;text-align:left;color:#687084;">Latency</th>'
            f'</tr></thead><tbody>{rows_html}</tbody></table>'
            f'<table role="presentation" cellspacing="0" cellpadding="0" border="0"'
            f' style="border-collapse:collapse;">'
            f'<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:13px;color:#687084;">Total</td>'
            f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
            f'font-weight:700;color:#171723;">{total}</td></tr>'
            f'<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:13px;color:#687084;">Healthy</td>'
            f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
            f'font-weight:700;color:#15803d;">{healthy}</td></tr>'
            f'<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:13px;color:#687084;">Failed</td>'
            f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
            f'font-weight:700;color:#dc2626;">{failed_count}</td></tr>'
            f'<tr><td style="padding:10px 12px;background:#f7f8fb;border:1px solid #e7eaf2;'
            f'font-size:13px;color:#687084;">Checked at</td>'
            f'<td style="padding:10px 12px;border:1px solid #e7eaf2;font-size:13px;'
            f'color:#171723;">{html.escape(checked_at)}</td></tr>'
            f'</table>'
        )

        subject_line = "Lexio API — All Systems Healthy" if all_ok else "Lexio API — Health Check Failed"
        return {
            "subject": subject_line,
            "html": _layout(
                preheader=f"Health check: {healthy}/{total} endpoints healthy as of {checked_at}",
                title=subject_line,
                body=body,
            ),
        }

    raise ValueError(f"Unknown notification template: {template_key}")
