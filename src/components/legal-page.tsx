import Link from "next/link";
import { Logo } from "@/components/logo";

export const LEGAL_UPDATED = "December 6, 2026";
export const LEGAL_CONTACT = "support@thalorlabs.app";

export function LegalPage({ title, intro, children }: { title: string; intro: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
      <Link href="/">
        <Logo />
      </Link>
      <h1 className="mt-10 text-4xl">{title}</h1>
      <p className="mt-2 text-xs text-stone">Last updated {LEGAL_UPDATED}</p>
      <p className="mt-4 text-stone">{intro}</p>
      <div className="mt-6 space-y-4 text-sm leading-6 [&_h2]:pt-6 [&_h2]:text-2xl [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">{children}</div>
      <footer className="mt-14 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-6 text-xs text-stone">
        <Link href="/terms" className="hover:underline">
          Terms
        </Link>
        <Link href="/privacy" className="hover:underline">
          Privacy
        </Link>
        <a href={`mailto:${LEGAL_CONTACT}`} className="hover:underline">
          {LEGAL_CONTACT}
        </a>
      </footer>
    </div>
  );
}
