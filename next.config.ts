import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  serverExternalPackages: ["pg", "unpdf"],
  // Knowledge uploads are capped at 10 MB; leave room for multipart overhead.
  // widget.js has a fixed URL on customer sites: short cache so updates roll out quickly.
  headers: async () => [{ source: "/widget.js", headers: [{ key: "Cache-Control", value: "public, max-age=300, stale-while-revalidate=86400" }] }],
  experimental: { serverActions: { bodySizeLimit: "11mb" }, proxyClientMaxBodySize: "11mb" },
};

export default nextConfig;
