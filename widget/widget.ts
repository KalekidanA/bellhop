// Ostel embed: <script src="…/widget.js" data-key="PUBLIC_KEY" async></script>
// Built by scripts/build-widget.mjs into public/widget.js (must stay < 25KB gzipped).
import type { ConversationEvent, PublicMessage } from "../src/lib/realtime/events";
import type { PublicWidgetConfig } from "../src/lib/widget-config";
import { css } from "./styles";
import { strings } from "./i18n";

type Status = "AI_HANDLING" | "NEEDS_HUMAN" | "HUMAN_HANDLING" | "RESOLVED";
type Saved = { c?: string; t?: number; e?: string; o?: boolean };

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DAY = 86_400_000;
const HUMAN_STATUSES = ["NEEDS_HUMAN", "HUMAN_HANDLING"];

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...kids);
  return el;
};

const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);

function boot(script: HTMLScriptElement) {
  const key = script.dataset.key ?? "";
  const preview = script.hasAttribute("data-preview");
  const target = script.dataset.target ? document.querySelector<HTMLElement>(script.dataset.target) : null;
  // One widget per page (per preview box in the dashboard), even if the snippet is pasted twice.
  const win = window as unknown as { __ostel?: DOMStringMap };
  const owner: DOMStringMap = target ? target.dataset : (win.__ostel ??= {});
  if (!/^[\w-]{4,80}$/.test(key) || owner.ostel) return;
  owner.ostel = "1";

  const api = `${new URL(script.src, location.href).origin}/api/public/widget/${encodeURIComponent(key)}`;
  const t = strings(script.dataset.lang, ...(navigator.languages ?? []), navigator.language);

  let visitorId = store.get("ostel:vid") ?? "";
  if (!ID_RE.test(visitorId)) {
    visitorId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    store.set("ostel:vid", visitorId);
  }
  const stateKey = `ostel:${key}`;
  let saved: Saved = {};
  try {
    saved = JSON.parse(store.get(stateKey) ?? "{}") ?? {};
  } catch {}
  const save = () => store.set(stateKey, JSON.stringify(saved));
  let convId = saved.c && ID_RE.test(saved.c) ? saved.c : undefined;

  let cfg: PublicWidgetConfig;
  let status: Status = "AI_HANDLING";
  let lastId: string | undefined;
  let es: EventSource | null = null;
  let retry = 2000;
  let lastTyping = 0;
  let typingTimer = 0;
  const shown = new Map<string, HTMLElement>();
  const drafts = new Map<string, { el: HTMLElement; text: string }>();
  const loadedAt = Date.now();

  // ---- DOM ----
  const host = h("div", { "data-ostel": "" });
  const root = host.attachShadow({ mode: "open" });
  const avatar = h("span", { className: "av" });
  const title = h("b");
  const minimize = h("button", { type: "button", "aria-label": t.minimize, textContent: "×" });
  const list = h("div", { className: "m", role: "log", "aria-live": "polite" });
  const greeting = h("div", { className: "b a" });
  const quick = h("div", { className: "q" });
  const typing = h("div", { className: "t", hidden: true });
  const human = h("button", { type: "button", className: "h", textContent: t.human });
  const offline = h("label", { className: "off", hidden: true }, t.offline);
  const email = h("input", { type: "email", placeholder: "you@example.com", autocomplete: "email", "aria-label": t.emailLabel });
  const text = h("textarea", { rows: 1, placeholder: t.placeholder, "aria-label": t.messageLabel, maxLength: 4000 });
  const sendBtn = h("button", { type: "submit", className: "send", textContent: t.send });
  const err = h("div", { className: "err", role: "alert", hidden: true });
  const form = h("form", {}, offline, email, h("div", { className: "row" }, text, sendBtn), err);
  const badge = h("a", { target: "_blank", rel: "noopener" });
  const footer = h("div", { className: "f" }, badge);
  const panel = h("div", { className: "p", role: "dialog", hidden: true, lang: t.lang, dir: t.rtl ? "rtl" : "ltr" }, h("header", {}, avatar, title, minimize), list, typing, human, form, footer);
  const dot = h("span", { className: "dot", hidden: true });
  const launcher = h("button", { type: "button", className: "l", "aria-label": t.open, "aria-expanded": "false" }, dot);
  launcher.insertAdjacentHTML(
    "afterbegin",
    '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 18h16M6 18a6 6 0 0 1 12 0M12 9V7M10.5 6.5h3"/></svg>',
  );
  const wrap = h("div", { className: target ? "w inline" : "w" }, panel, launcher);
  root.append(h("style", { textContent: css }), wrap);
  list.append(greeting, quick);

  function applyConfig() {
    wrap.style.setProperty("--c", /^#[0-9a-f]{6}$/i.test(cfg.primaryColor) ? cfg.primaryColor : "#D9572B");
    title.textContent = cfg.botName;
    panel.setAttribute("aria-label", cfg.botName);
    const img = safeUrl(cfg.botAvatarUrl);
    avatar.replaceChildren(img ? h("img", { src: img, alt: "" }) : cfg.botName.slice(0, 1).toUpperCase());
    greeting.textContent = cfg.greeting;
    quick.replaceChildren(
      ...(cfg.quickQuestions ?? []).map((q) => {
        const b = h("button", { type: "button", textContent: q });
        b.onclick = () => void send(q);
        return b;
      }),
    );
    footer.hidden = !cfg.showBadge;
    // White-label widgets never put our name in the visitor's DOM.
    badge.textContent = cfg.showBadge ? "Powered by Ostel" : "";
    badge.href = cfg.showBadge ? cfg.badgeUrl : "";
    refresh();
  }

  // Offline email capture: nobody online and the AI can't (or no longer will) answer.
  const needEmail = () =>
    cfg.offlineEmailCapture && !cfg.teamOnline && !saved.e && (!cfg.aiAvailable || HUMAN_STATUSES.includes(status));

  function refresh() {
    quick.hidden = !!convId || !quick.childElementCount;
    human.hidden = HUMAN_STATUSES.includes(status);
    offline.hidden = email.hidden = !needEmail();
    email.required = !email.hidden;
  }

  const scroll = () => (list.scrollTop = list.scrollHeight);

  function fill(el: HTMLElement, content: string, citations: PublicMessage["citations"] = []) {
    const urls = new Map(citations.map((c) => [String(c.n), c] as const));
    const used = new Set<string>();
    el.replaceChildren();
    content.split(/\[(\d+)\]/).forEach((part, i) => {
      const c = i % 2 ? urls.get(part) : undefined;
      const href = safeUrl(c?.url);
      if (!(i % 2)) el.append(part);
      else if (href) {
        used.add(part);
        el.append(h("sup", {}, h("a", { href, target: "_blank", rel: "noopener noreferrer", title: c?.title ?? href, textContent: part })));
      } else el.append(`[${part}]`);
    });
    if (used.size) {
      const src = h("div", { className: "src" });
      for (const n of used) {
        const c = urls.get(n)!;
        src.append(h("a", { href: c.url, target: "_blank", rel: "noopener noreferrer", textContent: `[${n}] ${c.title || c.url}` }));
      }
      el.append(src);
    }
  }

  function bubble(sender: PublicMessage["sender"], name?: string | null) {
    const cls = sender === "VISITOR" ? "v" : sender === "SYSTEM" ? "s" : "a";
    const body = h("div");
    const el = h("div", { className: `b ${cls}` });
    if (sender === "AGENT" && name) el.append(h("div", { className: "n", textContent: name }));
    el.append(body);
    return { el, body };
  }

  function draftEl(id: string) {
    let d = drafts.get(id);
    if (!d) {
      const b = bubble("AI");
      b.el.classList.add("d");
      d = { el: b.el, text: "" };
      drafts.set(id, d);
      list.append(b.el);
    }
    return d;
  }

  function onEvent(e: ConversationEvent | { type: "ready"; status: Status }) {
    switch (e.type) {
      case "ready":
        status = e.status;
        for (const d of drafts.values()) d.el.remove();
        drafts.clear();
        break;
      case "status":
        status = e.status;
        break;
      case "message": {
        const m = e.message;
        lastId = m.id;
        if (shown.has(m.id)) return;
        const b = bubble(m.sender, m.authorName);
        fill(b.body, m.content, m.citations);
        const d = e.draftId ? drafts.get(e.draftId) : undefined;
        if (d) {
          d.el.replaceWith(b.el);
          drafts.delete(e.draftId!);
        } else list.append(b.el);
        shown.set(m.id, b.el);
        if (m.sender === "AGENT") typing.hidden = true;
        if (m.sender !== "VISITOR" && panel.hidden && Date.parse(m.createdAt) > loadedAt) dot.hidden = false;
        break;
      }
      case "draft":
        draftEl(e.draftId);
        break;
      case "delta": {
        const d = draftEl(e.draftId);
        d.text += e.text;
        d.el.lastElementChild!.textContent = d.text;
        break;
      }
      case "draft_discarded":
        drafts.get(e.draftId)?.el.remove();
        drafts.delete(e.draftId);
        break;
      case "typing":
        typing.textContent = t.typing.replace("%s", e.name || t.someone);
        typing.hidden = false;
        clearTimeout(typingTimer);
        typingTimer = window.setTimeout(() => (typing.hidden = true), 4000);
        break;
    }
    refresh();
    scroll();
  }

  // Native EventSource reconnects resume with Last-Event-ID; if it gives up (non-200), we retry with ?after=.
  function connect() {
    if (!convId || es) return;
    const q = new URLSearchParams({ visitorId });
    if (lastId) q.set("after", lastId);
    const src = (es = new EventSource(`${api}/conversations/${encodeURIComponent(convId)}/stream?${q}`));
    const on = (ev: Event) => {
      retry = 2000;
      onEvent(JSON.parse((ev as MessageEvent).data));
    };
    for (const t of ["ready", "message", "draft", "delta", "draft_discarded", "status", "typing"]) src.addEventListener(t, on);
    src.onerror = () => {
      if (src.readyState !== 2) return;
      es = null;
      setTimeout(connect, (retry = Math.min(retry * 2, 60_000)));
    };
  }

  function showError(msg: string) {
    err.textContent = msg;
    err.hidden = !msg;
  }

  async function send(content: string, requestHuman = false) {
    if (!email.hidden && !email.checkValidity()) {
      email.reportValidity();
      return false;
    }
    showError("");
    sendBtn.disabled = human.disabled = true;
    try {
      const res = await fetch(`${api}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorId,
          conversationId: convId,
          content,
          requestHuman,
          visitorEmail: email.hidden ? undefined : email.value.trim(),
          pageUrl: location.href,
          referrer: document.referrer,
          lang: script.dataset.lang || navigator.language,
        }),
      });
      if (!res.ok) {
        showError(res.status === 429 ? t.tooFast : t.notSent);
        return false;
      }
      const data = (await res.json()) as { conversationId: string; message: PublicMessage };
      if (!email.hidden) saved.e = email.value.trim();
      convId = saved.c = data.conversationId;
      saved.t = Date.now();
      save();
      onEvent({ type: "message", message: data.message });
      connect();
      return true;
    } catch {
      showError(t.unreachable);
      return false;
    } finally {
      sendBtn.disabled = human.disabled = false;
    }
  }

  function setOpen(open: boolean) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute("aria-label", open ? t.close : t.open);
    saved.o = open;
    if (!preview) save();
    if (open) {
      dot.hidden = true;
      connect();
      scroll();
      text.focus();
    }
  }

  launcher.onclick = () => setOpen(!!panel.hidden);
  minimize.onclick = () => setOpen(false);
  wrap.onkeydown = (e) => e.key === "Escape" && !target && setOpen(false);
  human.onclick = () => void send(t.humanMessage, true);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const content = text.value.trim();
    if (!content) return;
    if (await send(content)) text.value = "";
  };
  text.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  };
  text.oninput = () => {
    if (!convId || Date.now() - lastTyping < 3000) return;
    lastTyping = Date.now();
    void fetch(`${api}/conversations/${encodeURIComponent(convId)}/typing`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId }),
    }).catch(() => {});
  };

  fetch(`${api}/config`)
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((c: PublicWidgetConfig) => {
      if (target && !target.isConnected) return;
      cfg = c;
      applyConfig();
      (target ?? document.body).append(host);
      // Live preview in the dashboard: unsaved settings arrive as `ostel:config` events.
      if (preview) {
        const onConfig = (e: Event) => ((cfg = { ...cfg, ...(e as CustomEvent).detail }), applyConfig());
        const onUnmount = (e: Event) => {
          if ((e as CustomEvent).detail !== script.dataset.target) return;
          es?.close();
          host.remove();
          delete owner.ostel;
          window.removeEventListener("ostel:config", onConfig);
          window.removeEventListener("ostel:unmount", onUnmount);
        };
        window.addEventListener("ostel:config", onConfig);
        window.addEventListener("ostel:unmount", onUnmount);
      }
      if (preview || saved.o) setOpen(true);
      else if (convId && Date.now() - (saved.t ?? 0) < DAY) connect();
    })
    .catch((s) => console.warn("[ostel] widget disabled:", s));
}

const current = document.currentScript as HTMLScriptElement | null;
const script = current?.dataset.key ? current : document.querySelector<HTMLScriptElement>('script[src*="widget.js"][data-key]');
if (script) {
  if (document.body) boot(script);
  else document.addEventListener("DOMContentLoaded", () => boot(script));
}
