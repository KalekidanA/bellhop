"use client";

import { useReportError } from "@/components/report-error";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <h1 className="text-3xl">Something slipped.</h1>
      <p className="mt-2 text-sm text-stone">
        We couldn&apos;t load this page. Try again, and if it keeps happening, tell us the code below.
      </p>
      {error.digest && <p className="mt-3 font-mono text-xs text-stone">{error.digest}</p>}
      <button onClick={reset} className="mt-6 rounded-md bg-ember px-4 py-2 text-sm font-medium text-white hover:bg-ember-dark">
        Try again
      </button>
    </div>
  );
}
