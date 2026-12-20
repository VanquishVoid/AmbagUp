import nodemailer from "nodemailer";

export class EmailDeliveryError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

export interface RecoveryEmailParams {
  to: string;
  recipientName: string;
  code: string;
  recoveryUrl: string;
  expiresMinutes: number;
}

export type EmailSenderFn = (params: RecoveryEmailParams) => Promise<{ provider: string; messageId: string }>;

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildRecoveryEmailContent(params: RecoveryEmailParams) {
  const safeName = escapeHtml(params.recipientName || "there");
  const safeCode = escapeHtml(params.code);
  const safeUrl = escapeHtml(params.recoveryUrl);
  const subject = "AmbagUp — Your Password Recovery Code";

  const text = [
    `Hi ${params.recipientName || "there"},`,
    "",
    "We received a request to reset your AmbagUp password.",
    "",
    `Your 6-digit verification code: ${params.code}`,
    "",
    `Or click this one-time recovery link:`,
    params.recoveryUrl,
    "",
    `This code and link expire in ${params.expiresMinutes} minutes and can only be used once.`,
    "If you did not request a password reset, you can safely ignore this email—your password will remain unchanged.",
    "",
    "— AmbagUp Security",
  ].join("\n");

  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8f8f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#12130f;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #d7d8ce;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="background:#10110e;padding:20px 28px;color:#ffffff;">
        <span style="font-size:22px;font-weight:900;letter-spacing:-0.04em;">AMBAGUP</span>
        <span style="display:inline-block;margin-left:8px;padding:3px 9px;background:#ceff00;color:#10110e;font-size:11px;font-weight:800;border-radius:12px;">SECURITY</span>
      </td>
    </tr>
    <tr>
      <td style="padding:28px;">
        <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;">Reset your password</h1>
        <p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#4a4c45;">
          Hi ${safeName}, we received a request to reset the password for your AmbagUp account. Enter the verification code below on the website:
        </p>
        <div style="margin:0 0 22px;padding:18px;background:#f8f8f2;border:1px solid #d7d8ce;border-radius:12px;text-align:center;">
          <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#62645c;margin-bottom:6px;">One-Time Verification Code</div>
          <div style="font-size:34px;font-weight:900;letter-spacing:0.22em;font-family:monospace;color:#10110e;">${safeCode}</div>
        </div>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.5;color:#4a4c45;">
          Or open this one-time recovery link directly:
        </p>
        <p style="margin:0 0 24px;">
          <a href="${safeUrl}" style="display:inline-block;padding:13px 24px;background:#ceff00;color:#10110e;text-decoration:none;font-weight:800;font-size:14px;border-radius:30px;">Reset Password</a>
        </p>
        <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#62645c;">
          This code and link expire in <strong>${params.expiresMinutes} minutes</strong> and can only be used once.
        </p>
        <p style="margin:0;font-size:13px;line-height:1.5;color:#62645c;">
          If you didn't request this reset, you can safely ignore this email.
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

function parseSender(rawFrom: string, fallbackEmail?: string, fallbackName = "AmbagUp Security") {
  const match = rawFrom.match(/^(?:"?([^"<]+?)"?\s*)?<([^>\s]+@[^>\s]+)>$/);
  if (match) {
    return {
      name: match[1]?.trim() || fallbackName,
      email: match[2].trim(),
    };
  }
  const trimmed = rawFrom.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return { name: fallbackName, email: trimmed };
  }
  return { name: fallbackName, email: (fallbackEmail || "").trim() };
}

export function isEmailProviderConfigured(): boolean {
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (brevoKey && brevoKey !== "xkeysib-your_api_key_here") return true;

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey && resendKey !== "re_your_api_key_here") return true;

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  return Boolean(smtpHost && smtpUser && smtpPass);
}

/**
 * Sends a real password recovery email via Brevo API, Resend API, or SMTP (Nodemailer).
 * Never simulates email delivery and never logs recovery codes or API credentials.
 */
export const sendRecoveryEmail: EmailSenderFn = async (params) => {
  const { subject, text, html } = buildRecoveryEmailContent(params);
  const from = process.env.EMAIL_FROM?.trim() || "AmbagUp Security <onboarding@resend.dev>";

  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (brevoKey && brevoKey !== "xkeysib-your_api_key_here") {
    const parsedFrom = parseSender(from);
    const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim() || parsedFrom.email;
    const senderName = process.env.BREVO_SENDER_NAME?.trim() || parsedFrom.name || "AmbagUp Security";
    if (!senderEmail || senderEmail === "onboarding@resend.dev") {
      throw new EmailDeliveryError(
        503,
        "EMAIL_NOT_CONFIGURED",
        "Brevo sender email (BREVO_SENDER_EMAIL) is not configured on the server yet."
      );
    }

    let response: Response;
    try {
      response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email: params.to, ...(params.recipientName ? { name: params.recipientName } : {}) }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
      });
    } catch {
      throw new EmailDeliveryError(
        503,
        "EMAIL_DELIVERY_FAILED",
        "Could not reach the Brevo email delivery service. Please try again shortly."
      );
    }

    const body = (await response.json().catch(() => null)) as { messageId?: string; message?: string } | null;
    if (!response.ok || !body?.messageId) {
      throw new EmailDeliveryError(
        503,
        "EMAIL_DELIVERY_FAILED",
        "Email delivery failed. Please try again later or contact support."
      );
    }
    return { provider: "brevo", messageId: body.messageId };
  }

  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey && resendKey !== "re_your_api_key_here") {
    let response: Response;
    try {
      response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          from,
          to: [params.to],
          subject,
          html,
          text,
        }),
      });
    } catch {
      throw new EmailDeliveryError(
        503,
        "EMAIL_DELIVERY_FAILED",
        "Could not reach the email delivery service. Please try again shortly."
      );
    }

    const body = (await response.json().catch(() => null)) as { id?: string; message?: string } | null;
    if (!response.ok || !body?.id) {
      throw new EmailDeliveryError(
        503,
        "EMAIL_DELIVERY_FAILED",
        "Email delivery failed. Please try again later or contact support."
      );
    }
    return { provider: "resend", messageId: body.id };
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT) || 587;
    const secure = process.env.SMTP_SECURE === "true" || port === 465;

    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port,
      secure,
      auth: { user: smtpUser, pass: smtpPass },
      connectionTimeout: 15_000,
    });

    try {
      const info = await transporter.sendMail({
        from: process.env.EMAIL_FROM?.trim() || smtpUser,
        to: params.to,
        subject,
        text,
        html,
      });
      return { provider: "smtp", messageId: String(info.messageId || "sent") };
    } catch {
      throw new EmailDeliveryError(
        503,
        "EMAIL_DELIVERY_FAILED",
        "SMTP email delivery failed. Please check email settings or try again later."
      );
    }
  }

  throw new EmailDeliveryError(
    503,
    "EMAIL_NOT_CONFIGURED",
    "Password recovery email delivery is not configured on the server yet. Please contact the administrator."
  );
};
