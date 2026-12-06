import Link from "next/link";
import type { Metadata } from "next";
import Script from "next/script";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { customHostFor } from "@/lib/agency/custom-host";
import { DoorMark, Logo } from "@/components/logo";
import { getDemoWidgetKey } from "@/lib/demo/widget-key";
import { widgetScriptPath } from "@/lib/widget-asset";
import { foundingConfigured, foundingOffer } from "@/lib/billing/stripe";
import { foundingLimit } from "@/lib/billing/founding";
import { PLAN_LABEL, PLAN_PRICE } from "@/lib/plan";
import { AI_TOPUP_LABEL, creditsNote } from "@/lib/pricing";
import { PlanPrice } from "@/components/plan-price";
import { TryDemo } from "@/components/try-demo";
import { platformAiConfigured } from "@/lib/agency/context";
import { PlanCard, PlanHelper, PlanTerms } from "@/components/plan-cards";
import { parseFitAnswers, recommendPlan } from "@/lib/plan-fit";
import type { Plan } from "@/generated/prisma/enums";

export const metadata: Metadata = {
  title: { absolute: "Ostel — your website's front desk" },
  description: "AI answers from your own site, plus live chat with your team. $29/mo flat, unlimited seats, unlimited AI answers. Bring your own AI key.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "Ostel — your website's front desk",
    description: "$29/mo flat. Unlimited seats, unlimited AI answers, and a real human when it matters.",
    url: "/",
    siteName: "Ostel",
    type: "website",
  },
  twitter: { card: "summary_large_image" },
};

const REF = /^[a-z0-9]{4,32}$/i;

const steps = [
  { title: "Connect your AI", body: "Already use an AI service? Paste your key. New to this? We set one up with you in one click. On Business and Agency, AI is included." },
  { title: "Point it at your site", body: "Type your website address. Ostel reads your pages, so answers come from your own words, with links to the source." },
  { title: "Paste one line", body: "Copy one line of code into your site (we show you how for WordPress, Wix, Shopify and more). Anything the AI can't answer goes to your team." },
];


