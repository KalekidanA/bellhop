import "server-only";
import { assertPublicHost } from "@/lib/knowledge/fetch";

/** Null if `raw` is a usable webhook target (https, public host), else a plain error message. */
export async function webhookUrlError(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return "Enter a full URL, like https://example.com/hooks/ostel.";
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && process.env.NODE_ENV !== "production")) return "Webhook URLs must use https.";
  try {
    await assertPublicHost(url);
  } catch (err) {
    return err instanceof Error ? err.message : "That URL can't be used.";
  }
  return null;
}
