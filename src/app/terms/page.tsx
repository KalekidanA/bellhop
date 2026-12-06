import type { Metadata } from "next";
import { LEGAL_CONTACT, LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms of Service", description: "The terms for using Ostel by Thalor Labs." };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" intro="These terms are the agreement between you and Thalor Labs for using Ostel. We've kept them short and in plain words.">
      <h2>Who we are</h2>
      <p>
        Ostel is made by Thalor Labs (&quot;we&quot;, &quot;us&quot;), based in Virginia, USA. &quot;You&quot; means the person or business that creates an Ostel account. If you sign up for a
        business, you confirm you can agree to these terms for it.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You must be at least 18 and give a real email address.</li>
        <li>Keep your password and two-step login codes safe. You are responsible for what happens in your workspace, including what your team members do.</li>
        <li>Tell us right away at {LEGAL_CONTACT} if you think someone got into your account.</li>
      </ul>

      <h2>Plans, payment and cancelling</h2>
      <ul>
        <li>Free stays free. Paid plans are billed monthly in advance through Stripe and renew until you cancel.</li>
        <li>You can cancel any time from Billing. You keep your plan until the end of the period you paid for. We don&apos;t give refunds for partial months unless the law requires it.</li>
        <li>Founding-member prices stay the same for as long as that subscription stays active. If you cancel and come back later, you pay the regular price.</li>
        <li>Included AI credits and text alerts reset each billing period and don&apos;t roll over. Top-ups are one-time purchases for the current period.</li>
        <li>We may change prices for future periods. We&apos;ll email you at least 30 days before a change affects you.</li>
      </ul>

      <h2>Your AI key</h2>
      <p>
        On plans where you connect your own AI account (OpenAI, Anthropic or OpenRouter), that provider bills you directly under its own terms. We store your key encrypted and only use it to answer
        your visitors and run features you turn on.
      </p>

      <h2>Your content</h2>
      <ul>
        <li>
          You own what you put into Ostel: your website content, files, chats and replies. You give us permission to store and process it only to run Ostel for you.
        </li>
        <li>You confirm you have the right to use the websites and files you add, and that you&apos;ll tell your website visitors about the chat in your own privacy notice where the law requires it.</li>
        <li>We don&apos;t use your content or your visitors&apos; chats to train AI models.</li>
      </ul>

      <h2>AI answers</h2>
      <p>
        AI answers are generated from the content you provide and can be wrong or incomplete. You are responsible for checking your knowledge base and for how you use the answers. Don&apos;t rely on
        Ostel for medical, legal, financial or emergency advice to your visitors.
      </p>

      <h2>Fair use</h2>
      <p>Don&apos;t use Ostel to:</p>
      <ul>
        <li>break the law, send spam, or collect data you aren&apos;t allowed to collect;</li>
        <li>harass people, or share content that is harmful, deceptive or infringes someone else&apos;s rights;</li>
        <li>attack, overload or try to get around the limits and security of the service;</li>
        <li>resell Ostel itself, except as an agency serving your own clients on the Agency plan.</li>
      </ul>
      <p>We may pause or close accounts that break these rules. Where we can, we&apos;ll warn you first.</p>

      <h2>Availability</h2>
      <p>
        We work hard to keep Ostel running, but we can&apos;t promise it will never go down or be free of errors. We may change or improve features. If we ever shut Ostel down, we&apos;ll give at least
        30 days&apos; notice and a way to export your data.
      </p>

      <h2>Limits on our responsibility</h2>
      <p>
        Ostel is provided &quot;as is&quot;. As far as the law allows, we aren&apos;t liable for indirect or consequential losses such as lost profits or lost data, and our total liability for any
        claim is limited to what you paid us in the 12 months before it.
      </p>

      <h2>Closing your account</h2>
      <p>
        You can delete your workspace from Settings at any time. We delete its data as described in our <a href="/privacy">Privacy Policy</a>.
      </p>

      <h2>Changes and the law</h2>
      <p>
        If we change these terms in a way that matters, we&apos;ll email account owners before it takes effect. These terms are governed by the laws of Virginia, USA. Questions:{" "}
        <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
