import type { Metadata } from "next";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return <SignupForm referral={ref && /^[a-z0-9]{4,32}$/i.test(ref) ? ref : undefined} />;
}
