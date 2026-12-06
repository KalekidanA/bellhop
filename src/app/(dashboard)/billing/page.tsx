import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { foundingConfigured, foundingOffer, planConfigured, stripeConfigured } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { clientLimit, getPlanLimits, isPaid, PAID_PLANS, PLAN_LABEL } from "@/lib/plan";
import { AI_TOPUP_LABEL, creditsLabel, creditsNote, creditsUsed, price, resetDate } from "@/lib/pricing";
import { allowancePercent, chatsLeft as chatsLeftFor } from "@/lib/agency/quota";
import { PlanCard, PlanHelper, PlanTerms } from "@/components/plan-cards";
import { parseFitAnswers, parsePlanParam, recommendPlan } from "@/lib/plan-fit";
import Link from "next/link";
import { PlanPrice } from "@/components/plan-price";
import { ActionForm } from "@/components/action-form";
import { agencyContextFor, usageSummary } from "@/lib/agency/context";
import { loadBrand } from "@/lib/agency/branding";
import { PortalButton, UpgradeButton } from "./billing-buttons";
import { buyTopup, requestSetup } from "./actions";

function Meter({ label, pct, display }: { label: string; pct: number; display: string }) {
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-stone">{display}</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-line" role="meter" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-2 rounded-full ${pct >= 100 ? "bg-ember" : pct >= 80 ? "bg-amber" : "bg-moss"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export const metadata: Metadata = { title: "Billing" };

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const cap = (n: number) => (n === Infinity ? "Unlimited" : String(n));

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const sp = await searchParams;
  if (membership.role === "OWNER" && !workspace.agencyId && (await stepUpNeeded()))
    return (
      <>
        <PageHeader title="Billing" />
        <StepUpCard next={`/billing?${new URLSearchParams(Object.entries(sp).filter((e): e is [string, string] => typeof e[1] === "string"))}`} what="your billing" />
      </>
    );
  const { checkout, topup } = sp;
  const answers = parseFitAnswers(sp);
  const fit = answers ? recommendPlan(answers) : null;
  const wanted = parsePlanParam(sp.plan);
  if (workspace.agencyId) {
    const brand = await loadBrand(workspace.id);
    return (
      <>
        <PageHeader title="Billing" />
        <p className="max-w-xl text-sm text-stone">This workspace is managed and billed by {brand.whiteLabel ? brand.name : "your agency"}. Contact them about your plan.</p>
      </>
    );
  }
  const agency = await agencyContextFor(workspace.id);
  const usage = agency ? await usageSummary(agency) : null;
  const aiPct = usage ? allowancePercent(usage.ai.credits, usage.ai.cap) : 0;
  const chatsLeft = usage ? chatsLeftFor(usage.ai, usage.ai.cap) : 0;
  const clients = agency ? await db.workspace.count({ where: { agencyId: workspace.id } }) : 0;
  const [widgets, pages] = await Promise.all([
    db.widget.count({ where: { workspaceId: workspace.id } }),
    db.knowledgeSource.aggregate({ where: { workspaceId: workspace.id }, _sum: { pageCount: true } }),
  ]);
  const limits = getPlanLimits(workspace);
  const paidPlan = isPaid(workspace.plan) ? workspace.plan : null;
  const pro = !!paidPlan;
  const isAgency = workspace.plan === "AGENCY";
  const extras = !!agency;
  const offer = pro ? null : await foundingOffer();
  const planPrice = paidPlan ? `${price(paidPlan, workspace.founding)}/mo` : "$0";
  const owner = membership.role === "OWNER";
  const status = workspace.subscriptionStatus;

  const rows: [string, string, string][] = [
    ["Seats", "Unlimited", ""],
    ["Widgets", cap(limits.widgets), `${widgets} in use`],
    ["Knowledge pages", cap(limits.knowledgePages), `${pages._sum.pageCount ?? 0} indexed`],
    ["Remove “Powered by Ostel”", limits.removeBadge ? "Yes" : "No", ""],
    ["Slack alerts", limits.slackAlerts ? "Yes" : "No", ""],
    ...(isAgency ? ([["Client workspaces", String(clientLimit(limits, workspace.agencyExtraClients)), `${clients} in use`]] as [string, string, string][]) : []),
    ...(extras
      ? ([
          ["White-label + custom domains", `Yes, ${limits.customHostnames === 1 ? "1 domain" : `up to ${limits.customHostnames} domains`}`, ""],
          ["AI credits", creditsLabel(limits.includedAiCredits), ""],
          ["Text alerts per month", String(limits.smsPerMonth), ""],
        ] as [string, string, string][])
      : []),
  ];

  return (
    <>
      <PageHeader title="Billing" description="One flat price. Unlimited team members, unlimited AI answers." />
      <div className="max-w-2xl space-y-6">
        {checkout === "success" && !pro && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">
            Thanks! Your plan turns on as soon as Stripe confirms the payment, usually within a few seconds. Refresh if it hasn&apos;t yet.
          </p>
        )}
        {checkout === "success" && pro && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">Welcome to {PLAN_LABEL[workspace.plan]}. Everything is unlocked.</p>
        )}
        {checkout === "cancelled" && <p className="rounded-md border border-line bg-card px-3 py-2 text-sm text-stone">Checkout cancelled. Nothing was charged.</p>}
        {status === "past_due" && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            Your last payment failed. Stripe will retry; update your card in Manage billing to keep your plan.
          </p>
        )}

        <section className="rounded-xl border border-line bg-card p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-2xl">
              {PLAN_LABEL[workspace.plan]}
              {workspace.founding && pro && (
                <span className="ml-2 rounded-full border border-ember px-2 py-0.5 align-middle font-sans text-xs text-ember" data-testid="founding-badge">
                  Founding member
                </span>
              )}
            </h2>
            <span className="text-sm text-stone">
              {planPrice}
              {isAgency && workspace.agencyExtraClients ? ` + ${workspace.agencyExtraClients} × $9 extra clients` : pro ? " flat" : ""}
            </span>
          </div>
          <p className="mt-1 text-sm text-stone" data-testid="plan-status">
            {pro && workspace.planRenewsAt
              ? workspace.cancelAtPeriodEnd
                ? `Cancels on ${day(workspace.planRenewsAt)}. You keep ${PLAN_LABEL[workspace.plan]} until then.`
                : `Renews on ${day(workspace.planRenewsAt)}.`
              : pro
                ? "Active."
                : "1 widget, 20 knowledge pages and the Ostel badge. Unlimited seats and AI answers."}
            {workspace.founding && pro && " Your founding price is locked for as long as this subscription stays active, including plan switches."}
          </p>

          <table className="mt-5 w-full text-sm">
            <tbody>
              {rows.map(([label, value, usage]) => (
                <tr key={label} className="border-t border-line">
                  <td className="py-2">{label}</td>
                  <td className="py-2 text-right font-medium">{value}</td>
                  <td className="w-28 py-2 text-right text-xs text-stone">{usage}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-6 flex flex-wrap gap-3">
            {!owner ? (
              <p className="text-sm text-stone">Only the workspace owner can change billing.</p>
            ) : !stripeConfigured() ? (
              <p className="text-sm text-stone">Billing isn&apos;t set up on this server (STRIPE_SECRET_KEY / STRIPE_PRICE_PRO).</p>
            ) : (
              workspace.stripeCustomerId && <PortalButton />
            )}
          </div>
        </section>

        {owner && stripeConfigured() && (
          <section aria-labelledby="plans" className="space-y-4" data-testid="plans">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="plans" className="text-xl">
                {pro ? "Change plan" : "Plans"}
              </h2>
              {offer && (
                <span className="text-sm text-ember" data-testid="founding-left">
                  {offer.left} of {offer.limit} founding spots left
                </span>
              )}
            </div>
            <PlanHelper action="/billing#plan-helper" answers={answers} />
            <div className="grid gap-4 sm:grid-cols-3">
              {PAID_PLANS.filter(planConfigured).map((plan) => {
                const current = workspace.plan === plan;
                // Founding members keep founding prices on every plan; new subscribers see them while places last.
                const founding = pro ? workspace.founding : !!offer && foundingConfigured(plan);
                return (
                  <PlanCard
                    key={plan}
                    plan={plan}
                    compact
                    highlighted={current || (!fit && wanted === plan)}
                    fit={fit?.plan === plan ? fit.why : null}
                    price={<PlanPrice plan={plan} founding={founding} spots={pro ? null : offer} />}
                    cta={
                      current ? (
                        <p className="text-sm text-stone">Current plan</p>
                      ) : (
                        <UpgradeButton
                          plan={plan}
                          primary={(fit?.plan ?? wanted ?? (pro ? null : "PRO")) === plan}
                          label={`${pro ? "Switch" : "Upgrade"} to ${PLAN_LABEL[plan]}`}
                        />
                      )
                    }
                  />
                );
              })}
            </div>
            <PlanTerms />
            <p className="text-xs text-stone">
              {pro
                ? "Switching is prorated. To cancel or update your card, use Manage billing. Cancelling ends founding pricing; resubscribing later is at the regular price."
                : offer
                  ? `The first ${offer.limit} paying workspaces keep the founding price for as long as their subscription stays active. Cancel anytime.`
                  : "Cancel anytime from Manage billing."}
            </p>
          </section>
        )}
        {topup === "success" && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">Top-up paid. It applies as soon as Stripe confirms, usually within seconds.</p>
        )}

        {usage && (
          <section className="space-y-4 rounded-xl border border-line bg-card p-6" data-testid="usage">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl">This period&apos;s usage</h2>
              <span className="text-xs text-stone">
                {day(usage.period.start)} – {day(usage.period.end)} (resets on your billing date)
              </span>
            </div>
            <div id="ai-allowance" className="scroll-mt-6 space-y-2">
              <Meter label="AI credits" pct={aiPct} display={creditsUsed(usage.ai.credits, usage.ai.cap)} />
              <p className="text-sm" data-testid="chats-left">
                {aiPct >= 100 ? "Used up for this month." : `≈ ${chatsLeft.toLocaleString("en-US")} chats left`}
                <span className="text-stone"> · starts fresh on {resetDate(usage.period.end)}</span>
              </p>
              <p className="text-xs text-stone">{creditsNote(limits.includedAiCredits)}</p>
            </div>
            {aiPct >= 100 && (
              <div role="status" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
                <p>Your chat still works: visitors are connected with your team. To get AI answers back, pick one:</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  <li>Add a top-up below ({AI_TOPUP_LABEL}).</li>
                  <li>
                    <Link href="/ai-key" className="text-ember underline underline-offset-2">
                      Connect your own AI key
                    </Link>
                    {isAgency ? " in a client's workspace" : ""}.
                  </li>
                  <li>Or wait: it starts fresh on {resetDate(usage.period.end)}.</li>
                </ol>
              </div>
            )}
            <Meter label="Text alerts" pct={Math.min(100, Math.round((usage.sms.used / usage.sms.cap) * 100))} display={`${usage.sms.used} of ${usage.sms.cap}`} />
            <p className="text-xs text-stone">
              When the AI credits are used up, {isAgency ? "clients with their own AI key switch to it automatically; the rest go" : "your own AI key takes over if you've connected one; otherwise chats go"} to your team.
              Over {usage.sms.cap} texts, alerts arrive by email only. You&apos;re never charged beyond what you bought.
            </p>
            {owner && stripeConfigured() && (
              <div className="flex flex-wrap gap-3">
                <ActionForm action={buyTopup} submit={`AI top-up: ${AI_TOPUP_LABEL}`} variant="ghost">
                  <input type="hidden" name="kind" value="ai" />
                </ActionForm>
                <ActionForm action={buyTopup} submit="+300 texts, $10" variant="ghost">
                  <input type="hidden" name="kind" value="sms" />
                </ActionForm>
              </div>
            )}
          </section>
        )}

        {extras && owner && (
          <section className="rounded-xl border border-line bg-card p-6">
            <h2 className="text-xl">Done-for-you setup</h2>
            <p className="mt-1 text-sm text-stone">
              We&apos;ll set {isAgency ? "up your first clients" : "everything up"} with you: brand, domain, knowledge and widgets. Tell us what you need.
            </p>
            <ActionForm action={requestSetup} submit="Book setup" className="mt-4 space-y-3">
              <textarea name="note" rows={3} maxLength={2000} className="w-full rounded-md border border-line bg-paper px-3 py-2 text-sm" placeholder="How many clients, which sites, best time to talk…" />
            </ActionForm>
          </section>
        )}

      </div>
    </>
  );
}
