import { apiJson, withApi } from "@/lib/api/http";
import { setResolved } from "@/lib/api/v1";

type Ctx = { params: Promise<{ id: string }> };

export const POST = (req: Request, { params }: Ctx) => withApi(req, "write", async (ctx) => apiJson(await setResolved(ctx, (await params).id, false)));
