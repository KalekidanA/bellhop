import { apiJson, withApi } from "@/lib/api/http";
import { getUsage } from "@/lib/api/v1";

export const GET = (req: Request) => withApi(req, "read", async (ctx) => apiJson(await getUsage(ctx)));
