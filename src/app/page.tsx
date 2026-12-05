import type { Metadata } from "next";
import Script from "next/script";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { customHostFor } from "@/lib/agency/custom-host";
import { BellMark, Logo } from "@/components/logo";
import { getDemoWidgetKey } from "@/lib/demo";

export const metadata: Metadata = {
  title: { absolute: "Bellhop — your website's front desk" },
  description: "AI answers from your own site, plus live chat with your team. $19/mo flat, unlimited seats, unlimited AI answers. Bring your own AI key.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Bellhop — your website's front desk",
    description: "$19/mo flat. Unlimited seats, unlimited AI answers, and a real human when it matters.",
    url: "/",
    siteName: "Bellhop",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
};

const REF = /^[a-z0-9]{4,32}$/i;

const steps = [
  { title: "Connect your AI", body: "One click with OpenRouter, or paste an OpenAI, Anthropic or OpenRouter key. Set a monthly spend cap if you like." },
  { title: "Point it at your site", body: "Bellhop reads your pages, docs and PDFs. Answers come from your words, with links to the source." },
  { title: "Paste one line", body: "Drop the script tag on your site. The AI answers, and anything it can't handle comes to your team's inbox, live." },
];

const free = ["Unlimited seats", "1 widget", "Up to 20 knowledge pages", "Unlimited AI answers on your key", "Email + webhook alerts", "“Powered by Bellhop” badge"];
const agency = [
  "Everything in Pro",
  "15 client workspaces on one bill (+$9/mo per extra client)",
  "Up to 5,000 AI conversations/month included (or $15 of AI, whichever comes first), then your own key or a top-up",
  "Full white-label: your brand, domain and client login",
  "300 SMS escalation texts/month",
  "Client email inbox + sending domain",
  "Monthly client reports, CSV exports",
];
const pro = ["Unlimited seats", "Unlimited widgets", "Unlimited knowledge pages", "Unlimited AI answers on your key", "Remove the badge, custom branding", "Slack + priority email alerts"];

const faq = [
  {
    q: "What does “bring your own key” mean?",
    a: "Bellhop uses your AI account (OpenRouter, OpenAI or Anthropic) to write answers. You pay the provider directly at their price, usually cents per day for a small site, and we never mark it up. That's why we can charge a flat $19 with unlimited answers.",
  },
  {
    q: "Is my API key safe?",
    a: "Your key is encrypted with AES-256-GCM before it touches the database and is only decrypted on our server for the moment it takes to make a call. It is never sent to your browser or your visitors; the dashboard only shows the last four characters. With 1-click OpenRouter you get a fresh key with a spend cap, and you can disconnect it any time.",
  },
  {
    q: "What happens when the AI doesn't know?",
    a: "It says so instead of guessing, and offers a human. Low-confidence answers, “talk to a human” requests and missing keys all move the chat to Needs human and alert your team by email, webhook or Slack.",
  },
  {
    q: "Do I need a credit card to start?",
    a: "No. The Free plan is free forever, with unlimited seats. Upgrade to Pro when you need more widgets, more pages or your own branding.",
  },
  {
    q: "What are the Agency plan's limits?",
    a: "Agency is $189/mo for 15 client workspaces. Bellhop AI is included up to 5,000 conversations or $15 of AI usage a month, whichever comes first, pooled across your clients. After that, clients with their own AI key switch to it automatically and the rest go to your team until your billing date, or you add +5,000 conversations for $25. SMS alerts are capped at 300 texts a month (+300 for $10). We never charge more than you bought.",
  },
  {
    q: "Can I cancel?",
    a: "Any time, from the billing page. You keep Pro until the end of the period you paid for, then drop back to Free. Nothing is deleted.",
  },
];

