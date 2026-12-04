import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Inbox" };

export default function InboxPage() {
  return (
    <>
      <PageHeader title="Inbox" description="Conversations from your website land here." />
      <EmptyState title="No conversations yet" body="Once your widget is live, visitor chats and AI answers show up here in real time." />
    </>
  );
}
