import type { Metadata } from "next";
import { MagicForm } from "./magic-form";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function MagicPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <MagicForm token={token ?? ""} />;
}
