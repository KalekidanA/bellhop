import { apiJson, readJson, withApi } from "@/lib/api/http";
import { addSource, listSources } from "@/lib/api/v1";

export const GET = (req: Request) => withApi(req, "read", async (ctx) => apiJson(await listSources(ctx)));

export const POST = (req: Request) =>
  withApi(req, "write", async (ctx) => {
    const r = await addSource(ctx, await readJson(req));
    return apiJson(r, r.existed ? 200 : 201);
  });
