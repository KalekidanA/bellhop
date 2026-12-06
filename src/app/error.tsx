"use client";

import Link from "next/link";
import { useReportError } from "@/components/report-error";

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <h1 className="text-3xl">Something slipped.</h1>
      <p className="mt-2 text-sm text-stone">An unexpected error happened on our side.</p>
      {error.digest && <p className="mt-2 font-mono text-xs text-stone">{error.digest}</p>}
      <div className="mt-6 flex gap-4 text-sm">
        <button onClick={reset} className="rounded-md bg-ember px-4 py-2 font-medium text-white hover:bg-ember-dark">
          Try again
        </button>
        <Link href="/" className="self-center underline underline-offset-2">
          Back to Ostel
        </Link>
      </div>
    </main>
  );
}
