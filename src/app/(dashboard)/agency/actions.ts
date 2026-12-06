"use server";

import { revalidatePath } from "next/cache";
import { purgeWidgetConfig } from "@/lib/widget-config-cache";
import { z } from "zod";
import { requireRole, getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { redactError } from "@/lib/ai/keys";
import { canAddHostname, getPlanLimits } from "@/lib/plan";
import { addExtraClientSeat, StripeError } from "@/lib/billing/stripe";
import { createClient, newInboundToken, setClientAccess } from "@/lib/agency/clients";
import { agencyContextFor } from "@/lib/agency/context";
import { normalizeHostname, ownsHostname } from "@/lib/agency/hostnames";
import { CloudflareError, createHostname, deleteHostname, getHostname, hostnameFields } from "@/lib/agency/cloudflare";
import { createDomain, deleteDomain, getDomain, ResendError, verifyDomain } from "@/lib/agency/resend";
import { confirmPhoneVerification, startPhoneVerification } from "@/lib/agency/sms";
import { normalizePhone } from "@/lib/agency/twilio";
import type { FormState } from "../../(auth)/actions";

const id = z.string().min(1).max(64);
const done = (ok: string): FormState => {
  revalidatePath("/agency");
  return { ok };
};

/** The current workspace must be an Agency (not a client) and the caller at least `role` in it. */
async function requireAgency(role: "OWNER" | "ADMIN" = "ADMIN") {
  const ctx = await requireRole(role);
  if (ctx.workspace.plan !== "AGENCY" || ctx.workspace.agencyId) throw new Error("Switch to your agency workspace first.");
  return ctx;
}

/** Custom domains: an Agency (not a client) or a Business workspace. */
async function requireDomainOwner() {
  const ctx = await requireRole("ADMIN");
  const plan = ctx.workspace.plan;
  if ((plan !== "AGENCY" && plan !== "BUSINESS") || ctx.workspace.agencyId) throw new Error("Custom domains are part of the Business and Agency plans.");
  return ctx;
}

/** The current workspace has Business/Agency extras (Business, agency or an active client) and the caller is an admin. */
async function requireAgencyWorkspace() {
  const ctx = await requireRole("ADMIN");
  const agency = await agencyContextFor(ctx.workspace.id);
  if (!agency?.active) throw new Error("This needs the Business or Agency plan.");
  return { ...ctx, agency };
}

// ---- Clients ----

export async function addClient(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, user } = await requireAgency("OWNER");
  const name = z.string().trim().min(1, "Give the client a name.").max(100).safeParse(form.get("name"));
  if (!name.success) return { error: name.error.issues[0]?.message };
  const clone = form.get("cloneFrom");
  const res = await createClient({ agencyId: workspace.id, ownerId: user.id, name: name.data, cloneFromId: typeof clone === "string" && clone ? id.parse(clone) : null });
  if ("error" in res) return { error: "You've used every client seat. Add a seat ($9/mo) below, then try again." };
  return done(`${name.data} is ready. Switch to it from Settings or the client list.`);
}

export async function addClientSeat(): Promise<FormState> {
  const { workspace } = await requireAgency("OWNER");
  if (!workspace.stripeSubscriptionId) return { error: "Subscribe to the Agency plan first." };
  try {
    await addExtraClientSeat({ subscriptionId: workspace.stripeSubscriptionId, itemId: workspace.agencyExtraItemId, current: workspace.agencyExtraClients, agencyId: workspace.id });
  } catch (e) {
    if (!(e instanceof StripeError)) console.error("[seat]", redactError(e));
    return { error: e instanceof StripeError ? e.message : "We couldn't reach Stripe. Try again." };
  }
  return done("Seat added. It shows up here as soon as Stripe confirms (a few seconds).");
}

export async function updateAccess(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireAgency("OWNER");
  const mode = z.enum(["all", "some", "none"]).parse(form.get("mode"));
  const ok = await setClientAccess({
    agencyId: workspace.id,
    membershipId: id.parse(form.get("membershipId")),
    mode,
    clientIds: form.getAll("clientIds").map((v) => id.parse(v)),
  });
  return ok ? done("Access updated.") : { error: "That member can't be changed." };
}

// ---- Brand (agency default, or a client's own) ----

const brandSchema = z.object({
  brandName: z.string().trim().max(60),
  brandLogoUrl: z.union([z.literal(""), z.string().trim().url().max(500).refine((u) => u.startsWith("https://"), "Logo URL must start with https://")]),
  brandColor: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color must look like #D9572B")]),
});

export async function saveBrand(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  const parsed = brandSchema.safeParse(Object.fromEntries(["brandName", "brandLogoUrl", "brandColor"].map((k) => [k, String(form.get(k) ?? "")])));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const d = parsed.data;
  await db.workspace.update({ where: { id: workspace.id }, data: { brandName: d.brandName || null, brandLogoUrl: d.brandLogoUrl || null, brandColor: d.brandColor || null } });
  purgeWidgetConfig();
  revalidatePath("/", "layout");
  return { ok: "Brand saved." };
}

// ---- Custom domains (Cloudflare for SaaS) ----

