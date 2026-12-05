"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { openPortal, startCheckout } from "./actions";

export function UpgradeButton() {
  const [state, action] = useActionState(startCheckout, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton pendingText="Opening checkout…">Upgrade to Pro, $19/mo</SubmitButton>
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
