import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { appUrl } from "@/lib/env";
import { EVENT_LABEL, EVENT_TYPES } from "@/lib/api/event-types";
import { RETRY_DELAYS_SECONDS } from "@/lib/api/webhook-delivery";

export const metadata: Metadata = {
  title: "API & webhooks",
  description: "Ostel REST API v1 and event webhooks: read and answer chats, add knowledge, and connect Zapier or Make.",
};

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto rounded-lg border border-line bg-card p-4 font-mono text-xs leading-5">{children}</pre>;
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-6 pt-6 text-2xl">
      {children}
    </h2>
  );
}

const ENDPOINTS: [string, string, string, string][] = [
  ["GET", "/api/v1/conversations", "read", "List chats, newest activity first. Query: status (ai_handling, needs_human, human_handling, resolved), limit (1–100, default 25), cursor."],
  ["GET", "/api/v1/conversations/{id}", "read", "One chat."],
  ["GET", "/api/v1/conversations/{id}/messages", "read", "Messages, oldest first. Query: after (a message id), limit (1–100, default 100)."],
  ["POST", "/api/v1/conversations/{id}/messages", "write", "Send a team reply: {\"content\": \"…\"}. Takes the chat over from the AI, like replying in the inbox."],
  ["POST", "/api/v1/conversations/{id}/resolve", "write", "Mark resolved."],
  ["POST", "/api/v1/conversations/{id}/reopen", "write", "Reopen a resolved chat."],
  ["GET", "/api/v1/knowledge/sources", "read", "Knowledge sources and their indexing status."],
  ["POST", "/api/v1/knowledge/sources", "write", "Add a website/page {\"type\":\"url\",\"url\":\"…\",\"scope\":\"website|page\"} or a note {\"type\":\"text\",\"title\":\"…\",\"text\":\"…\"}."],
  ["GET", "/api/v1/usage", "read", "Plan, knowledge pages, chats this month, and AI credits / texts on Business and Agency."],
];

const human = (s: number) => (s < 3600 ? `${s / 60} min` : `${s / 3600} h`);

