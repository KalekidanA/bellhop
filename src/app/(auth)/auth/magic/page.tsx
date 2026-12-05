import type { Metadata } from "next";
import { headers } from "next/headers";
import { customHostFor } from "@/lib/agency/custom-host";
import { MagicForm } from "./magic-form";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function MagicPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const custom = await customHostFor((await headers()).get("host"));
  return <MagicForm token={token ?? ""} brandName={custom?.brand.name} />;
}
