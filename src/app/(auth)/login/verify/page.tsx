import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getPendingSession, getSession } from "@/lib/auth";
import { safeNext } from "@/lib/safe-next";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Two-step login" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNext((await searchParams).next);
  if (await getSession()) redirect(next);
  if (!(await getPendingSession())) redirect("/login");
  return <VerifyForm next={next} />;
}
