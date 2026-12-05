export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-pulse space-y-4">
      <div className="h-8 w-48 rounded bg-line/70" />
      <div className="h-4 w-80 max-w-full rounded bg-line/50" />
      <div className="h-40 rounded-xl border border-line bg-card" />
    </div>
  );
}
