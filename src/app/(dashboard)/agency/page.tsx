import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { ActionForm } from "@/components/action-form";
import { switchWorkspace } from "../settings/actions";
import { getCurrentWorkspace, canManage, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientActive, clientLimit, getPlanLimits, PLAN_PRICE } from "@/lib/plan";
import { agencyContextFor } from "@/lib/agency/context";
import { inboundAddress, loadBrand } from "@/lib/agency/branding";
import {
  addClient,
  addClientSeat,
  addHostname,
  addSendingDomain,
  checkSendingDomain,
  confirmPhoneCode,
  enableInbox,
  refreshHostname,
  removeHostname,
  removeSendingDomain,
  rotateInbox,
  saveBrand,
  sendPhoneCode,
  setSmsAlerts,
  updateAccess,
} from "./actions";

export const metadata: Metadata = { title: "Agency" };

const input = "w-full rounded-md border border-line bg-paper px-3 py-2 text-sm";

function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={title.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "")} className="scroll-mt-6 rounded-xl border border-line bg-card p-6">
      <h2 className="text-xl">{title}</h2>
      {description && <p className="mt-1 text-sm text-stone">{description}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function Records({ rows }: { rows: { type: string; name: string; value: string }[] }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="text-stone">
          <tr>
            <th className="py-1 pr-3 font-normal">Type</th>
            <th className="py-1 pr-3 font-normal">Name</th>
            <th className="py-1 font-normal">Value</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {rows.map((r) => (
            <tr key={`${r.type}${r.name}${r.value}`} className="border-t border-line align-top">
              <td className="py-1 pr-3">{r.type}</td>
              <td className="break-all py-1 pr-3">{r.name}</td>
              <td className="break-all py-1">{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AgencyPage({ searchParams }: { searchParams: Promise<{ confirm?: string }> }) {
  const { workspace, membership, user } = await getCurrentWorkspace();
  const agency = await agencyContextFor(workspace.id);
  if (!agency) {
    return (
      <>
        <PageHeader title="Brand & channels" description="Your own brand, domain, support inbox and text alerts." />
        <p className="max-w-xl text-sm text-stone">
          The Business plan (${PLAN_PRICE.BUSINESS.regular}/mo) adds full white-label, your own domain, included AI (no key needed), text alerts, an email support inbox and monthly reports. The
          Agency plan (${PLAN_PRICE.AGENCY.regular}/mo) adds 15 client workspaces on one bill. Upgrade from Billing.
        </p>
      </>
    );
  }
  const isAgency = !agency.isClient && !agency.isBusiness;
  const ownsDomains = !agency.isClient;
  const admin = canManage(membership.role);
  const owner = membership.role === "OWNER";
  const brand = await loadBrand(workspace.id);
  const me = await db.user.findUnique({ where: { id: user.id }, select: { phone: true, phoneVerifiedAt: true, pendingPhone: true } });
  const sending = await db.sendingDomain.findUnique({ where: { workspaceId: workspace.id } });
  const inbox = inboundAddress(workspace.inboundToken);

  const limits = getPlanLimits(agency.agency);
  const clients = isAgency
    ? await db.workspace.findMany({ where: { agencyId: workspace.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true, createdAt: true } })
    : [];
  const members = isAgency
    ? await db.membership.findMany({ where: { workspaceId: workspace.id, role: { not: "OWNER" } }, include: { user: { select: { email: true, name: true, memberships: { select: { workspaceId: true } } } } } })
    : [];
  const hostnames = ownsDomains ? await db.customHostname.findMany({ where: { agencyId: workspace.id }, orderBy: { createdAt: "asc" } }) : [];
  const seats = clientLimit(limits, workspace.agencyExtraClients);
  const target = env().CUSTOM_HOSTNAME_TARGET ?? new URL(env().APP_URL).host;

  return (
    <>
      <PageHeader
        title={isAgency ? "Agency" : "Brand & channels"}
        description={
          isAgency ? "Clients, white-label, domains and team access." : agency.isBusiness ? "Your brand, domain, email and text alerts." : "This client's brand, email and text alerts."
        }
      />
      <div className="max-w-3xl space-y-6">
        {(await searchParams).confirm === "export" && (await stepUpNeeded()) && <StepUpCard next="/agency" what="your chat exports" />}
        {!agency.active && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            This client is paused because the agency is over its client limit. Its widgets and inbox address are off until a seat is free.
          </p>
        )}

        {isAgency && (
          <Section title="Clients" description={`${clients.length} of ${seats} client seats used (15 included${workspace.agencyExtraClients ? ` + ${workspace.agencyExtraClients} extra` : ""}).`}>
            <ul className="divide-y divide-line text-sm">
              {clients.map((c, i) => {
                const active = clientActive(limits, workspace.agencyExtraClients, i);
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {c.name} {!active && <span className="ml-1 rounded-full border border-amber/50 px-2 text-xs">paused</span>}
                    </span>
                    <span className="flex flex-wrap items-center gap-3 text-xs">
                      <a className="underline underline-offset-2" href={`/api/agency/export?workspaceId=${c.id}&kind=transcripts`}>
                        Transcripts CSV
                      </a>
                      <a className="underline underline-offset-2" href={`/api/agency/export?workspaceId=${c.id}&kind=emails`}>
                        Visitor emails CSV
                      </a>
                      <form action={switchWorkspace}>
                        <input type="hidden" name="workspaceId" value={c.id} />
                        <button className="rounded-md border border-line px-2 py-1 hover:border-stone">Open</button>
                      </form>
                    </span>
                  </li>
                );
              })}
              {!clients.length && <li className="py-2 text-stone">No clients yet.</li>}
            </ul>
            {owner && (
              <ActionForm action={addClient} submit="Add client" className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                <label className="block text-sm">
                  <span className="mb-1 block">Client name</span>
                  <input name="name" required maxLength={100} className={input} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block">Copy setup from (optional)</span>
                  <select name="cloneFrom" className={input} defaultValue="">
                    <option value="">Start fresh</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </ActionForm>
            )}
            <p className="text-xs text-stone">Copying a setup brings widget settings, the AI prompt, brand and alert channels. Knowledge and AI keys are never copied.</p>
            {owner && clients.length >= seats && (
              <ActionForm action={addClientSeat} submit="Add a client seat, $9/mo" variant="ghost" />
            )}
          </Section>
        )}

        {isAgency && members.length > 0 && (
          <Section title="Team access" description="Choose which clients each agency member can open. You (the owner) are on every client.">
            {members.map((m) => {
              const has = new Set(m.user.memberships.map((x) => x.workspaceId));
              return (
                <ActionForm key={m.id} action={updateAccess} submit="Save access" variant="ghost" className="space-y-2 border-t border-line pt-3">
                  <input type="hidden" name="membershipId" value={m.id} />
                  <p className="text-sm font-medium">
                    {m.user.name ?? m.user.email} <span className="text-xs text-stone">({m.role.toLowerCase()})</span>
                  </p>
                  <select name="mode" defaultValue={m.allClients ? "all" : clients.some((c) => has.has(c.id)) ? "some" : "none"} className={input} disabled={!owner}>
                    <option value="all">All clients (including new ones)</option>
                    <option value="some">Only the clients ticked below</option>
                    <option value="none">No clients</option>
                  </select>
                  <div className="flex flex-wrap gap-3 text-sm">
                    {clients.map((c) => (
                      <label key={c.id} className="flex items-center gap-1">
                        <input type="checkbox" name="clientIds" value={c.id} defaultChecked={has.has(c.id)} disabled={!owner} /> {c.name}
                      </label>
                    ))}
                  </div>
                </ActionForm>
              );
            })}
          </Section>
        )}

        {admin && (
          <Section
            title="Brand"
            description={
              isAgency
                ? "Shown to clients and their visitors instead of Ostel. Clients use this unless they set their own."
                : agency.isBusiness
                  ? "Shown to your visitors and team instead of Ostel."
                  : "Leave blank to use the agency's brand."
            }
          >
            <ActionForm action={saveBrand} submit="Save brand" variant="ghost">
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-sm">
                  <span className="mb-1 block">Name</span>
                  <input name="brandName" defaultValue={workspace.brandName ?? ""} maxLength={60} className={input} placeholder={brand.name} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block">Logo URL (https)</span>
                  <input name="brandLogoUrl" defaultValue={workspace.brandLogoUrl ?? ""} className={input} />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block">Color</span>
                  <input name="brandColor" defaultValue={workspace.brandColor ?? ""} placeholder="#D9572B" className={input} />
                </label>
              </div>
            </ActionForm>
          </Section>
        )}

        {ownsDomains && admin && (
          <Section
            title={limits.customHostnames === 1 ? "Custom domain" : "Custom domains"}
            description={
              isAgency
                ? `Serve the widget, its API and your clients' login from your own domain. Up to ${limits.customHostnames}.`
                : "Serve the widget, its API and your team's login from your own domain. One included."
            }
          >
            {hostnames.map((h) => (
              <div key={h.id} className="space-y-2 border-t border-line pt-3">
                <p className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{h.hostname}</span>
                  <span className={`rounded-full border px-2 text-xs ${h.status === "active" && h.sslStatus === "active" ? "border-moss text-moss" : "border-amber"}`}>
                    {h.status === "active" && h.sslStatus === "active" ? "Verified" : `Pending (${h.status}${h.sslStatus ? `, SSL ${h.sslStatus}` : ""})`}
                  </span>
                </p>
                {h.lastError && <p className="text-xs text-ember-dark">{h.lastError}</p>}
                <Records
                  rows={[
                    { type: "CNAME", name: h.hostname, value: target },
                    ...(h.ownershipName && h.ownershipValue ? [{ type: "TXT", name: h.ownershipName, value: h.ownershipValue }] : []),
                    ...(h.sslTxtName && h.sslTxtValue ? [{ type: "TXT", name: h.sslTxtName, value: h.sslTxtValue }] : []),
                  ]}
                />
                {h.status === "active" && (
                  <p className="text-xs text-stone">
                    {isAgency ? "Client login" : "Login"}: https://{h.hostname}/login · Widget: <code>&lt;script src=&quot;https://{h.hostname}/widget.js&quot; data-key=&quot;…&quot; async&gt;&lt;/script&gt;</code>
                  </p>
                )}
                <div className="flex gap-3">
                  <ActionForm action={refreshHostname} submit="Check status" variant="ghost">
                    <input type="hidden" name="id" value={h.id} />
                  </ActionForm>
                  <ActionForm action={removeHostname} submit="Remove" variant="ghost">
                    <input type="hidden" name="id" value={h.id} />
                  </ActionForm>
                </div>
              </div>
            ))}
            {hostnames.length < limits.customHostnames && (
              <ActionForm action={addHostname} submit="Add domain" className="flex flex-wrap items-end gap-3">
                <label className="block flex-1 text-sm">
                  <span className="mb-1 block">Hostname</span>
                  <input name="hostname" placeholder="support.youragency.com" required className={input} />
                </label>
              </ActionForm>
            )}
          </Section>
        )}

        {admin && (
          <Section title="Sending domain" description="Alerts, reports and email replies go out from this domain once it's verified. One per workspace.">
            {sending ? (
              <>
                <p className="text-sm">
                  <span className="font-medium">{sending.domain}</span> · <span className="text-stone">{sending.status}</span>
                </p>
                <Records rows={((sending.records as { type: string; name: string; value: string }[] | null) ?? []).map((r) => ({ type: r.type, name: r.name, value: r.value }))} />
                <div className="flex gap-3">
                  <ActionForm action={checkSendingDomain} submit="Verify / refresh" variant="ghost" />
                  <ActionForm action={removeSendingDomain} submit="Remove" variant="ghost" />
                </div>
              </>
            ) : (
              <ActionForm action={addSendingDomain} submit="Add domain" className="flex flex-wrap items-end gap-3">
                <label className="block flex-1 text-sm">
                  <span className="mb-1 block">Domain</span>
                  <input name="domain" placeholder="mail.client.com" required className={input} />
                </label>
              </ActionForm>
            )}
          </Section>
        )}

        {admin && (
          <Section title="Support inbox" description="Forward your support address here. Emails land in this inbox; the AI answers by email using your included AI.">
            {inbox ? (
              <>
                <p className="break-all rounded-md border border-line bg-paper px-3 py-2 font-mono text-sm">{inbox}</p>
                <ActionForm action={rotateInbox} submit="Create a new address" variant="ghost" />
              </>
            ) : env().INBOUND_EMAIL_DOMAIN ? (
              <ActionForm action={enableInbox} submit="Turn on the support inbox" />
            ) : (
              <p className="text-sm text-stone">Inbound email isn&apos;t set up on this server (INBOUND_EMAIL_DOMAIN).</p>
            )}
          </Section>
        )}

        {agency.isBusiness && admin && (
          <Section title="Exports" description="Download every conversation or the visitor emails you've captured.">
            <p className="flex flex-wrap gap-4 text-sm">
              <a className="underline underline-offset-2" href={`/api/agency/export?workspaceId=${workspace.id}&kind=transcripts`}>
                Transcripts CSV
              </a>
              <a className="underline underline-offset-2" href={`/api/agency/export?workspaceId=${workspace.id}&kind=emails`}>
                Visitor emails CSV
              </a>
            </p>
          </Section>
        )}

        <Section
          title="My text alerts"
          description={`Get a text when a chat here needs a human. Texts come from ${agency.isBusiness ? `your plan's ${agency.base.sms} a month` : "your agency's monthly pool"}.`}
        >
          {me?.phoneVerifiedAt ? (
            <>
              <p className="text-sm">
                Verified: <span className="font-mono">{me.phone}</span> · {membership.smsAlerts ? "on for this workspace" : "off for this workspace"}
              </p>
              <ActionForm action={setSmsAlerts} submit={membership.smsAlerts ? "Turn off" : "Turn on"} variant="ghost">
                <input type="hidden" name="on" value={membership.smsAlerts ? "0" : "1"} />
              </ActionForm>
            </>
          ) : null}
          <ActionForm action={sendPhoneCode} submit={me?.phoneVerifiedAt ? "Change number" : "Send code"} variant="ghost" className="flex flex-wrap items-end gap-3">
            <label className="block flex-1 text-sm">
              <span className="mb-1 block">Mobile number</span>
              <input name="phone" type="tel" placeholder="+15551234567" defaultValue={me?.pendingPhone ?? ""} required className={input} />
            </label>
          </ActionForm>
          {me?.pendingPhone && (
            <ActionForm action={confirmPhoneCode} submit="Verify" className="flex flex-wrap items-end gap-3">
              <label className="block text-sm">
                <span className="mb-1 block">6-digit code</span>
                <input name="code" inputMode="numeric" pattern="\d{6}" required className={input} />
              </label>
            </ActionForm>
          )}
        </Section>
      </div>
    </>
  );
}
