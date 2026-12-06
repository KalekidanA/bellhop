"use client";

import { useReportError } from "@/components/report-error";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useReportError(error);
  return (
    <html lang="en">
      <body style={{ background: "#FAF7F2", color: "#1F1B16", fontFamily: "Georgia, serif", textAlign: "center", padding: "20vh 24px" }}>
        <h1 style={{ fontWeight: 500 }}>The front desk is briefly closed.</h1>
        <p style={{ fontFamily: "system-ui, sans-serif", fontSize: 14, color: "#8A8178" }}>
          Something went wrong on our side. Please try again in a moment.
          {error.digest && <><br />Error code: {error.digest}</>}
        </p>
        <button
          onClick={reset}
          style={{ marginTop: 16, background: "#D9572B", color: "#fff", border: 0, borderRadius: 6, padding: "8px 16px", fontSize: 14, cursor: "pointer" }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
