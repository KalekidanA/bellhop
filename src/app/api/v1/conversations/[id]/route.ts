import { apiJson, withApi } from "@/lib/api/http";
import { getConversation } from "@/lib/api/v1";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (req: Request, { params }: Ctx) => withApi(req, "read", async (ctx) => apiJson(await getConversation(ctx, (await params).id)));
