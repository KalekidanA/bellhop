import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace } from "@/lib/auth";
import { stripeConfigured } from "@/lib/billing/stripe";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/plan";
import { PortalButton, UpgradeButton } from "./billing-buttons";

export const metadata: Metadata = { title: "Billing" };

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const cap = (n: number) => (n === Infinity ? "Unlimited" : String(n));

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const { checkout } = await searchParams;
  const [widgets, pages] = await Promise.all([
    db.widget.count({ where: { workspaceId: workspace.id } }),
    db.knowledgeSource.aggregate({ where: { workspaceId: workspace.id }, _sum: { pageCount: true } }),
  ]);
  const limits = getPlanLimits(workspace);
  const pro = workspace.plan === "PRO";
  const owner = membership.role === "OWNER";
  const status = workspace.subscriptionStatus;

  const rows: [string, string, string][] = [
    ["Seats", "Unlimited", ""],
    ["Widgets", cap(limits.widgets), `${widgets} in use`],
    ["Knowledge pages", cap(limits.knowledgePages), `${pages._sum.pageCount ?? 0} indexed`],
    ["Remove “Powered by Bellhop”", limits.removeBadge ? "Yes" : "No", ""],
    ["Slack alerts", limits.slackAlerts ? "Yes" : "No", ""],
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
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">Welcome to Pro. Everything is unlocked.</p>
        )}
        {checkout === "cancelled" && <p className="rounded-md border border-line bg-card px-3 py-2 text-sm text-stone">Checkout cancelled. Nothing was charged.</p>}
        {status === "past_due" && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            Your last payment failed. Stripe will retry; update your card in Manage billing to keep Pro.
          </p>
        )}

        <section className="rounded-xl border border-line bg-card p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-2xl">{pro ? "Pro" : "Free"}</h2>
            <span className="text-sm text-stone">{pro ? "$19/mo flat" : "$0"}</span>
          </div>
          <p className="mt-1 text-sm text-stone" data-testid="plan-status">
            {pro && workspace.planRenewsAt
              ? workspace.cancelAtPeriodEnd
                ? `Cancels on ${day(workspace.planRenewsAt)}. You keep Pro until then.`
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
                {workspace.stripeCustomerId && <PortalButton />}
              </>
            )}
          </div>
        </section>
        {!pro && (
          <p className="text-sm text-stone">
            Pro is $19/mo for the whole team: unlimited widgets and knowledge pages, your own branding without the badge, and Slack alerts. Cancel anytime from Manage billing.
          </p>
        )}
      </div>
    </>
  );
}
