"use client";

import { useEffect, useState } from "react";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const w = () => window as unknown as { __ostelInstall?: InstallPrompt | null };

/** Registers the service worker and keeps the browser's install prompt for the Settings button. */
export function PwaRegister() {
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
    const keep = (e: Event) => {
      e.preventDefault();
      w().__ostelInstall = e as InstallPrompt;
      window.dispatchEvent(new Event("ostel:installable"));
    };
    window.addEventListener("beforeinstallprompt", keep);
    return () => window.removeEventListener("beforeinstallprompt", keep);
  }, []);
  return null;
}

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function keyBytes(b64url: string) {
  const s = atob(b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

type PushState = "loading" | "unsupported" | "ios_install" | "denied" | "on" | "off" | "not_configured";

/** Settings: install the phone inbox + push notifications on this device. */
export function PhoneApp({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const [installed, setInstalled] = useState(false);
  const [canPrompt, setCanPrompt] = useState(false);
  const [ios, setIos] = useState(false);
  const [push, setPush] = useState<PushState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Browser-only state, read once after hydration.
    /* eslint-disable react-hooks/set-state-in-effect */
    setInstalled(standalone());
    setIos(isIos());
    setCanPrompt(!!w().__ostelInstall);
    /* eslint-enable react-hooks/set-state-in-effect */
    const on = () => setCanPrompt(true);
    window.addEventListener("ostel:installable", on);
    void (async () => {
      if (!vapidPublicKey) return setPush("not_configured");
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined")
        return setPush(isIos() && !standalone() ? "ios_install" : "unsupported");
      if (Notification.permission === "denied") return setPush("denied");
      const reg = await navigator.serviceWorker.ready;
      setPush((await reg.pushManager.getSubscription()) ? "on" : "off");
    })();
    return () => window.removeEventListener("ostel:installable", on);
  }, [vapidPublicKey]);

  async function install() {
    const p = w().__ostelInstall;
    if (!p) return;
    await p.prompt();
    const { outcome } = await p.userChoice;
    w().__ostelInstall = null;
    setCanPrompt(false);
    if (outcome === "accepted") setInstalled(true);
  }

  async function togglePush() {
    setBusy(true);
    setError(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (push === "on") {
        if (existing) {
          await fetch("/api/push/subscription", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: existing.endpoint }) });
          await existing.unsubscribe();
        }
        return setPush("off");
      }
      if ((await Notification.requestPermission()) !== "granted") return setPush("denied");
      const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey!) }));
      const res = await fetch("/api/push/subscription", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subscription: sub.toJSON() }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't turn on notifications.");
      setPush("on");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change notifications.");
    } finally {
      setBusy(false);
    }
  }

  const btn = "min-h-11 rounded-md border border-line px-4 text-sm hover:border-stone disabled:opacity-60";
  return (
    <div className="space-y-5 text-sm">
      <div className="space-y-2">
        <h3 className="font-medium">Put the inbox on your home screen</h3>
        {installed ? (
          <p className="text-moss">Installed on this device ✓</p>
        ) : canPrompt ? (
          <button type="button" onClick={() => void install()} className={btn}>
            Add to home screen
          </button>
        ) : ios ? (
          <p className="text-stone">
            In Safari, tap <strong>Share</strong> (the square with an arrow), then <strong>Add to Home Screen</strong>. Open the inbox from that icon to get notifications.
          </p>
        ) : (
          <p className="text-stone">
            Open this page on your phone. On Android (Chrome), use the menu → <strong>Install app</strong> or <strong>Add to Home screen</strong>. On iPhone (Safari),
            Share → <strong>Add to Home Screen</strong>.
          </p>
        )}
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">Notifications on this device</h3>
        <p className="text-stone">When a chat needs a human, and when a visitor writes in a chat your team is handling (only you, if it&apos;s assigned to you).</p>
        {push === "loading" ? null : push === "not_configured" ? (
          <p className="text-stone">Push notifications aren&apos;t set up on this server yet.</p>
        ) : push === "ios_install" ? (
          <p className="text-stone">On iPhone and iPad (iOS 16.4 or later), add the inbox to your home screen first, then turn notifications on from there.</p>
        ) : push === "unsupported" ? (
          <p className="text-stone">This browser can&apos;t show push notifications. Try Chrome, Edge, Firefox or Safari.</p>
        ) : push === "denied" ? (
          <p className="text-stone">Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span>{push === "on" ? "On for this device." : "Off for this device."}</span>
            <button type="button" role="switch" aria-checked={push === "on"} disabled={busy} onClick={() => void togglePush()} className={btn}>
              {push === "on" ? "Turn off" : "Turn on"}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="text-ember-dark">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
