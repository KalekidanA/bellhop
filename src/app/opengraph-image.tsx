import { ImageResponse } from "next/og";

export const alt = "Bellhop — your website's front desk. $29/mo flat, unlimited seats, unlimited AI answers.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#FAF7F2", color: "#1F1B16", padding: 80, fontFamily: "Georgia, serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 40 }}>
          <svg width="56" height="56" viewBox="0 0 32 32" fill="none">
            <circle cx="16" cy="6" r="2" fill="#D9572B" />
            <path d="M6 24c0-6 4.5-11 10-11s10 5 10 11" stroke="#D9572B" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M3.5 25.5h25" stroke="#1F1B16" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          Bellhop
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
