import Link from "next/link";
import { BellMark } from "@/components/logo";
import { MobileNav, SideNav } from "@/components/nav";
import { RealtimeProvider } from "@/components/realtime";
import { Toaster } from "@/components/toast";
import { getCurrentWorkspace } from "@/lib/auth";
import { logout } from "../(auth)/actions";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { workspace, user } = await getCurrentWorkspace();
  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line px-4 py-6 md:flex">
        <Link href="/inbox" className="mb-8 flex items-center gap-2 px-2">
          <BellMark />
          <span className="font-serif text-lg">Bellhop</span>
        </Link>
        <SideNav />
        <div className="mt-auto space-y-2 border-t border-line px-2 pt-4 text-sm">
          <p className="truncate font-medium">{workspace.name}</p>
          <p className="truncate text-xs text-stone">{user.email}</p>
          <span className="inline-block rounded-full border border-line px-2 py-0.5 text-xs text-stone">
            {workspace.plan === "PRO" ? "Pro" : "Free"}
          </span>
          <form action={logout}>
            <button className="block text-xs text-stone underline underline-offset-2 hover:text-ink">Log out</button>
          </form>
        </div>
      </aside>
      <header className="relative flex h-14 items-center justify-between border-b border-line px-4 md:hidden">
        <Link href="/inbox" className="flex items-center gap-2">
          <BellMark className="h-5 w-5" />
          <span className="font-serif">{workspace.name}</span>
        </Link>
        <MobileNav />
      </header>
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-8 sm:py-10">
        <RealtimeProvider>{children}</RealtimeProvider>
      </main>
      <Toaster />
    </div>
  );
}
