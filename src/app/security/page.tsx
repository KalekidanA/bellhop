import type { Metadata } from "next";
import Link from "next/link";
import QRCode from "qrcode";
import { requireUser, twoFactorFor } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatSecret, otpauthUri } from "@/lib/totp";
import { backupCodesLeft, pendingSecret } from "@/lib/two-factor";
import { CancelSetup, CodeAction, ConfirmSetup, StartSetup } from "./forms";
import { regenerateCodes, startSetup, turnOff } from "./actions";
import { logout } from "../(auth)/actions";

export const metadata: Metadata = { title: "Two-step login" };

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function SecurityPage({ searchParams }: { searchParams: Promise<{ backup?: string }> }) {
  const { user } = await requireUser();
  const memberships = await db.membership.findMany({ where: { userId: user.id }, include: { workspace: { select: { plan: true } } } });
  const twoFactor = await twoFactorFor(user, memberships);
  const setupSecret = await pendingSecret(user.id);
  const qr = setupSecret
    ? await QRCode.toString(otpauthUri(setupSecret, user.email, "Ostel"), { type: "svg", margin: 1, color: { dark: "#1F1B16", light: "#FFFFFF" } })
    : "";
  const codesLeft = user.totpEnabledAt ? await backupCodesLeft(user.id) : 0;
  const { backup } = await searchParams;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl">Two-step login</h1>
        <p className="text-sm text-stone">
          After your password, you also type a 6-digit code from an authenticator app on your phone (Google Authenticator,
          Microsoft Authenticator, 1Password, Authy…). Someone who learns your password still can&apos;t get in.
        </p>
      </div>

      {twoFactor.state === "blocked" && (
        <p role="alert" data-testid="two-step-required" className="rounded-md border border-ember/30 bg-ember/5 px-3 py-2 text-sm text-ember-dark">
          You own a paid workspace, so two-step login is required. Set it up to continue (about 2 minutes).
        </p>
      )}
      {twoFactor.state === "grace" && twoFactor.dueAt && (
        <p className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
          Required for owners of paid workspaces. Please turn it on by <strong>{day(twoFactor.dueAt)}</strong>.
        </p>
      )}
      {backup === "used" && user.totpEnabledAt && (
        <p role="status" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
          You signed in with a backup code. {codesLeft} left. Running low? Make new ones below.
        </p>
      )}

      {setupSecret ? (
        <section className="space-y-4">
          <h2 className="text-lg">1. Scan this with your authenticator app</h2>
          <div
            className="mx-auto w-48 rounded-md border border-line bg-white p-2"
            aria-label="QR code for your authenticator app"
            role="img"
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <p className="text-sm text-stone">
            Can&apos;t scan? In the app choose &quot;Enter a setup key&quot;, pick &quot;Time based&quot;, and type:
          </p>
          <p data-testid="totp-secret" className="break-all rounded-md border border-line bg-paper px-3 py-2 text-center font-mono text-sm tracking-wider">
            {formatSecret(setupSecret)}
          </p>
          <h2 className="text-lg">2. Type the 6-digit code it shows</h2>
          <ConfirmSetup />
          <CancelSetup />
        </section>
      ) : user.totpEnabledAt ? (
        <section className="space-y-6">
          <p className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss" data-testid="two-step-on">
            Two-step login is on (since {day(user.totpEnabledAt)}). {codesLeft} of 10 backup codes left.
          </p>
          <CodeAction
            action={regenerateCodes}
            title="New backup codes"
            text="Makes 10 fresh codes and cancels the old ones."
            button="Make new backup codes"
          />
          <CodeAction action={startSetup} title="Move to a new phone" text="Scan a new QR code. Your old app stops working once the new one is confirmed." button="Set up a new phone" />
          {twoFactor.state === "on" && !memberships.some((m) => m.role === "OWNER" && m.workspace.plan !== "FREE") && (
            <CodeAction action={turnOff} title="Turn off" text="Your account will be protected by your password only." button="Turn off two-step login" danger />
          )}
        </section>
      ) : (
        <StartSetup />
      )}

      {twoFactor.state !== "blocked" ? (
        <Link href="/settings" className="block text-sm text-stone underline underline-offset-2 hover:text-ink">
          Back to settings
        </Link>
      ) : (
        <form action={logout}>
          <button className="text-sm text-stone underline underline-offset-2 hover:text-ink">Log out</button>
        </form>
      )}
    </div>
  );
}
