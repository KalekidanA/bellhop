import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
      <h1 className="text-3xl">Nobody at this desk.</h1>
      <p className="mt-2 text-sm text-stone">The page you&apos;re looking for doesn&apos;t exist.</p>
      <Link href="/" className="mt-6 text-sm underline underline-offset-2">
        Back to Bellhop
      </Link>
    </main>
  );
}
