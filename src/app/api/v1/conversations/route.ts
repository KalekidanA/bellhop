import { apiJson, withApi } from "@/lib/api/http";
import { listConversations } from "@/lib/api/v1";

export const GET = (req: Request) => withApi(req, "read", async (ctx) => apiJson(await listConversations(ctx, new URL(req.url).searchParams)));
