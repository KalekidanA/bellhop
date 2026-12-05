import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/inbox", "/knowledge", "/widget$", "/ai-key", "/team", "/billing", "/settings", "/start", "/dev/"] },
    sitemap: `${appUrl()}/sitemap.xml`,
  };
}