export default function ApiDocsPage() {
  const base = appUrl();
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
      <Link href="/">
        <Logo />
      </Link>
      <h1 className="mt-10 text-4xl">API &amp; webhooks</h1>
      <p className="mt-3 text-stone">
        Read and answer chats from your own tools, add knowledge automatically, and get told the moment something happens. Works with Zapier and Make, no code needed for the common cases.
      </p>
      <nav className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {[
          ["auth", "API keys"],
          ["endpoints", "Endpoints"],
          ["examples", "curl examples"],
          ["errors", "Errors & limits"],
          ["webhooks", "Webhooks"],
          ["verify", "Verifying signatures"],
          ["zapier", "Zapier & Make"],
        ].map(([id, label]) => (
          <a key={id} href={`#${id}`} className="text-ember underline-offset-2 hover:underline">
            {label}
          </a>
        ))}
      </nav>

      <div className="mt-6 space-y-4 text-sm leading-6">
        <H2 id="auth">API keys</H2>
        <p>
          Owners and admins create keys on the <Link href="/developers" className="underline">Developers</Link> page. A key belongs to one workspace and is shown once, so copy it somewhere safe. Pick
          <strong> Read only</strong> (list and read) or <strong>Read &amp; write</strong> (also reply, resolve, reopen and add knowledge). Revoke a key there at any time; it stops working immediately.
        </p>
        <p>Send it as a bearer token on every request. Keep it on your server: never put it in website code.</p>
        <Code>{`Authorization: Bearer ostk_…`}</Code>

        <H2 id="endpoints">Endpoints</H2>
        <p>
          Base URL: <code>{base}</code>. Requests and responses are JSON. Lists return <code>{`{"data": [...]}`}</code>; single items <code>{`{"data": {...}}`}</code>.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line text-stone">
                <th className="py-2 pr-3 font-medium">Method</th>
                <th className="py-2 pr-3 font-medium">Path</th>
                <th className="py-2 pr-3 font-medium">Key</th>
                <th className="py-2 font-medium">What it does</th>
              </tr>
            </thead>
            <tbody>
              {ENDPOINTS.map(([m, path, scope, what]) => (
                <tr key={m + path} className="border-b border-line align-top">
                  <td className="py-2 pr-3 font-mono">{m}</td>
                  <td className="py-2 pr-3 font-mono">{path}</td>
                  <td className="py-2 pr-3">{scope}</td>
                  <td className="py-2">{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          Paging: when <code>nextCursor</code> isn&apos;t null, pass it as <code>?cursor=</code> to get the next page. Statuses: <code>ai_handling</code>, <code>needs_human</code>,{" "}
          <code>human_handling</code> (a team member replied), <code>resolved</code>. Message senders: <code>visitor</code>, <code>ai</code>, <code>agent</code>, <code>system</code>.
        </p>

        <H2 id="examples">curl examples</H2>
        <p>Chats waiting for a human:</p>
        <Code>{`curl ${base}/api/v1/conversations?status=needs_human \\
  -H "Authorization: Bearer $OSTEL_KEY"`}</Code>
        <p>Read a chat&apos;s messages:</p>
        <Code>{`curl ${base}/api/v1/conversations/CONVERSATION_ID/messages \\
  -H "Authorization: Bearer $OSTEL_KEY"`}</Code>
        <p>Reply, then resolve:</p>
        <Code>{`curl -X POST ${base}/api/v1/conversations/CONVERSATION_ID/messages \\
  -H "Authorization: Bearer $OSTEL_KEY" -H "Content-Type: application/json" \\
  -d '{"content": "Thanks! Your order ships tomorrow."}'

curl -X POST ${base}/api/v1/conversations/CONVERSATION_ID/resolve \\
  -H "Authorization: Bearer $OSTEL_KEY"`}</Code>
        <p>Add knowledge (a page, or a short note):</p>
        <Code>{`curl -X POST ${base}/api/v1/knowledge/sources \\
  -H "Authorization: Bearer $OSTEL_KEY" -H "Content-Type: application/json" \\
  -d '{"type": "url", "url": "https://example.com/shipping", "scope": "page"}'

curl -X POST ${base}/api/v1/knowledge/sources \\
  -H "Authorization: Bearer $OSTEL_KEY" -H "Content-Type: application/json" \\
  -d '{"type": "text", "title": "Holiday hours", "text": "We are closed Dec 25 and Jan 1."}'`}</Code>
        <p>This month&apos;s usage:</p>
        <Code>{`curl ${base}/api/v1/usage -H "Authorization: Bearer $OSTEL_KEY"`}</Code>

        <H2 id="errors">Errors &amp; limits</H2>
        <p>
          Errors look like <code>{`{"error": {"code": "not_found", "message": "Conversation not found."}}`}</code>. Codes: <code>400 invalid_request</code>, <code>401 unauthorized</code> (missing,
          unknown or revoked key), <code>402 plan_limit</code> (e.g. Free knowledge pages used up), <code>403 forbidden</code> (read-only key) or <code>paused</code>, <code>404 not_found</code>,{" "}
          <code>413 too_large</code> (body over 64 KB), <code>429 rate_limited</code>.
        </p>
        <p>
          Each key can make <strong>60 requests a minute</strong> (short bursts are fine). Over that you get <code>429</code> with a <code>Retry-After</code> header in seconds. Repeated requests with a
          wrong key are slowed down too.
        </p>

        <H2 id="webhooks">Webhooks</H2>
        <p>
          Add a URL on the <Link href="/developers" className="underline">Developers</Link> page and pick events. We POST JSON to it within seconds:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {EVENT_TYPES.map((t) => (
            <li key={t}>
              <code>{t}</code>: {EVENT_LABEL[t]}.
            </li>
          ))}
        </ul>
        <Code>{`POST /your/url
Ostel-Event: conversation.needs_human
Ostel-Delivery: evt_8f3c…            (same id on retries: use it to skip duplicates)
Ostel-Signature: t=1765022400,v1=5f2a…

{
  "id": "evt_8f3c…",
  "type": "conversation.needs_human",
  "created": 1765022400,
  "data": {
    "conversation": {
      "id": "cm…", "status": "needs_human", "channel": "widget",
      "visitor": { "id": "v_…", "name": "Ana", "email": "ana@example.com" },
      "escalationReason": "visitor_request", "pageUrl": "https://example.com/pricing",
      "createdAt": "…", "lastMessageAt": "…", "inboxUrl": "${base}/inbox?c=cm…"
    }
  }
}`}</Code>
        <p>
          <code>message.created</code> also includes <code>data.message</code> (id, sender, content, citations, authorName, createdAt). A test from the Developers page sends a <code>ping</code> event.
        </p>
        <p>
          Reply with any <strong>2xx</strong> within 10 seconds. Anything else (an error, a redirect, a timeout) is retried {RETRY_DELAYS_SECONDS.length} more times: after{" "}
          {RETRY_DELAYS_SECONDS.map(human).join(", ")}. Every attempt shows in the delivery log, where you can also retry by hand. Events can arrive more than once or slightly out of order.
        </p>

        <H2 id="verify">Verifying signatures</H2>
        <p>
          Each webhook has its own signing secret (shown once when you add it). The signature is HMAC-SHA256 of <code>{"<t>.<raw body>"}</code>. Check it and reject anything older than 5 minutes:
        </p>
        <Code>{`import { createHmac, timingSafeEqual } from "node:crypto";

function verifyOstel(secret, rawBody, header) {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return false;
  const expected = createHmac("sha256", secret).update(\`\${parts.t}.\${rawBody}\`).digest("hex");
  const got = Buffer.from(parts.v1 ?? "");
  return got.length === expected.length && timingSafeEqual(Buffer.from(expected), got);
}`}</Code>

        <H2 id="zapier">Zapier &amp; Make</H2>
        <p className="font-medium">Zapier: do something when a chat needs a human</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            Create a Zap. Trigger: <strong>Webhooks by Zapier</strong> → <strong>Catch Hook</strong>. Copy the URL it gives you.
          </li>
          <li>
            In Ostel, <Link href="/developers" className="underline">Developers</Link> → Event webhooks: paste the URL, tick “A chat needs a human”, Add webhook, then “Send test event”.
          </li>
          <li>Back in Zapier, “Test trigger” picks up the event. Add any action: a Slack or Teams message, a row in Google Sheets, a task in your CRM.</li>
        </ol>
        <p className="font-medium">Zapier: reply or add knowledge from a Zap</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Create a Read &amp; write API key on the Developers page.</li>
          <li>
            Action: <strong>Webhooks by Zapier</strong> → <strong>Custom Request</strong>, method POST, URL e.g. <code>{base}/api/v1/knowledge/sources</code>, data{" "}
            <code>{`{"type":"text","title":"…","text":"…"}`}</code>, header <code>Authorization: Bearer ostk_…</code> and <code>Content-Type: application/json</code>.
          </li>
        </ol>
        <p className="font-medium">Make</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            New scenario → <strong>Webhooks</strong> → <strong>Custom webhook</strong> → Add. Copy the address, paste it in Ostel (as above) and send a test event so Make learns the data structure.
          </li>
          <li>
            To call the API, add an <strong>HTTP</strong> → <strong>Make a request</strong> module with the URL, method, the <code>Authorization</code> header and a JSON body.
          </li>
        </ol>
        <p className="text-stone">
          Zapier and Make don&apos;t check the signature for you. That&apos;s fine for notifications; if a Zap changes things, keep its hook URL private or verify the signature in a Code step.
        </p>
      </div>
    </div>
  );
}
