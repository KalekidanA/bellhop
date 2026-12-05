"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { openPortal, startCheckout } from "./actions";

export function UpgradeButton({ plan = "PRO" }: { plan?: "PRO" | "AGENCY" }) {
  const [state, action] = useActionState(startCheckout, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="plan" value={plan} />
      <SubmitButton pendingText="Opening checkout…" variant={plan === "AGENCY" ? "ghost" : "primary"}>
        {plan === "AGENCY" ? "Upgrade to Agency, $189/mo" : "Upgrade to Pro, $19/mo"}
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
