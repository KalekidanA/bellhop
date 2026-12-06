import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { db } from "@/lib/db";
import { deleteEndpoint, retryDelivery, revokeApiKey } from "./actions";
import { EndpointControls, NewEndpointForm, NewKeyForm } from "./forms";

export const metadata: Metadata = { title: "Developers" };

const fmt = (d: Date | null) => (d ? d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" }) + " UTC" : "never");

const STATUS_STYLE = { SUCCEEDED: "border-moss/40 text-moss", PENDING: "border-amber/50 text-ink", FAILED: "border-ember/40 text-ember-dark" } as const;
const STATUS_TEXT = { SUCCEEDED: "Delivered", PENDING: "Retrying", FAILED: "Failed" } as const;

export default async function DevelopersPage() {
  const { workspace, membership } = await getCurrentWorkspace();
  const manage = canManage(membership.role);
  if (!manage)
    return (
      <>
        <PageHeader title="Developers" />
        <p className="max-w-xl text-sm text-stone">Only owners and admins can manage API keys and webhooks. The API is documented at <Link href="/docs/api" className="underline">/docs/api</Link>.</p>
      </>
    );
  if (await stepUpNeeded())
    return (
      <>
        <PageHeader title="Developers" />
        <StepUpCard next="/developers" what="your API keys" />
      </>
    );
  const [keys, endpoints, deliveries] = await Promise.all([
    db.apiKey.findMany({ where: { workspaceId: workspace.id }, orderBy: [{ revokedAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }], take: 50 }),
    db.webhookEndpoint.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "asc" }, select: { id: true, url: true, events: true, enabled: true } }),
    db.webhookDelivery.findMany({
      where: { endpoint: { workspaceId: workspace.id } },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { id: true, type: true, status: true, attempts: true, responseStatus: true, error: true, nextAttemptAt: true, createdAt: true, endpoint: { select: { url: true } } },
    }),
  ]);
  return (
    <>
      <PageHeader title="Developers" description="Connect this workspace to your own tools, Zapier or Make." />
      <div className="grid max-w-3xl gap-6">
        <p className="text-sm">
          Read the <Link href="/docs/api" className="font-medium text-ember underline-offset-2 hover:underline">API &amp; webhooks guide</Link> for curl examples and Zapier/Make steps.
        </p>

        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">API keys</h2>
          <p className="mb-4 text-sm text-stone">Each key works for this workspace only. We keep only a fingerprint, so a key is shown once. Limit: 60 requests a minute per key.</p>
          {keys.length ? (
            <ul className="mb-4 divide-y divide-line text-sm">
              {keys.map((k) => (
                <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                  <span className="font-medium">{k.name}</span>
                  <code className="text-xs text-stone">{k.prefix}…</code>
                  <span className="rounded-full border border-line px-2 py-0.5 text-xs">{k.scope === "WRITE" ? "Read & write" : "Read only"}</span>
                  <span className="text-xs text-stone">Last used {fmt(k.lastUsedAt)}</span>
                  {k.revokedAt ? (
                    <span className="ml-auto text-xs text-stone">Revoked</span>
                  ) : (
                    <form action={revokeApiKey} className="ml-auto">
                      <input type="hidden" name="id" value={k.id} />
                      <button className="text-xs text-ember underline underline-offset-2">Revoke</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-sm text-stone">No keys yet.</p>
          )}
          <NewKeyForm />
        </section>

        <section className="rounded-xl border border-line bg-card p-5">
          <h2 className="mb-1 text-lg">Event webhooks</h2>
          <p className="mb-4 text-sm text-stone">
            We POST a signed JSON event to your URL when something happens. Failed deliveries are retried 5 more times over about 8 hours (1 min, 5 min, 30 min, 2 h, 6 h).
          </p>
          {endpoints.length > 0 && (
            <ul className="mb-4 space-y-4">
              {endpoints.map((e) => (
                <li key={e.id} className="space-y-3 rounded-lg border border-line p-4">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate font-medium">{e.url}</span>
                    {!e.enabled && <span className="rounded-full border border-line px-2 py-0.5 text-xs text-stone">Off</span>}
                    <form action={deleteEndpoint}>
                      <input type="hidden" name="id" value={e.id} />
                      <button className="text-xs text-ember underline underline-offset-2">Remove</button>
                    </form>
                  </div>
                  <EndpointControls id={e.id} events={e.events} enabled={e.enabled} />
                </li>
              ))}
            </ul>
          )}
          <NewEndpointForm />
        </section>

        {endpoints.length > 0 && (
          <section className="rounded-xl border border-line bg-card p-5">
            <h2 className="mb-1 text-lg">Delivery log</h2>
            <p className="mb-4 text-sm text-stone">The last 30 deliveries. Reload the page to refresh.</p>
            {deliveries.length ? (
              <ul className="divide-y divide-line text-sm">
                {deliveries.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLE[d.status]}`}>{d.status === "PENDING" && d.attempts === 0 ? "Sending" : STATUS_TEXT[d.status]}</span>
                    <code className="text-xs">{d.type}</code>
                    <span className="min-w-0 max-w-full truncate text-xs text-stone sm:max-w-56">{d.endpoint.url}</span>
                    <span className="text-xs text-stone">
                      {fmt(d.createdAt)} · {d.attempts} {d.attempts === 1 ? "try" : "tries"}
                      {d.responseStatus ? ` · HTTP ${d.responseStatus}` : ""}
                      {d.status === "PENDING" && d.nextAttemptAt ? ` · next ${fmt(d.nextAttemptAt)}` : ""}
                    </span>
                    {(d.status === "FAILED" || (d.status === "PENDING" && d.nextAttemptAt)) && (
                      <form action={retryDelivery} className="ml-auto">
                        <input type="hidden" name="id" value={d.id} />
                        <button className="text-xs underline underline-offset-2">Retry now</button>
                      </form>
                    )}
                    {d.error && d.status !== "SUCCEEDED" && <p className="w-full text-xs text-ember-dark">{d.error}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-stone">Nothing sent yet. Use “Send test event” to try it.</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
