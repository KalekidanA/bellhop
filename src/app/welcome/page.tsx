import type { Metadata } from "next";
import { getCurrentWorkspace } from "@/lib/auth";
import { parsePlanParam } from "@/lib/plan-fit";
import { AI_USE, BUSINESS_CATEGORIES, readProfile, TEAM_SIZES, VISITOR_RANGES } from "@/lib/profile";
import { saveProfile } from "./actions";
import { demoUrl } from "@/lib/demo/session";

export const metadata: Metadata = { title: "Welcome" };

function Choices({ name, legend, hint, options, value }: { name: string; legend: string; hint?: string; options: readonly { value: string; label: string }[]; value?: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium">{legend}</legend>
      {hint && <p className="mt-0.5 text-xs text-stone">{hint}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.value} className="cursor-pointer">
            <input type="radio" name={name} value={o.value} defaultChecked={value === o.value} className="peer sr-only" />
            <span className="inline-block rounded-full border border-line px-3 py-1.5 text-sm peer-checked:border-ember peer-checked:bg-ember peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-ember">
              {o.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ plan?: string; site?: string }> }) {
  const { workspace } = await getCurrentWorkspace();
  const p = readProfile(workspace.profile);
  const sp = await searchParams;
  const plan = parsePlanParam(sp.plan) ?? p.pickedPlan;
  const site = sp.site ? demoUrl(sp.site) : null;
  return (
    <form action={saveProfile} className="space-y-6">
      <div>
        <h1 className="text-2xl">Welcome! Tell us a little about you</h1>
        <p className="mt-1 text-sm text-stone">This helps us set things up for you. Every question is optional, and you can skip this screen.</p>
      </div>
      {plan && <input type="hidden" name="plan" value={plan} />}
      {site && <input type="hidden" name="fromDemo" value="1" />}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Your website address</span>
        <input
          name="website"
          inputMode="url"
          autoComplete="url"
          placeholder="yourbusiness.com"
          defaultValue={site ?? p.website ?? ""}
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none"
        />
        <span className="block text-xs text-stone">
          {site ? "This is the site you tried in the demo. We'll start reading it as soon as you continue." : "We'll read it later so the AI can answer from your own pages."}
        </span>
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">What does your business do?</span>
        <select
          name="category"
          defaultValue={p.category ?? ""}
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm focus:border-ember focus:outline-none"
        >
          <option value="">Choose one…</option>
          {BUSINESS_CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <Choices name="teamSize" legend="How many people are on your team?" options={TEAM_SIZES} value={p.teamSize} />
      <Choices name="visitors" legend="Roughly how many people visit your website each month?" options={VISITOR_RANGES} value={p.visitors} />
      <Choices
        name="usesAi"
        legend="Do you already use an AI service like ChatGPT/OpenAI, Claude or OpenRouter?"
        hint="A paid account with one of these, not just chatting on their website."
        options={AI_USE}
        value={p.usesAi}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="rounded-md bg-ember px-4 py-2 text-sm font-medium text-white hover:bg-ember-dark">
          Continue
        </button>
        <button type="submit" name="skip" value="1" formNoValidate className="text-sm text-stone underline underline-offset-2">
          Skip for now
        </button>
      </div>
    </form>
  );
}
