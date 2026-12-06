import Link from "next/link";
import type { Metadata } from "next";
import { DoorMark, brandStyle } from "@/components/logo";
import { loadBrand } from "@/lib/agency/branding";
import { PLAN_LABEL } from "@/lib/plan";
import { MobileNav, SideNav } from "@/components/nav";
import { RealtimeProvider } from "@/components/realtime";
import { Toaster } from "@/components/toast";
import { PwaRegister } from "@/components/pwa";
import { getCurrentWorkspace } from "@/lib/auth";
import { unansweredCount } from "@/lib/unanswered";
import { logout } from "../(auth)/actions";

export async function generateMetadata(): Promise<Metadata> {
  const { workspace } = await getCurrentWorkspace();
  const brand = await loadBrand(workspace.id);
  return brand.whiteLabel
    ? {
        title: { default: brand.name, template: `%s · ${brand.name}` },
        appleWebApp: { capable: true, title: brand.name, statusBarStyle: "default" },
        icons: { icon: brand.logoUrl ?? "/icons/inbox-192.png", apple: "/icons/inbox-192.png" },
      }
    : {};
}

function Mark({ brand, small }: { brand: Awaited<ReturnType<typeof loadBrand>>; small?: boolean }) {
  if (!brand.whiteLabel) return <DoorMark className={small ? "h-5 w-5" : undefined} />;
  // eslint-disable-next-line @next/next/no-img-element
  return brand.logoUrl ? <img src={brand.logoUrl} alt="" className="h-6 w-auto max-w-20 object-contain" /> : null;
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { workspace, user, twoFactor } = await getCurrentWorkspace();
  const [brand, unanswered] = await Promise.all([loadBrand(workspace.id), unansweredCount(workspace.id)]);
  const badges = { "/unanswered": unanswered };
  // Agency: the agency sees "Agency"; its clients and Business workspaces see a neutral "Brand & channels".
  const extra =
    workspace.plan === "AGENCY" || workspace.plan === "BUSINESS"
      ? { href: "/agency", label: workspace.plan === "AGENCY" && !workspace.agencyId ? "Agency" : "Brand & channels" }
      : null;
  return (
    <div className="min-h-screen md:flex" style={brandStyle(brand)}>
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line px-4 py-6 md:flex">
        <Link href="/inbox" className="mb-8 flex items-center gap-2 px-2">
          <Mark brand={brand} />
          <span className="font-serif text-lg">{brand.name}</span>
        </Link>
        <SideNav extra={extra} badges={badges} />
        <div className="mt-auto space-y-2 border-t border-line px-2 pt-4 text-sm">
          <p className="truncate font-medium">{workspace.name}</p>
          <p className="truncate text-xs text-stone">{user.email}</p>
          <span className="inline-block rounded-full border border-line px-2 py-0.5 text-xs text-stone">
            {workspace.agencyId ? "Managed" : PLAN_LABEL[workspace.plan]}
          </span>
          <form action={logout}>
            <button className="block text-xs text-stone underline underline-offset-2 hover:text-ink">Log out</button>
          </form>
        </div>
      </aside>
      <header className="relative flex h-14 items-center justify-between border-b border-line px-4 md:hidden">
        <Link href="/inbox" className="flex items-center gap-2">
          <Mark brand={brand} small />
          <span className="font-serif">{workspace.name}</span>
        </Link>
        <MobileNav extra={extra} badges={badges} />
      </header>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-10">
        {twoFactor.state === "grace" && twoFactor.dueAt && (
          <p role="status" data-testid="two-step-banner" className="mb-6 rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            You own a paid workspace, so two-step login is required from{" "}
            {twoFactor.dueAt.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}.{" "}
            <Link href="/security" className="font-medium underline underline-offset-2">
              Set it up now (2 min)
            </Link>
          </p>
        )}
        <RealtimeProvider>{children}</RealtimeProvider>
      </main>
      <Toaster />
      <PwaRegister />
    </div>
  );
}