// Plain <a> for signup so the demo widget doesn't follow the visitor into the app.
function Cta({ href, children = "Start free", ghost = false }: { href: string; children?: React.ReactNode; ghost?: boolean }) {
  return (
    <a
      href={href}
      data-cta="signup"
      className={`inline-block rounded-md px-5 py-3 text-sm font-medium transition-colors ${
        ghost ? "border border-line bg-card hover:border-stone" : "bg-ember text-white hover:bg-ember-dark"
      }`}
    >
      {children}
    </a>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  // An agency's custom domain is a branded client login, never our marketing page.
  if (await customHostFor((await headers()).get("host"))) redirect("/login");
  const { ref } = await searchParams;
  const signup = ref && REF.test(ref) ? `/signup?ref=${encodeURIComponent(ref)}` : "/signup";
  const demoKey = await getDemoWidgetKey();

  return (
    <div className="mx-auto max-w-5xl px-6">
      <header className="flex items-center justify-between py-6">
        <Logo />
        <nav className="flex items-center gap-5 text-sm">
          <a href="#pricing" className="hidden text-ink/80 hover:text-ink sm:inline">
            Pricing
          </a>
          <a href="#faq" className="hidden text-ink/80 hover:text-ink sm:inline">
            FAQ
          </a>
          <a href="/login" className="underline underline-offset-2">
            Log in
          </a>
        </nav>
      </header>

      <main>
        <section className="py-20 sm:py-28">
          <h1 className="max-w-3xl text-4xl leading-tight sm:text-6xl">Your website&apos;s front desk.</h1>
          <p className="mt-6 max-w-xl text-lg text-ink/80">
            $19/mo flat, unlimited seats, unlimited AI answers. Bellhop answers visitors from your own pages and hands the tricky ones to a real
            person on your team.
          </p>
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Cta href={signup} />
            {demoKey && <span className="text-sm text-stone">Or try the chat in the corner. It&apos;s the real thing.</span>}
          </div>
        </section>

        <section aria-labelledby="compare" className="border-t border-line py-20">
          <h2 id="compare" className="text-3xl">
            Pay for a front desk, not a meter
          </h2>
          <p className="mt-3 max-w-2xl text-ink/80">
            Most chat tools charge per teammate and again for every question the AI answers. Your bill grows exactly when things go well.
          </p>
          <div className="mt-10 overflow-x-auto rounded-xl border border-line bg-card">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-stone">
                  <th className="p-4 font-normal" />
                  <th className="p-4 font-normal">Intercom</th>
                  <th className="p-4 font-medium text-ink">Bellhop Pro</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                <tr>
                  <th className="p-4 font-normal text-stone">Seats</th>
                  <td className="p-4">$29–$132 per seat / month</td>
                  <td className="p-4 font-medium">Unlimited, included</td>
                </tr>
                <tr>
                  <th className="p-4 font-normal text-stone">AI answers</th>
                  <td className="p-4">$0.99 per resolution</td>
                  <td className="p-4 font-medium">Unlimited, on your own AI key</td>
                </tr>
                <tr>
                  <th className="p-4 font-normal text-stone">5 people, 500 AI answers a month</th>
                  <td className="p-4">≈ $640 / month</td>
                  <td className="p-4 font-medium">$19 / month + a few dollars of AI usage</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-stone">
            Intercom list prices (Essential to Expert, billed annually, plus Fin at $0.99 per outcome), checked December 2026. Example uses the
            cheapest seat.
          </p>
        </section>

        <section aria-labelledby="how" className="border-t border-line py-20">
          <h2 id="how" className="text-3xl">
            Open in an afternoon
          </h2>
          <ol className="mt-10 grid gap-8 sm:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title}>
                <span className="flex h-8 w-8 items-center justify-center rounded-full border border-ember font-serif text-ember">{i + 1}</span>
                <h3 className="mt-4 text-xl">{s.title}</h3>
                <p className="mt-2 text-sm text-ink/80">{s.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-6 border-t border-line py-20">
          <h2 id="pricing-title" className="text-3xl">
            Three plans. All have unlimited seats.
          </h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              { name: "Free", price: "$0", note: "forever", items: free, cta: "Start free" },
              { name: "Pro", price: "$19", note: "per month, flat", items: pro, cta: "Start free, upgrade anytime" },
              { name: "Agency", price: "$189", note: "per month, hard caps", items: agency, cta: "Start free, upgrade to Agency" },
            ].map((p) => (
              <div key={p.name} className={`flex flex-col rounded-xl border bg-card p-6 ${p.name === "Pro" ? "border-ember" : "border-line"}`}>
                <h3 className="text-xl">{p.name}</h3>
                <p className="mt-3">
                  <span className="font-serif text-4xl">{p.price}</span> <span className="text-sm text-stone">{p.note}</span>
                </p>
                <ul className="mt-6 flex-1 space-y-2 text-sm">
                  {p.items.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span className="text-moss" aria-hidden="true">
                        ✓
                      </span>
                      {item}
                    </li>
                  ))}
                </ul>
                <div className="mt-8">
                  <Cta href={signup} ghost={p.name === "Free"}>{p.cta}</Cta>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-title" className="scroll-mt-6 border-t border-line py-20">
          <h2 id="faq-title" className="text-3xl">
            Questions
          </h2>
          <div className="mt-8 divide-y divide-line border-y border-line">
            {faq.map((f) => (
              <details key={f.q} className="group py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {f.q}
                  <span className="text-stone transition-transform group-open:rotate-45" aria-hidden="true">
                    +
                  </span>
                </summary>
                <p className="mt-3 max-w-2xl text-sm text-ink/80">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="border-t border-line py-24 text-center">
          <BellMark className="mx-auto h-10 w-10" />
          <h2 className="mt-6 text-3xl sm:text-4xl">Ring the bell.</h2>
          <p className="mt-3 text-ink/80">Free forever for one widget. No card needed.</p>
          <div className="mt-8">
            <Cta href={signup} />
          </div>
        </section>
      </main>

      <footer className="flex flex-col gap-2 border-t border-line py-8 text-xs text-stone sm:flex-row sm:justify-between">
        <span>Bellhop by Thalor Labs</span>
        <span>bellhop.thalorlabs.app</span>
      </footer>

      {demoKey && <Script src="/widget.js" data-key={demoKey} strategy="afterInteractive" />}
    </div>
  );
}
