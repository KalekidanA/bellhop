import type { Metadata } from "next";

export const metadata: Metadata = { title: "Offline" };
export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-2xl">You&apos;re offline</h1>
      <p className="text-sm text-stone">Your inbox needs a connection to show new chats. It will come back as soon as you&apos;re online.</p>
      <a href="/inbox" className="min-h-11 rounded-md bg-ink px-5 py-3 text-sm font-medium text-paper">
        Try again
      </a>
    </main>
  );
}
