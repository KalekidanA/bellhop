import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "AI Key" };

export default function AIKeyPage() {
  return (
    <>
      <PageHeader title="AI Key" description="Bring your own AI key. Your AI cost goes to your provider, not us." />
      <EmptyState title="No AI connected" body="Connect OpenRouter in one click or paste an OpenAI, Anthropic or OpenRouter key. Coming in the next update." />
    </>
  );
}
