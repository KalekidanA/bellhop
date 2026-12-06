import type { Metadata } from "next";
import { LEGAL_CONTACT, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy Policy", description: "What Ostel collects, why, who helps us run it, and your choices." };

const PROVIDERS: [string, string][] = [
  ["Railway", "Hosting for the app and its database."],
  ["Cloudflare", "Domain, security and fast delivery of the chat widget."],
  ["Stripe", "Payments. We never see or store full card numbers."],
  ["Resend", "Sending emails, and receiving support emails on Business and Agency."],
  ["Twilio", "Text-message alerts, only if you turn them on."],
  ["OpenRouter", "Included AI on Business and Agency, the website demo, and the 1-click AI setup."],
  ["OpenAI, Anthropic or OpenRouter", "Writing AI answers when you connect your own AI key. Your chats go to the provider you chose."],
  ["Sentry", "Error reports, if enabled. Secrets are removed before sending."],
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="This explains what Ostel collects, why, who helps us run it, and the choices you have. Ostel is made by Thalor Labs in Virginia, USA."
    >
      <h2>Two kinds of people</h2>
      <p>
        <strong>Customers</strong> are the businesses and team members who sign up for Ostel. <strong>Visitors</strong> are the people who chat on a customer&apos;s website. For visitor chats, the
        customer decides what to collect and why, and we process it on their behalf. Visitors with questions about a chat should contact the business whose website they were on first.
      </p>

      <h2>What we collect about customers</h2>
      <ul>
        <li>Account details: name, email, password (stored only as a secure hash) and two-step login settings.</li>
        <li>Workspace details you give us: website, business type, team size and similar answers from setup.</li>
        <li>Billing details from Stripe: plan and payment status. Stripe holds your card details; we never see them.</li>
        <li>Your AI key if you connect one, stored encrypted. We only ever show its last 4 characters.</li>
        <li>Basic usage and security logs, such as sign-ins, IP addresses and errors, to keep the service safe and working.</li>
      </ul>

      <h2>What we process about visitors</h2>
      <ul>
        <li>Chat messages, and a name or email address if the visitor chooses to give one.</li>
        <li>The page they chatted from, the referring page, browser type, language and approximate country.</li>
        <li>A random visitor ID kept in the browser&apos;s local storage, so the chat continues if they reload the page. The widget sets no advertising or tracking cookies.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To run Ostel: answer chats, alert your team, send the emails and texts you set up, and bill you.</li>
        <li>To keep it secure, prevent abuse and fix problems.</li>
        <li>To email you about your account, plus the weekly summary, which you can turn off in Settings.</li>
      </ul>
      <p>
        We don&apos;t sell personal information, and we don&apos;t use your content or your visitors&apos; chats to train AI models.
      </p>

      <h2>Who helps us run Ostel</h2>
      <p>We share data only with the services needed to run Ostel, and only for that purpose:</p>
      <ul>
        {PROVIDERS.map(([name, why]) => (
          <li key={name}>
            <strong>{name}:</strong> {why}
          </li>
        ))}
      </ul>
      <p>We may also share information if the law requires it, or with a buyer if Thalor Labs is ever sold. We&apos;d tell you first.</p>

      <h2>How long we keep it</h2>
      <ul>
        <li>Your data is kept while your workspace exists.</li>
        <li>
          When you delete a workspace, its chats, knowledge, keys and settings are deleted right away. Copies in backups are gone within 30 days. We keep billing records as long as tax law
          requires.
        </li>
      </ul>

      <h2>Your choices and rights</h2>
      <ul>
        <li>See and change your account details in Settings, and export chats as CSV on Business and Agency.</li>
        <li>Delete your workspace from Settings at any time.</li>
        <li>
          Ask us for a copy of your data, a correction or deletion at <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>. We answer within 30 days. Depending on where you live (for example
          California or the EU/UK), you may have more rights, and we will honor them.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Data is sent over HTTPS. AI keys are encrypted with AES-256. Passwords are hashed, and two-step login is available for everyone and required for owners of paid workspaces. No system is
        perfectly secure: if a breach affects you, we&apos;ll tell you promptly.
      </p>

      <h2>Children</h2>
      <p>Ostel is for businesses and isn&apos;t meant for children under 13. We don&apos;t knowingly collect their information.</p>

      <h2>Changes</h2>
      <p>
        If we change this policy in a way that matters, we&apos;ll email account owners first. Questions: <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
