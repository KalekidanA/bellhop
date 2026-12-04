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
