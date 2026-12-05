import type { Brand } from "@/lib/agency/brand";

const PAPER = "#FAF7F2";

/** Web app manifest. `brand` = a white-label custom domain (its name/logo, neutral fallback icons). */
export function appManifest(brand: Brand | null) {
  const name = brand?.name || "Ostel";
  const icons = brand
    ? [
        ...(brand.logoUrl ? [{ src: brand.logoUrl, sizes: "any", purpose: "any" }] : []),
        { src: "/icons/inbox-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/inbox-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      ]
    : [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ];
  return {
    id: "/inbox",
    name: brand ? `${name} inbox` : "Ostel inbox",
    short_name: name.slice(0, 12),
    description: "Answer your website chats from your phone.",
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: PAPER,
    theme_color: PAPER,
    icons,
    shortcuts: [{ name: "Needs human", url: "/inbox?f=needs_human" }],
  };
}
