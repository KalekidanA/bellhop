import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace, stepUpNeeded } from "@/lib/auth";
import { StepUpCard } from "@/components/step-up";
import { db } from "@/lib/db";
import { CHAT_MODELS, PROVIDER_LABEL } from "@/lib/ai/models";
import { disconnectAi } from "./actions";
import Link from "next/link";
import { agencyContextFor } from "@/lib/agency/context";
import { AutoTestAnswer, ManualKeyForm, OpenRouterConnectForm, SettingsForm, TestConnectionForm } from "./forms";

export const metadata: Metadata = { title: "AI Key" };

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  connected: { tone: "ok", text: "OpenRouter is connected." },
  cancelled: { tone: "error", text: "OpenRouter connection was cancelled." },
  expired: { tone: "error", text: "That connection link expired. Please try again." },
  forbidden: { tone: "error", text: "Only owners and admins can connect AI." },
  failed: { tone: "error", text: "OpenRouter didn't return a key. Please try again." },
  invalid: { tone: "error", text: "Something went wrong with the connection. Please try again." },
};

const KEY_HELP = [
  {
    name: "OpenAI (ChatGPT)",
    starts: "sk-",
    steps: ["Sign in at platform.openai.com (this is separate from the ChatGPT app).", "Open “API keys” in the menu, or go to platform.openai.com/api-keys.", "Click “Create new secret key”, give it a name like Ostel, and copy it."],
  },
  {
    name: "Anthropic (Claude)",
    starts: "sk-ant-",
    steps: ["Sign in at console.anthropic.com (this is separate from the Claude app).", "Go to Settings → API keys.", "Click “Create key”, name it Ostel, and copy it."],
  },
  {
    name: "OpenRouter",
    starts: "sk-or-",
    steps: ["Sign in at openrouter.ai.", "Go to Settings → Keys (openrouter.ai/settings/keys).", "Click “Create key”, name it Ostel, and copy it."],
  },
];

