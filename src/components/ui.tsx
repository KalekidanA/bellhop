"use client";

import { useFormStatus } from "react-dom";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" };

const variants = {
  primary: "bg-ember text-white hover:bg-ember-dark",
  ghost: "border border-line bg-card text-ink hover:border-stone",
  danger: "border border-line bg-card text-ember hover:border-ember",
};

export function Button({ variant = "primary", className = "", ...props }: ButtonProps) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:opacity-60 ${variants[variant]} ${className}`}
    />
  );
}

export function SubmitButton({ children, pendingText, ...props }: ButtonProps & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} aria-busy={pending} {...props}>
      {pending ? (pendingText ?? "Working…") : children}
    </Button>
  );
}

export function Field({
  label,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      <input
        {...props}
        className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none"
      />
      {hint && <span className="block text-xs text-stone">{hint}</span>}
    </label>
  );
}

export function FormMessage({ state }: { state?: { error?: string; ok?: string } }) {
  if (state?.error)
    return (
      <p role="alert" className="rounded-md border border-ember/30 bg-ember/5 px-3 py-2 text-sm text-ember-dark">
        {state.error}
      </p>
    );
  if (state?.ok)
    return (
      <p role="status" className="rounded-md border border-moss/30 bg-moss/5 px-3 py-2 text-sm text-moss">
        {state.ok}
      </p>
    );
  return null;
}
