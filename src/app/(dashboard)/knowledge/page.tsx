import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Knowledge" };

export default function KnowledgePage() {
  return (
    <>
      <PageHeader title="Knowledge" description="What your AI knows about your business." />
      <EmptyState title="Nothing indexed yet" body="Paste your website URL or upload docs and Bellhop will learn from them. Coming in the next update." />
    </>
  );
}
