import type { MetadataRoute } from "next";
import { appUrl } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/signup", "/login", "/docs/api", "/terms", "/privacy"].map((path) => ({ url: `${appUrl()}${path}`, changeFrequency: "monthly", priority: path ? 0.5 : 1 }));
}
