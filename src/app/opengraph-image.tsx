import { ImageResponse } from "next/og";

export const alt = "Ostel — your website's front desk. $29/mo flat, unlimited seats, unlimited AI answers.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#FAF7F2", color: "#1F1B16", padding: 80, fontFamily: "Georgia, serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 40 }}>
          <svg width="56" height="56" viewBox="0 0 32 32" fill="none">
            <path d="M9 26V14a7 7 0 0 1 14 0v12" stroke="#D9572B" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="19" cy="19" r="1.3" fill="#D9572B" />
            <path d="M4.5 26.5h23" stroke="#1F1B16" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          Ostel
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 84, lineHeight: 1.05 }}>Your website&apos;s front desk.</div>
          <div style={{ fontSize: 36, color: "#8A8178" }}>$29/mo flat · unlimited seats · unlimited AI answers</div>
        </div>
        <div style={{ display: "flex", height: 10, width: 160, background: "#D9572B", borderRadius: 5 }} />
      </div>
    ),
    size,
  );
}
