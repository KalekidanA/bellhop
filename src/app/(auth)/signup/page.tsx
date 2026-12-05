import type { Metadata } from "next";
import { parsePlanParam, signupPlanNote } from "@/lib/plan-fit";
import { demoUrl } from "@/lib/demo/session";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Create your account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ ref?: string; plan?: string; site?: string }> }) {
  const { ref, plan, site } = await searchParams;
  const picked = parsePlanParam(plan);
  return <SignupForm referral={ref && /^[a-z0-9]{4,32}$/i.test(ref) ? ref : undefined} plan={picked} planNote={signupPlanNote(picked)} site={site ? demoUrl(site) : null} />;
}
