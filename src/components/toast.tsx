"use client";

import { useEffect, useState } from "react";

type Toast = { id: number; text: string; kind: "error" | "ok" };
const EVENT = "bellhop:toast";
let nextId = 1;

/** Show a short message in the corner. Call from any client component. */
export function toast(text: string, kind: Toast["kind"] = "error") {
  window.dispatchEvent(new CustomEvent<Toast>(EVENT, { detail: { id: nextId++, text, kind } }));
}

export function Toaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    const onToast = (e: Event) => {
      const t = (e as CustomEvent<Toast>).detail;
      setToasts((list) => [...list.slice(-2), t]);
      setTimeout(() => setToasts((list) => list.filter((x) => x.id !== t.id)), 5000);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);
  return (
    <div aria-live="assertive" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:items-end">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`pointer-events-auto flex max-w-sm items-start gap-3 rounded-lg border bg-card px-4 py-3 text-sm shadow-sm ${
            t.kind === "error" ? "border-ember/40 text-ember-dark" : "border-moss/40 text-moss"
          }`}
        >
          <span className="flex-1">{t.text}</span>
          <button
            type="button"
            aria-label="Dismiss"
            className="text-stone hover:text-ink"
            onClick={() => setToasts((list) => list.filter((x) => x.id !== t.id))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
