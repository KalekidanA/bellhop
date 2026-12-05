export function BellMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <circle cx="16" cy="6" r="2" fill="#D9572B" />
      <path d="M6 24c0-6 4.5-11 10-11s10 5 10 11" stroke="#D9572B" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M3.5 25.5h25" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2">
      <BellMark />
      <span className="font-serif text-xl">Bellhop</span>
    </span>
  );
}

/** Our logo, or a white-label brand's (logo image or name). */
export function BrandLogo({ brand }: { brand: { name: string; logoUrl: string | null; whiteLabel: boolean } }) {
  if (!brand.whiteLabel) return <Logo />;
  return (
    <span className="inline-flex items-center gap-2">
      {brand.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logoUrl} alt="" className="h-6 w-auto max-w-24 object-contain" />
      ) : null}
      <span className="font-serif text-xl">{brand.name}</span>
    </span>
  );
}

/** Recolors the primary accent for a white-label brand. */
export const brandStyle = (brand: { color: string; whiteLabel: boolean }) =>
  (brand.whiteLabel && /^#[0-9a-f]{6}$/i.test(brand.color) ? { "--color-ember": brand.color, "--color-ember-dark": brand.color } : {}) as React.CSSProperties;