export async function addHostname(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireDomainOwner();
  const host = normalizeHostname(String(form.get("hostname") ?? ""), new URL(appUrl()).host);
  if (!host) return { error: "Enter a hostname you own, like support.youragency.com." };
  const count = await db.customHostname.count({ where: { agencyId: workspace.id } });
  const max = getPlanLimits(workspace).customHostnames;
  if (!canAddHostname(getPlanLimits(workspace), count)) return { error: max === 1 ? "Your plan includes one custom domain. Remove it to add another." : `You can connect up to ${max} domains.` };
  if (await db.customHostname.findUnique({ where: { hostname: host } })) return { error: "That hostname is already connected." };
  try {
    const cf = await createHostname(host);
    await db.customHostname.create({ data: { agencyId: workspace.id, hostname: host, ...hostnameFields(cf) } });
  } catch (e) {
    return { error: e instanceof CloudflareError ? e.message : "We couldn't reach Cloudflare. Try again." };
  }
  return done(`${host} added. Add the DNS records below.`);
}

export async function refreshHostname(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireDomainOwner();
  const row = await db.customHostname.findUnique({ where: { id: id.parse(form.get("id")) } });
  if (!ownsHostname(row, workspace.id) || !row?.cloudflareId) return { error: "Domain not found." };
  try {
    await db.customHostname.update({ where: { id: row.id }, data: hostnameFields(await getHostname(row.cloudflareId)) });
  } catch (e) {
    return { error: e instanceof CloudflareError ? e.message : "We couldn't reach Cloudflare. Try again." };
  }
  return done("Status refreshed.");
}

export async function removeHostname(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireDomainOwner();
  const row = await db.customHostname.findUnique({ where: { id: id.parse(form.get("id")) } });
  if (!ownsHostname(row, workspace.id) || !row) return { error: "Domain not found." };
  if (row.cloudflareId) await deleteHostname(row.cloudflareId).catch((e) => console.error("[cf]", redactError(e)));
  await db.customHostname.delete({ where: { id: row.id } });
  return done("Domain removed.");
}

// ---- Sending domain (Resend), one per workspace ----

const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export async function addSendingDomain(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  const domain = String(form.get("domain") ?? "").trim().toLowerCase();
  if (!DOMAIN.test(domain)) return { error: "Enter a domain like acme.com or mail.acme.com." };
  if (await db.sendingDomain.findUnique({ where: { workspaceId: workspace.id } })) return { error: "This workspace already has a sending domain. Remove it first." };
  if (await db.sendingDomain.findUnique({ where: { domain } })) return { error: "That domain is already in use." };
  try {
    const d = await createDomain(domain);
    await db.sendingDomain.create({ data: { workspaceId: workspace.id, domain, resendId: d.id, status: d.status, records: d.records ?? [] } });
  } catch (e) {
    return { error: e instanceof ResendError ? e.message : "We couldn't reach the email provider. Try again." };
  }
  return done("Domain added. Add the DNS records below, then verify.");
}

export async function checkSendingDomain(): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  const row = await db.sendingDomain.findUnique({ where: { workspaceId: workspace.id } });
  if (!row?.resendId) return { error: "No sending domain yet." };
  try {
    if (row.status !== "verified") await verifyDomain(row.resendId);
    const d = await getDomain(row.resendId);
    await db.sendingDomain.update({
      where: { id: row.id },
      data: { status: d.status, records: d.records ?? row.records ?? [], ...(d.status === "verified" && !row.verifiedAt ? { verifiedAt: new Date() } : {}) },
    });
  } catch (e) {
    return { error: e instanceof ResendError ? e.message : "We couldn't reach the email provider. Try again." };
  }
  return done("Status refreshed.");
}

export async function removeSendingDomain(): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  const row = await db.sendingDomain.findUnique({ where: { workspaceId: workspace.id } });
  if (!row) return { error: "No sending domain." };
  if (row.resendId) await deleteDomain(row.resendId).catch((e) => console.error("[resend]", redactError(e)));
  await db.sendingDomain.delete({ where: { id: row.id } });
  return done("Sending domain removed.");
}

// ---- Email channel ----

export async function enableInbox(): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  if (!workspace.inboundToken) await db.workspace.update({ where: { id: workspace.id }, data: { inboundToken: newInboundToken() } });
  return done("Support inbox is on.");
}

export async function rotateInbox(): Promise<FormState> {
  const { workspace } = await requireAgencyWorkspace();
  await db.workspace.update({ where: { id: workspace.id }, data: { inboundToken: newInboundToken() } });
  return done("New address created. Update your forwarding rule; the old one stops working.");
}

// ---- My text alerts ----

export async function sendPhoneCode(_: FormState, form: FormData): Promise<FormState> {
  const { user, workspace } = await getCurrentWorkspace();
  const phone = normalizePhone(String(form.get("phone") ?? ""));
  if (!phone) return { error: "Use international format, like +15551234567." };
  const r = await startPhoneVerification(user.id, workspace.id, phone);
  return "error" in r ? { error: r.error } : done("Code sent. Enter it below.");
}

export async function confirmPhoneCode(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await getCurrentWorkspace();
  const code = z.string().regex(/^\d{6}$/).safeParse(String(form.get("code") ?? "").trim());
  if (!code.success) return { error: "Enter the 6-digit code." };
  const r = await confirmPhoneVerification(user.id, code.data);
  return "error" in r ? { error: r.error } : done("Phone verified.");
}

export async function setSmsAlerts(_: FormState, form: FormData): Promise<FormState> {
  const { user, membership } = await getCurrentWorkspace();
  const on = form.get("on") === "1";
  const u = await db.user.findUnique({ where: { id: user.id }, select: { phoneVerifiedAt: true } });
  if (on && !u?.phoneVerifiedAt) return { error: "Verify your phone first." };
  await db.membership.update({ where: { id: membership.id }, data: { smsAlerts: on } });
  return done(on ? "You'll get a text when a chat needs a human." : "Text alerts off.");
}
