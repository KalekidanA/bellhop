"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { openPortal, startCheckout } from "./actions";

export function UpgradeButton({ plan, label, primary = false }: { plan: "PRO" | "BUSINESS" | "AGENCY"; label: string; primary?: boolean }) {
  const [state, action] = useActionState(startCheckout, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="plan" value={plan} />
      <SubmitButton pendingText="One moment…" variant={primary ? "primary" : "ghost"}>
        {label}
      </SubmitButton>
    </form>
  );
}

export function PortalButton() {
  const [state, action] = useActionState(openPortal, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" pendingText="Opening…">Manage billing</SubmitButton>
    </form>
  );
}