const faq = [
  {
    q: "What does “bring your own key” mean?",
    a: "Ostel uses your AI account (OpenRouter, OpenAI or Anthropic) to write answers. You pay the provider directly at their price, usually cents per day for a small site, and we never mark it up. That's why we can charge a flat $29 with unlimited answers. On Business and Agency, AI is included up to a hard monthly cap, so you don't need a key at all.",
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
    q: "What are AI credits?",
    a: `Business and Agency come with AI included, so you don't need an AI key. Business: ${creditsNote(2_000)} Agency: ${creditsNote(5_500)} Shared by all your clients. 1 credit is about 1 typical chat; very long or complex chats use 2–3. If they run out, nothing breaks: visitors are connected with your team, and you can add a top-up (${AI_TOPUP_LABEL}), connect your own AI key, or wait for your billing date. We never charge more than you bought.`,
  },
  {
    q: "What are the Business plan's limits?",
    a: `Business is $89/mo for one business. AI is included: 2,000 AI credits a month, about 2,000 chats. After that, your own AI key takes over if you've connected one; otherwise chats go to your team until your billing date, or you add a top-up (${AI_TOPUP_LABEL}). Text alerts: 100 a month (+300 for $10). You also get one support email inbox, one sending domain, one custom domain, full white-label, monthly reports and CSV exports.`,
  },
  {
    q: "What are the Agency plan's limits?",
    a: `Agency is $249/mo for 15 client workspaces. AI is included: 5,500 AI credits a month, about 5,500 chats, shared by your clients. After that, clients with their own AI key switch to it automatically and the rest go to your team until your billing date, or you add a top-up (${AI_TOPUP_LABEL}). Text alerts: 300 a month (+300 for $10).`,
  },
  {
    q: "What is founding-member pricing?",
    a: `The first ${foundingLimit()} paying workspaces get Pro for $${PLAN_PRICE.PRO.founding}, Business for $${PLAN_PRICE.BUSINESS.founding} or Agency for $${PLAN_PRICE.AGENCY.founding} a month, locked for as long as the subscription stays active, even if you switch plans. If you cancel, the founding price ends and a new subscription is at the regular price.`,
  },
  {
    q: "Can I cancel?",
    a: "Any time, from the billing page. You keep your plan until the end of the period you paid for, then drop back to Free. Nothing is deleted.",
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

export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  // An agency's custom domain is a branded client login, never our marketing page.
  if (await customHostFor((await headers()).get("host"))) redirect("/login");
  const sp = await searchParams;
  const ref = sp.ref && REF.test(sp.ref) ? sp.ref : undefined;
  const signup = ref ? `/signup?ref=${encodeURIComponent(ref)}` : "/signup";
  const signupFor = (plan: Plan) => `/signup?plan=${plan}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}`;
  const answers = parseFitAnswers(sp);
  const fit = answers ? recommendPlan(answers) : null;
  const demoKey = await getDemoWidgetKey();
  const demoEnabled = platformAiConfigured();
  const offer = await foundingOffer();
  const plans = ["FREE", "PRO", "BUSINESS", "AGENCY"] as const;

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
            $29/mo flat, unlimited seats, unlimited AI answers. Ostel answers visitors from your own pages and hands the tricky ones to a real
            person on your team.
          </p>
          {offer && foundingConfigured("PRO") && (
            <p className="mt-3 text-sm text-stone" data-testid="hero-founding">
              Founding members pay <s>${PLAN_PRICE.PRO.regular}</s> <span className="text-ember">${PLAN_PRICE.PRO.founding}/mo</span>, locked while subscribed.{" "}
              {offer.left} of {offer.limit} spots left.
            </p>
          )}
          <div className="mt-10 flex flex-wrap items-center gap-4">
            <Cta href={signup} />
            {demoEnabled && (
              <a href="#try" className="inline-block rounded-md border border-line bg-card px-5 py-3 text-sm font-medium hover:border-stone">
                Try it on your website
              </a>
            )}
            {demoKey && <span className="text-sm text-stone">Or try the chat in the corner. It&apos;s the real thing.</span>}
          </div>
        </section>

        {demoEnabled && (
          <section id="try" aria-labelledby="try-title" className="scroll-mt-6 border-t border-line py-20">
            <h2 id="try-title" className="text-3xl">
              Try it on your website
            </h2>
            <p className="mt-3 max-w-2xl text-ink/80">
              See how Ostel would answer your own customers, using only what your website says, with links to the page each answer came from.
            </p>
            <TryDemo signupHref={signup} />
          </section>
        )}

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
                  <th className="p-4 font-medium text-ink">Ostel Pro</th>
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
                  <td className="p-4 font-medium">$29 / month + a few dollars of AI usage</td>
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
            Four plans. All have unlimited seats.
          </h2>
          {offer ? (
            <p className="mt-3 max-w-2xl text-ink/80" data-testid="founding-left">
              Founding members: the first {offer.limit} paying workspaces keep a lower price for as long as they stay subscribed.{" "}
              <span className="font-medium text-ember">
                {offer.left} of {offer.limit} founding spots left.
              </span>
            </p>
          ) : null}
          <div className="mt-8 max-w-2xl">
            <PlanHelper action="/#plan-helper" answers={answers} hidden={{ ref }} />
          </div>
          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-4">
            {plans.map((plan) => {
              const founding = !!offer && plan !== "FREE" && foundingConfigured(plan);
              return (
                <PlanCard
                  key={plan}
                  plan={plan}
                  highlighted={!fit && plan === "PRO"}
                  fit={fit?.plan === plan ? fit.why : null}
                  price={
                    plan === "FREE" ? (
                      <p>
                        <span className="font-serif text-4xl">$0</span> <span className="text-sm text-stone">forever</span>
                      </p>
                    ) : (
                      <PlanPrice plan={plan} founding={founding} spots={founding ? offer : null} large />
                    )
                  }
                  cta={
                    <Cta href={signupFor(plan)} ghost={plan === "FREE"}>
                      {plan === "FREE" ? "Start free" : `Start free, then ${PLAN_LABEL[plan]}`}
                    </Cta>
                  }
                />
              );
            })}
          </div>
          <PlanTerms />
          <p className="mt-4 text-xs text-stone">
            AI credits on Business and Agency have a hard limit, so you&apos;re never charged extra. When they&apos;re used up, your own AI key takes over or
            chats go to your team. Top-ups: {AI_TOPUP_LABEL}, +300 texts for $10.
          </p>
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
          <DoorMark className="mx-auto h-10 w-10" />
          <h2 className="mt-6 text-3xl sm:text-4xl">Come on in.</h2>
          <p className="mt-3 text-ink/80">Free forever for one website. No card needed.</p>
          <div className="mt-8">
            <Cta href={signup} />
          </div>
        </section>
      </main>

      <footer className="flex flex-col gap-2 border-t border-line py-8 text-xs text-stone sm:flex-row sm:justify-between">
        <span>Ostel by Thalor Labs</span>
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/docs/api" className="hover:underline">
            API
          </Link>
          <Link href="/terms" className="hover:underline">
            Terms
          </Link>
          <Link href="/privacy" className="hover:underline">
            Privacy
          </Link>
          <a href="mailto:support@thalorlabs.app" className="hover:underline">
            support@thalorlabs.app
          </a>
        </span>
      </footer>

      {demoKey && <Script src={widgetScriptPath()} data-key={demoKey} strategy="afterInteractive" />}
    </div>
  );
}
