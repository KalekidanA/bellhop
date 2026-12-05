"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { InboxEvent } from "@/lib/realtime/events";

type ServerEvent = InboxEvent | { type: "ready" };
type Listener = (e: ServerEvent) => void;

type Ctx = { listen: (fn: Listener) => () => void; setViewing: (id: string | null) => void };
const RealtimeContext = createContext<Ctx | null>(null);

export const PREF_NOTIFY = "bh_notify";
export const PREF_SOUND = "bh_sound";
const pref = (key: string) => {
  try {
    return localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
};

/** A soft two-note chime, made on the fly (no audio file). */
export function playChime() {
  try {
    const ac = new AudioContext();
    [659.25, 880].forEach((freq, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      const t = ac.currentTime + i * 0.14;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.08, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      osc.connect(gain).connect(ac.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
    setTimeout(() => void ac.close(), 1200);
  } catch {}
}

function alertUser(title: string, body: string, conversationId: string, open: (href: string) => void) {
  if (pref(PREF_SOUND)) playChime();
  if (!pref(PREF_NOTIFY) || typeof Notification === "undefined" || Notification.permission !== "granted") return;
  const n = new Notification(title, { body, tag: conversationId, icon: "/ostel.svg" });
  n.onclick = () => {
    window.focus();
    open(`/inbox?c=${conversationId}`);
  };
}

/** One workspace SSE connection for the whole dashboard; pages subscribe with useInboxEvents. */
export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const listeners = useRef(new Set<Listener>());
  const viewing = useRef<string | null>(null);
  const router = useRouter();
  const [ctx] = useState<Ctx>(() => ({
    listen: (fn) => {
      listeners.current.add(fn);
      return () => void listeners.current.delete(fn);
    },
    setViewing: (id) => {
      viewing.current = id;
    },
  }));

  useEffect(() => {
    const es = new EventSource("/api/inbox/stream");
    const dispatch = (raw: MessageEvent) => {
      let e: ServerEvent;
      try {
        e = JSON.parse(raw.data);
      } catch {
        return;
      }
      for (const fn of listeners.current) fn(e);
      if (e.type !== "conversation") return;
      const looking = viewing.current === e.conversationId && document.visibilityState === "visible";
      if (looking) return;
      if (e.event.type === "status" && e.event.status === "NEEDS_HUMAN") alertUser("A visitor needs a human", "Open the inbox to reply.", e.conversationId, router.push);
      else if (e.event.type === "message" && e.event.message.sender === "VISITOR")
        alertUser("New visitor message", e.event.message.content.slice(0, 120), e.conversationId, router.push);
    };
    for (const type of ["ready", "summary", "conversation"]) es.addEventListener(type, dispatch);
    return () => es.close();
  }, [router]);

  return <RealtimeContext.Provider value={ctx}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  const ctx = useContext(RealtimeContext);
  if (!ctx) throw new Error("useRealtime needs RealtimeProvider.");
  return ctx;
}

export function useInboxEvents(fn: Listener) {
  const { listen } = useRealtime();
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => listen((e) => latest.current(e)), [listen]);
}
