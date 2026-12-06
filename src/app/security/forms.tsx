"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { cancelSetup, confirmSetupAction, startSetup, type SecurityState } from "./actions";

const codeField = (label = "Code from your app") => (
  <Field label={label} name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={20} />
);

export function BackupCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join("\n");
  return (
    <div className="space-y-3" data-testid="backup-codes">
      <p className="text-sm">
        <strong>Save these backup codes</strong> somewhere safe (a password manager or printed). Each works once if you lose your
        phone. They won&apos;t be shown again.
      </p>
      <ul className="grid grid-cols-2 gap-2 rounded-md border border-line bg-paper p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="rounded-md border border-line px-3 py-1.5 text-sm hover:border-stone"
          onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}
        >
          {copied ? "Copied" : "Copy codes"}
        </button>
        <a
          className="rounded-md border border-line px-3 py-1.5 text-sm hover:border-stone"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Ostel backup codes\n\n${text}\n`)}`}
          download="ostel-backup-codes.txt"
        >
          Download
        </a>
        <Link href="/inbox" className="rounded-md bg-ember px-3 py-1.5 text-sm text-white hover:bg-ember-dark">
          I saved them, continue
        </Link>
      </div>
    </div>
  );
}

export function StartSetup() {
  const [state, action] = useActionState(startSetup, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton pendingText="Starting…">Set up two-step login</SubmitButton>
    </form>
  );
}

export function ConfirmSetup() {
  const [state, action] = useActionState(confirmSetupAction, undefined);
  if (state?.codes) return <BackupCodes codes={state.codes} />;
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      {codeField()}
      <SubmitButton pendingText="Checking…">Turn on two-step login</SubmitButton>
    </form>
  );
}

export function CancelSetup() {
  return (
    <form action={cancelSetup}>
      <button className="text-sm text-stone underline underline-offset-2 hover:text-ink">Cancel setup</button>
    </form>
  );
}

export function CodeAction(props: {
  action: (s: SecurityState, f: FormData) => Promise<SecurityState>;
  title: string;
  text: string;
  button: string;
  danger?: boolean;
}) {
  const [state, action] = useActionState(props.action, undefined);
  if (state?.codes) return <BackupCodes codes={state.codes} />;
  return (
    <form action={action} className="space-y-3 border-t border-line pt-4">
      <h2 className="text-lg">{props.title}</h2>
      <p className="text-sm text-stone">{props.text}</p>
      <FormMessage state={state} />
      {codeField()}
      <SubmitButton variant={props.danger ? "danger" : "ghost"} pendingText="Checking…">
        {props.button}
      </SubmitButton>
    </form>
  );
}
