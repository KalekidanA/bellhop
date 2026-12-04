import type { Metadata } from "next";
import { EmptyState, PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Billing" };

export default function BillingPage() {
  return (
    <>
      <PageHeader title="Billing" description="One flat price. Unlimited seats." />
      <EmptyState title="You're on the Free plan" body="1 widget, 20 knowledge pages and the Bellhop badge. Pro is $19/mo flat for everything unlimited. Checkout is coming in a later update." />
    </>
  );
}
