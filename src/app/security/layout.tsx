import Link from "next/link";
import { Logo } from "@/components/logo";

export default function SecurityLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center px-4 py-12">
      <Link href="/inbox" className="mb-10">
        <Logo />
      </Link>
      <div className="w-full max-w-xl rounded-xl border border-line bg-card p-6 sm:p-8">{children}</div>
    </main>
  );
}
