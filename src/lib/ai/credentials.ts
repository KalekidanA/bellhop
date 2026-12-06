import "server-only";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { AiProvider, CredentialSource } from "@/generated/prisma/enums";
import { last4, redactError } from "./keys";
import { DEFAULT_CHAT_MODEL, DEFAULT_EMBED_MODEL } from "./models";
import { enqueueJob } from "@/lib/jobs";
import { openRouterMonthlySpend } from "./openrouter";
import type { ProviderCredential } from "./provider";
import { clearWidgetAvailability } from "@/lib/widget-config-cache";

const aad = (workspaceId: string) => `aicred:${workspaceId}`;

export async function storeCredential(opts: {
  workspaceId: string;
  provider: AiProvider;
  source: CredentialSource;
  apiKey: string;
  creditLimit?: number | null;
}) {
  const sealed = encryptSecret(opts.apiKey, aad(opts.workspaceId));
  const data = {
    provider: opts.provider,
    source: opts.source,
    ...sealed,
    last4: last4(opts.apiKey),
    chatModel: DEFAULT_CHAT_MODEL[opts.provider],
    embedModel: DEFAULT_EMBED_MODEL[opts.provider],
    creditLimit: opts.creditLimit ?? null,
    lastError: null,
    verifiedAt: new Date(),
  };
  await db.aiCredential.upsert({
    where: { workspaceId: opts.workspaceId },
    create: { workspaceId: opts.workspaceId, ...data },
    update: data,
  });
  clearWidgetAvailability(opts.workspaceId);
  // A new key may be able to embed chunks that were indexed without one.
  await enqueueJob("embed_workspace", { workspaceId: opts.workspaceId });
}

export type AiUnavailableReason = "no_key" | "spend_cap" | "key_error";

export class AiUnavailableError extends Error {
  constructor(readonly reason: AiUnavailableReason, message: string) {
    super(message);
  }
}

// The only place a stored key is decrypted. Never pass the result to a client component.
export async function loadProviderCredential(workspaceId: string): Promise<ProviderCredential> {
  const row = await db.aiCredential.findUnique({ where: { workspaceId } });
  if (!row) throw new AiUnavailableError("no_key", "No AI key is connected.");
  let apiKey: string;
  try {
    apiKey = decryptSecret(row, aad(workspaceId));
  } catch {
    await recordAiError(workspaceId, "Stored key could not be decrypted. Reconnect your AI.");
    throw new AiUnavailableError("key_error", "Stored AI key could not be decrypted.");
  }
  if (row.provider === "OPENROUTER" && row.creditLimit != null) {
    const spent = await openRouterMonthlySpend(apiKey, row.id).catch(() => null);
    if (spent != null && spent >= Number(row.creditLimit)) {
      throw new AiUnavailableError("spend_cap", `Monthly AI spend cap of $${row.creditLimit} reached.`);
    }
  }
  return { provider: row.provider, apiKey, chatModel: row.chatModel, embedModel: row.embedModel };
}

export async function recordAiError(workspaceId: string, err: unknown) {
  await db.aiCredential.updateMany({ where: { workspaceId }, data: { lastError: redactError(err) } });
  clearWidgetAvailability(workspaceId);
}

export async function clearAiError(workspaceId: string) {
  await db.aiCredential.updateMany({ where: { workspaceId, NOT: { lastError: null } }, data: { lastError: null } });
  clearWidgetAvailability(workspaceId);
}