function KeyHelp() {
  return (
    <details className="group mt-4 rounded-md border border-line px-3 py-2" data-testid="key-help">
      <summary className="cursor-pointer list-none text-sm font-medium">Where do I find my key?</summary>
      <p className="mt-2 text-xs text-stone">A key is a long password-like code. Copy it and paste it above. It only works for Ostel once you paste it here.</p>
      <div className="mt-2 space-y-3">
        {KEY_HELP.map((p) => (
          <div key={p.name}>
            <p className="text-sm font-medium">
              {p.name} <span className="font-normal text-stone">(starts with {p.starts})</span>
            </p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm text-ink/80">
              {p.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </details>
  );
}

const choice = "block rounded-xl border border-line bg-card p-5 hover:border-ember";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-card p-5">
      <h2 className="mb-3 text-lg">{title}</h2>
      {children}
    </section>
  );
}

export default async function AIKeyPage({ searchParams }: { searchParams: Promise<{ openrouter?: string; connected?: string; have?: string }> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const { openrouter, connected, have } = await searchParams;
  const notice = openrouter ? NOTICES[openrouter] : undefined;
  const justConnected = openrouter === "connected" || !!connected;
  const included = (await agencyContextFor(workspace.id))?.active ?? false;
  const manager = canManage(membership.role);
  if (manager && (await stepUpNeeded()))
    return (
      <>
        <PageHeader title="AI Key" />
        <StepUpCard next="/ai-key" what="your AI key" />
      </>
    );
  const cred = await db.aiCredential.findUnique({
    where: { workspaceId: workspace.id },
    select: {
      provider: true,
      source: true,
      last4: true,
      chatModel: true,
      embedModel: true,
      creditLimit: true,
      lastError: true,
      verifiedAt: true,
    },
  });

  return (
    <>
      <PageHeader
        title="AI Key"
        description={
          included
            ? "AI is included in your plan. You can also connect your own AI service as a backup."
            : "Ostel needs an AI service to write answers. You pay that service directly, and we never add a markup."
        }
      />
      <div className="space-y-6">
        {included && (
          <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm" data-testid="ai-included">
            <span className="font-medium text-moss">AI is included ✓</span> Nothing to set up. If you connect your own key below, it only takes over when this
            month&apos;s{" "}
            <Link href="/billing#ai-allowance" className="underline underline-offset-2">
              AI credits
            </Link>{" "}
            run out.
          </p>
        )}
        {cred && justConnected && manager && <AutoTestAnswer />}
        {notice && (
          <p
            role={notice.tone === "ok" ? "status" : "alert"}
            className={`rounded-md border px-3 py-2 text-sm ${
              notice.tone === "ok" ? "border-moss/30 bg-moss/5 text-moss" : "border-ember/30 bg-ember/5 text-ember-dark"
            }`}
          >
            {notice.text}
          </p>
        )}

        {cred ? (
          <>
            <Card title="Connected">
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-stone">Provider</dt>
                <dd>
                  {PROVIDER_LABEL[cred.provider]}{" "}
                  <span className="text-xs text-stone">({cred.source === "OAUTH_PKCE" ? "1-click setup" : "your key"})</span>
                </dd>
                <dt className="text-stone">Key</dt>
                <dd className="font-mono">••••{cred.last4}</dd>
                <dt className="text-stone">Model</dt>
                <dd className="font-mono text-xs leading-5">{cred.chatModel}</dd>
                <dt className="text-stone">Knowledge search</dt>
                <dd>
                  {cred.embedModel
                    ? "Semantic + keyword"
                    : cred.provider === "ANTHROPIC"
                      ? "Keyword only (Anthropic has no embeddings)"
                      : "Keyword only"}
                </dd>
                {cred.provider === "OPENROUTER" && (
                  <>
                    <dt className="text-stone">Monthly cap</dt>
                    <dd>{cred.creditLimit ? `$${cred.creditLimit.toString()}` : "None"}</dd>
                  </>
                )}
                {cred.verifiedAt && (
                  <>
                    <dt className="text-stone">Last verified</dt>
                    <dd>{cred.verifiedAt.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</dd>
                  </>
                )}
              </dl>
              {cred.lastError && (
                <p role="alert" className="mt-4 rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
                  Last problem: {cred.lastError}
                </p>
              )}
            </Card>
            {manager && (
              <>
                <Card title="Settings">
                  <SettingsForm
                    provider={cred.provider}
                    models={CHAT_MODELS[cred.provider]}
                    chatModel={cred.chatModel}
                    creditLimit={cred.creditLimit === null ? null : Number(cred.creditLimit)}
                    included={included}
                  />
                </Card>
                <Card title="Check connection">
                  <TestConnectionForm />
                </Card>
                <Card title="Replace or remove">
                  <p className="mb-4 text-sm text-stone">Paste a new key below to replace this one, or disconnect AI entirely.</p>
                  <ManualKeyForm />
                  <form action={disconnectAi} className="mt-5 border-t border-line pt-4">
                    <button className="text-sm text-ember underline underline-offset-2">Disconnect AI</button>
                  </form>
                </Card>
              </>
            )}
          </>
        ) : manager && have === "yes" ? (
          <Card title="Paste your key">
            <p className="mb-4 text-sm text-stone">Works with keys from OpenAI, Anthropic (Claude) and OpenRouter. We check it with one free test, then keep it locked away.</p>
            <ManualKeyForm />
            <KeyHelp />
            <p className="mt-4 text-sm">
              <Link href="/ai-key?have=no" className="underline underline-offset-2">
                No key after all? Get one in 1 click
              </Link>
            </p>
          </Card>
        ) : manager && have === "no" ? (
          <Card title="Get one in 1 click">
            <p className="mb-2 text-sm">
              When you click the button, OpenRouter&apos;s website opens, where you create a free account (or sign in) and approve Ostel. You then come straight
              back here and your key is filled in automatically.
            </p>
            <p className="mb-4 text-sm text-stone">
              OpenRouter is a service that gives you access to many AI models. Most of them need a few dollars of credit on your OpenRouter account. We suggest a
              $5 monthly spend cap, so you&apos;re never surprised by the bill.
            </p>
            <OpenRouterConnectForm initialCap={5} label="Get my key in 1 click" />
            <p className="mt-4 text-sm">
              <Link href="/ai-key?have=yes" className="underline underline-offset-2">
                I already have a key
              </Link>
            </p>
          </Card>
        ) : manager ? (
          <section className="space-y-4" data-testid="have-key-question">
            <h2 className="text-xl">Ostel needs an AI service to write answers. Do you already have one?</h2>
            <p className="text-sm text-stone">For example a paid account with OpenAI (ChatGPT), Anthropic (Claude) or OpenRouter. Not sure? Pick “No”.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Link href="/ai-key?have=yes" className={choice}>
                <span className="block text-lg">Yes, I have one</span>
                <span className="mt-1 block text-sm text-stone">Paste your key. We show you where to find it.</span>
              </Link>
              <Link href="/ai-key?have=no" className={choice}>
                <span className="block text-lg">No, or not sure</span>
                <span className="mt-1 block text-sm text-stone">Get one in 1 click. Takes about 3 minutes.</span>
              </Link>
            </div>
            {!included && (
              <p className="text-sm">
                <Link href="/billing?plan=BUSINESS#plans" className="text-ember underline underline-offset-2" data-testid="skip-to-business">
                  Skip setting up AI — get Business with AI included
                </Link>
              </p>
            )}
          </section>
        ) : (
          <Card title="No AI connected">
            <p className="text-sm text-stone">Ask a workspace owner or admin to connect AI.</p>
          </Card>
        )}

        <p className="text-xs leading-relaxed text-stone">
          Keys are encrypted with AES-256-GCM and only decrypted on our server at the moment of an AI call. We show the
          last 4 characters and nothing more.
        </p>
      </div>
    </>
  );
}
