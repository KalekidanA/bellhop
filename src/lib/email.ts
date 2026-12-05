import { env } from "./env";

type Mail = { to: string; subject: string; text: string; html?: string; from?: string; replyTo?: string; headers?: Record<string, string> };

export async function sendEmail(mail: Mail) {
  const { RESEND_API_KEY, EMAIL_FROM, NODE_ENV } = env();
  const from = mail.from ?? EMAIL_FROM;
  if (!RESEND_API_KEY) {
    if (NODE_ENV === "production") throw new Error("RESEND_API_KEY is not configured");
    console.info(`[email:dev] from=${from} to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  const res = await fetch(`${resendBase()}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [mail.to],
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      ...(mail.replyTo && { reply_to: mail.replyTo }),
      ...(mail.headers && { headers: mail.headers }),
    }),
  });
  if (!res.ok) throw new Error(`Email send failed (${res.status})`);
}

export const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Dev/test only: point Resend calls at a local fake server. */
export const resendBase = () =>
  (process.env.NODE_ENV !== "production" && process.env.OSTEL_FAKE_RESEND_URL?.replace(/\/$/, "")) || "https://api.resend.com";

/** `brand` (white-label) replaces our footer and button color; null keeps Ostel's. */
export function linkEmail(opts: {
  heading: string;
  body: string;
  cta: string;
  url: string;
  brand?: { name: string; color: string } | null;
  /** Numbered choices under the body, each with an optional link. */
  options?: { text: string; url?: string }[];
}) {
  const footer = opts.brand ? opts.brand.name : "Ostel by Thalor Labs";
  const color = opts.brand?.color ?? "#D9572B";
  const paras = opts.body.split(/\n{2,}/);
  const options = opts.options ?? [];
  const optText = options.map((o, i) => `${i + 1}. ${o.text}${o.url ? ` ${o.url}` : ""}`).join("\n");
  const text = `${opts.heading}\n\n${opts.body}${optText ? `\n\n${optText}` : ""}\n\n${opts.cta}: ${opts.url}\n\n— ${footer}`;
  const p = (t: string) => `<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">${escape(t)}</p>`;
  const optHtml = options.length
    ? `<ol style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${options
        .map((o) => `<li>${o.url ? `<a href="${escape(o.url)}" style="color:${escape(color)}">${escape(o.text)}</a>` : escape(o.text)}</li>`)
        .join("")}</ol>`
    : "";
  const html = `<div style="font-family:Georgia,serif;background:#FAF7F2;padding:32px;color:#1F1B16">
<h1 style="font-weight:500;font-size:22px">${escape(opts.heading)}</h1>
${paras.map(p).join("\n")}${optHtml}
<p><a href="${escape(opts.url)}" style="display:inline-block;background:${escape(color)};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-family:Arial,sans-serif">${escape(opts.cta)}</a></p>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#8A8178">${escape(footer)}</p></div>`;
  return { text, html };
}
