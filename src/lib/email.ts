import { env } from "./env";

type Mail = { to: string; subject: string; text: string; html?: string };

export async function sendEmail(mail: Mail) {
  const { RESEND_API_KEY, EMAIL_FROM, NODE_ENV } = env();
  if (!RESEND_API_KEY) {
    if (NODE_ENV === "production") throw new Error("RESEND_API_KEY is not configured");
    console.info(`[email:dev] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: EMAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
  });
  if (!res.ok) throw new Error(`Email send failed (${res.status})`);
}

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function linkEmail(opts: { heading: string; body: string; cta: string; url: string }) {
  const text = `${opts.heading}\n\n${opts.body}\n\n${opts.cta}: ${opts.url}\n\n— Bellhop by Thalor Labs`;
  const html = `<div style="font-family:Georgia,serif;background:#FAF7F2;padding:32px;color:#1F1B16">
<h1 style="font-weight:500;font-size:22px">${escape(opts.heading)}</h1>
<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">${escape(opts.body)}</p>
<p><a href="${escape(opts.url)}" style="display:inline-block;background:#D9572B;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-family:Arial,sans-serif">${escape(opts.cta)}</a></p>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#8A8178">Bellhop by Thalor Labs</p></div>`;
  return { text, html };
}
