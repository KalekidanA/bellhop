"use client";

import { useEffect } from "react";

/** Sends an error-boundary error to /api/client-error once (server logs it, and Sentry if configured). */
export function useReportError(error: Error & { digest?: string }) {
  useEffect(() => {
    const body = JSON.stringify({ message: String(error.message).slice(0, 1000), digest: error.digest, path: location.pathname.slice(0, 300) });
    void fetch("/api/client-error", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }, [error]);
}
