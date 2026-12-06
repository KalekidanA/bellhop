import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["pg", "unpdf"],
  // Knowledge uploads are capped at 10 MB; leave room for multipart overhead.
  // widget.js has a fixed URL on customer sites: short cache so updates roll out quickly.
  headers: async () => [
    // s-maxage lets Cloudflare hold it for 5 minutes too; a deploy rolls out within ~5 minutes.
    { source: "/widget.js", headers: [{ key: "Cache-Control", value: "public, max-age=300, s-maxage=300, stale-while-revalidate=86400" }] },
    // Content-hashed copy: never changes, cache for a year everywhere.
    { source: "/widget.:hash([0-9a-f]{10}).js", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    // Icons, logos, OG art: a day in browsers, a week at the CDN.
    { source: "/:file(.*\\.(?:svg|png|ico|webp|jpg))", headers: [{ key: "Cache-Control", value: "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800" }] },
    { source: "/widget-manifest.json", headers: [{ key: "Cache-Control", value: "no-store" }] },
    // The service worker must update promptly; browsers re-check it, but never let a CDN pin an old one.
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache" }] },
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
      ],
    },
  ],
  experimental: { serverActions: { bodySizeLimit: "11mb" }, proxyClientMaxBodySize: "11mb" },
};

export default nextConfig;
