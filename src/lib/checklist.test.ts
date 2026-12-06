import { describe, expect, it } from "vitest";
import { checklistSteps, INSTALL_GUIDES, type ChecklistFacts } from "./checklist";

const none: ChecklistFacts = {
  aiConnected: false,
  knowledge: false,
  customized: false,
  installed: false,
  team: false,
  supportEmail: false,
  sendingDomain: false,
  clients: false,
  clientBrand: false,
};
const keys = (plan: Parameters<typeof checklistSteps>[0], isClient = false) => checklistSteps(plan, none, { isClient }).map((s) => s.key);

describe("plan-aware checklist", () => {
  it("Free and Pro: connect AI → website → look → install → team", () => {
    expect(keys("FREE")).toEqual(["ai", "knowledge", "widget", "install", "team"]);
    expect(keys("PRO")).toEqual(["ai", "knowledge", "widget", "install", "team"]);
  });
  it("Business: AI included (done), plus support email and own sending domain (optional)", () => {
    const steps = checklistSteps("BUSINESS", none);
    expect(steps.map((s) => s.key)).toEqual(["ai_included", "knowledge", "widget", "install", "support_email", "sending_domain", "team"]);
    expect(steps[0]).toMatchObject({ title: "AI is included", done: true });
    expect(steps.find((s) => s.key === "sending_domain")!.optional).toBe(true);
    expect(steps.some((s) => s.key === "ai")).toBe(false);
  });
  it("Agency: AI included, first client, branded client login", () => {
    expect(keys("AGENCY")).toEqual(["ai_included", "client", "knowledge", "widget", "install", "client_brand", "team"]);
  });
  it("an agency's client workspace: AI included, no agency-only steps", () => {
    expect(keys("AGENCY", true)).toEqual(["ai_included", "knowledge", "widget", "install", "team"]);
  });
  it("every step explains what, why and how long", () => {
    for (const plan of ["FREE", "PRO", "BUSINESS", "AGENCY"] as const)
      for (const s of checklistSteps(plan, none)) {
        expect(s.learn.what.length).toBeGreaterThan(10);
        expect(s.learn.why.length).toBeGreaterThan(10);
        expect(s.learn.time).toMatch(/^~\d+ min|^Done/);
      }
  });
  it("steps are done from real facts; optional steps don't block 'all set'", () => {
    const steps = checklistSteps("BUSINESS", { ...none, knowledge: true, customized: true, installed: true, team: true, supportEmail: true });
    expect(steps.filter((s) => !s.done && !s.optional)).toEqual([]);
  });
  it("install help covers the common site builders", () => {
    expect(INSTALL_GUIDES.map((g) => g.name)).toEqual(["WordPress", "Wix", "Squarespace", "Shopify", "Webflow", "Plain HTML"]);
  });
});
