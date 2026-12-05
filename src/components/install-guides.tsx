import { INSTALL_GUIDES } from "@/lib/checklist";

/** Step-by-step "where do I paste this?" help per site builder. Plain <details>, works without JS. */
export function InstallGuides() {
  return (
    <div className="mt-4" data-testid="install-guides">
      <p className="text-sm font-medium">Where do I paste it?</p>
      <p className="text-xs text-stone">Pick the tool your website is built with.</p>
      <div className="mt-2 divide-y divide-line rounded-md border border-line">
        {INSTALL_GUIDES.map((g) => (
          <details key={g.name} className="group px-3 py-2">
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm">
              {g.name}
              <span className="text-stone transition-transform group-open:rotate-45" aria-hidden="true">
                +
              </span>
            </summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-ink/80">
              <li>Copy the code above.</li>
              {g.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
              <li>Open your website and look for the chat bubble in the corner.</li>
            </ol>
          </details>
        ))}
      </div>
    </div>
  );
}
