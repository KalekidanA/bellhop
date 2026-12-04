import Link from "next/link";
import { Logo } from "@/components/logo";

export default async function Home({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  const signup = ref ? `/signup?ref=${encodeURIComponent(ref)}` : "/signup";
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col px-6 py-10">
      <header className="flex items-center justify-between">
        <Logo />
        <Link href="/login" className="text-sm underline underline-offset-2">
          Log in
        </Link>
      </header>
      <section className="flex flex-1 flex-col justify-center py-20">
        <h1 className="text-4xl leading-tight sm:text-5xl">Your website&apos;s front desk.</h1>
        <p className="mt-4 max-w-xl text-lg text-ink/80">
          $19/mo flat. Unlimited seats, unlimited AI answers, and a real human when it matters.
        </p>
        <div className="mt-8">
          <Link href={signup} className="inline-block rounded-md bg-ember px-5 py-3 text-sm font-medium text-white hover:bg-ember-dark">
            Start free
          </Link>
        </div>
      </section>
    </main>
  );
}
