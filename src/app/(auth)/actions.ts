"use server";

import { cookies, headers } from "next/headers";
import { customHostFor } from "@/lib/agency/custom-host";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { createSession, destroySession } from "@/lib/auth";
import { linkEmail, sendEmail } from "@/lib/email";
import { hashPassword, hmacToken, randomToken, verifyPassword } from "@/lib/tokens";
import { env } from "@/lib/env";
import { createWorkspace, normalizeEmail } from "@/lib/workspace";
import { authRateLimited } from "@/lib/auth-limits";
import { bareAddress } from "@/lib/agency/brand";
import { afterSignupPath, parsePlanParam } from "@/lib/plan-fit";
import { demoUrl } from "@/lib/demo/session";

export type FormState = { error?: string; ok?: string } | undefined;

const email = z.string().trim().toLowerCase().email("Enter a valid email address.").max(254);
const password = z.string().min(8, "Password must be at least 8 characters.").max(200);
const safeNext = (next: unknown) =>
  typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/inbox";

const signupSchema = z.object({
  name: z.string().trim().min(1, "Tell us your name.").max(100),
  email,
  password,
  workspace: z.string().trim().min(1, "Name your workspace.").max(100),
  ref: z.string().optional().transform((v) => (v && /^[a-z0-9]{4,32}$/i.test(v) ? v : undefined)),
  plan: z.unknown().optional().transform((v) => parsePlanParam(v)),
  site: z.string().optional().transform((v) => (v ? demoUrl(v) : null)),
});

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const parsed = signupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const { name, workspace, ref, plan, site } = parsed.data;
  const userEmail = normalizeEmail(parsed.data.email);
  const limited = await authRateLimited("signup");
  if (limited) return { error: limited };

  if (await db.user.findUnique({ where: { email: userEmail }, select: { id: true } })) {
    return { error: "An account with that email already exists. Try logging in." };
  }
  const passwordHash = await hashPassword(parsed.data.password);
  const jar = await cookies();
  const referredByCode = ref || jar.get("bh_ref")?.value || null;

  const { user, ws } = await db.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { email: userEmail, name, passwordHash } });
    const ws = await createWorkspace(tx, { ownerId: user.id, name: workspace, referredByCode });
    return { user, ws };
  });
  await createSession(user.id, ws.id);
  jar.delete("bh_ref");
  redirect(afterSignupPath(plan, site));
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email, password: z.string().min(1).max(200) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter your email and password." };
  const limited = await authRateLimited("login", parsed.data.email);
  if (limited) return { error: limited };
  const user = await db.user.findUnique({ where: { email: parsed.data.email } });
  // Unknown emails still pay for one scrypt so response time doesn't reveal which accounts exist.
  const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? (await dummyHash()));
  if (!user?.passwordHash || !valid) return { error: "That email and password don't match." };
  await createSession(user.id);
  redirect(safeNext(form.get("next")));
}

let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword(randomToken()));

const MAGIC_TTL_MIN = 15;

export async function requestMagicLink(_: FormState, form: FormData): Promise<FormState> {
  const parsed = email.safeParse(form.get("email"));
  if (!parsed.success) return { error: "Enter a valid email address." };
  const limited = await authRateLimited("magic", parsed.data);
  if (limited) return { error: limited };
  const user = await db.user.findUnique({ where: { email: parsed.data } });
  if (user) {
    const token = randomToken();
    await db.magicLinkToken.create({
      data: {
        tokenHash: hmacToken(env().SESSION_SECRET, token),
        userId: user.id,
        expiresAt: new Date(Date.now() + MAGIC_TTL_MIN * 60_000),
      },
    });
    // On an agency's verified domain, the link and email carry the agency's brand.
    const host = (await headers()).get("host");
    const custom = await customHostFor(host);
    const base = custom && host ? `https://${host.toLowerCase()}` : appUrl();
    const brandName = custom?.brand.name ?? "Ostel";
    const url = `${base}/auth/magic?token=${token}`;
    await sendEmail({
      to: user.email,
      subject: `Your ${brandName} sign-in link`,
      ...(custom && { from: `"${brandName.replace(/["<>\r\n\\]/g, "")}" <${bareAddress(env().EMAIL_FROM)}>` }),
      ...linkEmail({
        heading: `Sign in to ${brandName}`,
        body: `This link signs you in and expires in ${MAGIC_TTL_MIN} minutes. If you didn't ask for it, ignore this email.`,
        cta: "Sign in",
        url,
        brand: custom ? { name: brandName, color: custom.brand.color } : null,
      }),
    });
  }
  return { ok: "If that email has an account, a sign-in link is on its way." };
}

export async function consumeMagicLink(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "");
  if (!token || token.length > 100) return { error: "This link is invalid." };
  const limited = await authRateLimited("token");
  if (limited) return { error: limited };
  const tokenHash = hmacToken(env().SESSION_SECRET, token);
  const record = await db.magicLinkToken.findUnique({ where: { tokenHash } });
  if (!record || record.expiresAt < new Date()) {
    return { error: "This link has expired or was already used. Request a new one." };
  }
  const { count } = await db.magicLinkToken.deleteMany({ where: { id: record.id } });
  if (count === 0) return { error: "This link was already used." };
  await db.user.update({ where: { id: record.userId }, data: { emailVerified: new Date() } });
  await createSession(record.userId);
  redirect("/inbox");
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
