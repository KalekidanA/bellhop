import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { CHAT_MODELS, PROVIDER_LABEL } from "@/lib/ai/models";
import { disconnectAi } from "./actions";
import { ManualKeyForm, OpenRouterConnectForm, SettingsForm, TestConnectionForm } from "./forms";

export const metadata: Metadata = { title: "AI Key" };

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  connected: { tone: "ok", text: "OpenRouter connected. Your AI is ready." },
  cancelled: { tone: "error", text: "OpenRouter connection was cancelled." },
  expired: { tone: "error", text: "That connection link expired. Please try again." },
  forbidden: { tone: "error", text: "Only owners and admins can connect AI." },
  failed: { tone: "error", text: "OpenRouter didn't return a key. Please try again." },
  invalid: { tone: "error", text: "Something went wrong with the connection. Please try again." },
};

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-card p-5">
      <h2 className="mb-3 text-lg">{title}</h2>
      {children}
    </section>
  );
}

export default async function AIKeyPage({ searchParams }: { searchParams: Promise<{ openrouter?: string }> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const { openrouter } = await searchParams;
  const notice = openrouter ? NOTICES[openrouter] : undefined;
  const manager = canManage(membership.role);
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
      <PageHeader title="AI Key" description="Bring your own AI key. Your AI usage is billed by your provider, never marked up by us." />
      <div className="space-y-6">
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
        ) : manager ? (
          <>
            <Card title="Recommended: 1-click setup">
              <p className="mb-4 text-sm text-stone">
                Sign in to OpenRouter (or create a free account) and approve the connection. We get a key just for your
                workspace. No copying, no pasting.
              </p>
              <OpenRouterConnectForm />
            </Card>
            <Card title="I already have an API key">
              <p className="mb-4 text-sm text-stone">Works with OpenAI, Anthropic and OpenRouter keys.</p>
              <ManualKeyForm />
            </Card>
          </>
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
