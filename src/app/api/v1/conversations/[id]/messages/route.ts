import { apiJson, readJson, withApi } from "@/lib/api/http";
import { listMessages, sendReply } from "@/lib/api/v1";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) =>
  withApi(req, "read", async (ctx) => apiJson(await listMessages(ctx, (await params).id, new URL(req.url).searchParams)));

/** Sends an agent reply (takes the chat over from the AI, like replying in the inbox). */
export const POST = (req: Request, { params }: Ctx) => withApi(req, "write", async (ctx) => apiJson(await sendReply(ctx, (await params).id, await readJson(req)), 201));
