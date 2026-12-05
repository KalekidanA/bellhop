import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace } from "@/lib/auth";
import { agencyConfigured, stripeConfigured } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { clientLimit, getPlanLimits, PLAN_LABEL } from "@/lib/plan";
import { ActionForm } from "@/components/action-form";
import { agencyContextFor, usageSummary } from "@/lib/agency/context";
import { loadBrand } from "@/lib/agency/branding";
import { PortalButton, UpgradeButton } from "./billing-buttons";
import { buyTopup, requestSetup } from "./actions";

const money = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;

function Meter({ label, used, cap, display }: { label: string; used: number; cap: number; display: string }) {
  const pct = Math.min(100, Math.round((used / cap) * 100));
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

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string; topup?: string }> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const { checkout, topup } = await searchParams;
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
  const clients = agency ? await db.workspace.count({ where: { agencyId: workspace.id } }) : 0;
  const [widgets, pages] = await Promise.all([
    db.widget.count({ where: { workspaceId: workspace.id } }),
    db.knowledgeSource.aggregate({ where: { workspaceId: workspace.id }, _sum: { pageCount: true } }),
  ]);
  const limits = getPlanLimits(workspace);
  const pro = workspace.plan !== "FREE";
  const isAgency = workspace.plan === "AGENCY";
  const owner = membership.role === "OWNER";
  const status = workspace.subscriptionStatus;

  const rows: [string, string, string][] = [
    ["Seats", "Unlimited", ""],
    ["Widgets", cap(limits.widgets), `${widgets} in use`],
    ["Knowledge pages", cap(limits.knowledgePages), `${pages._sum.pageCount ?? 0} indexed`],
    ["Remove “Powered by Bellhop”", limits.removeBadge ? "Yes" : "No", ""],
    ["Slack alerts", limits.slackAlerts ? "Yes" : "No", ""],
    ...(isAgency
      ? ([
          ["Client workspaces", String(clientLimit(limits, workspace.agencyExtraClients)), `${clients} in use`],
          ["White-label + custom domains", "Yes, up to 5 domains", ""],
        ] as [string, string, string][])
      : []),
  ];

  return (
    <>
      <PageHeader title="Billing" description="One flat price. Unlimited seats, unlimited AI answers." />
      <div className="max-w-2xl space-y-6">
        {checkout === "success" && !pro && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">
            Thanks! Pro turns on as soon as Stripe confirms the payment, usually within a few seconds. Refresh if it hasn&apos;t yet.
          </p>
        )}
        {checkout === "success" && pro && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">Welcome to {PLAN_LABEL[workspace.plan]}. Everything is unlocked.</p>
        )}
        {checkout === "cancelled" && <p className="rounded-md border border-line bg-card px-3 py-2 text-sm text-stone">Checkout cancelled. Nothing was charged.</p>}
        {status === "past_due" && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            Your last payment failed. Stripe will retry; update your card in Manage billing to keep Pro.
          </p>
        )}

        <section className="rounded-xl border border-line bg-card p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-2xl">{PLAN_LABEL[workspace.plan]}</h2>
            <span className="text-sm text-stone">{isAgency ? `$189/mo${workspace.agencyExtraClients ? ` + ${workspace.agencyExtraClients} × $9 extra clients` : ""}` : pro ? "$19/mo flat" : "$0"}</span>
          </div>
          <p className="mt-1 text-sm text-stone" data-testid="plan-status">
            {pro && workspace.planRenewsAt
              ? workspace.cancelAtPeriodEnd
                ? `Cancels on ${day(workspace.planRenewsAt)}. You keep ${PLAN_LABEL[workspace.plan]} until then.`
                : `Renews on ${day(workspace.planRenewsAt)}.`
              : pro
                ? "Active."
                : "1 widget, 20 knowledge pages and the Bellhop badge. Unlimited seats and AI answers."}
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
              <>
                {!pro && <UpgradeButton />}
                {!pro && agencyConfigured() && <UpgradeButton plan="AGENCY" />}
                {workspace.stripeCustomerId && <PortalButton />}
              </>
            )}
          </div>
        </section>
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
            <Meter label="AI conversations" used={usage.ai.conversations} cap={usage.ai.caps.conversations} display={`${usage.ai.conversations.toLocaleString()} of ${usage.ai.caps.conversations.toLocaleString()}`} />
            <Meter label="AI cost" used={usage.ai.costMicros} cap={usage.ai.caps.costMicros} display={`${money(usage.ai.costMicros)} of ${money(usage.ai.caps.costMicros)}`} />
            <Meter label="SMS texts" used={usage.sms.used} cap={usage.sms.cap} display={`${usage.sms.used} of ${usage.sms.cap}`} />
            <p className="text-xs text-stone">
              Bellhop AI stops at whichever AI limit comes first. Then clients with their own AI key switch to it automatically; the rest go to your team (Needs human). Over 300 texts, alerts arrive by email only. You&apos;re never charged beyond what you bought.
            </p>
            {owner && stripeConfigured() && (
              <div className="flex flex-wrap gap-3">
                <ActionForm action={buyTopup} submit="AI top-up: +5,000 conversations / +$15 AI, $25" variant="ghost">
                  <input type="hidden" name="kind" value="ai" />
                </ActionForm>
                <ActionForm action={buyTopup} submit="+300 texts, $10" variant="ghost">
                  <input type="hidden" name="kind" value="sms" />
                </ActionForm>
              </div>
            )}
          </section>
        )}

        {isAgency && owner && (
          <section className="rounded-xl border border-line bg-card p-6">
            <h2 className="text-xl">Done-for-you setup</h2>
            <p className="mt-1 text-sm text-stone">We&apos;ll set up your first clients with you: brand, domain, knowledge and widgets. Tell us what you need.</p>
            <ActionForm action={requestSetup} submit="Book setup" className="mt-4 space-y-3">
              <textarea name="note" rows={3} maxLength={2000} className="w-full rounded-md border border-line bg-paper px-3 py-2 text-sm" placeholder="How many clients, which sites, best time to talk…" />
            </ActionForm>
          </section>
        )}

        {!pro && (
          <p className="text-sm text-stone">
            Pro is $19/mo for the whole team: unlimited widgets and knowledge pages, your own branding without the badge, and Slack alerts. Agency is $189/mo: 15 client workspaces, full white-label with your own domain, up to 5,000 AI conversations/month included (or $15 of AI, whichever comes first), then your own key or a top-up, plus 300 SMS alerts. Cancel anytime from Manage billing.
          </p>
        )}
      </div>
    </>
  );
}
