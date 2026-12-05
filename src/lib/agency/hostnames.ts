const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/** Last two labels (good enough for our own apex, e.g. thalorlabs.app). */
const apex = (host: string) => host.split(".").slice(-2).join(".");

/**
 * Normalises and validates a hostname an agency wants to use. Rejects IPs, single labels,
 * localhost and anything on our own domain. Returns null when unusable.
 */
export function normalizeHostname(input: string, appHost: string): string | null {
  let h = input.trim().toLowerCase();
  h = h.replace(/^[a-z]+:\/\//, "").split(/[/?#]/)[0]!.replace(/:\d+$/, "").replace(/\.$/, "");
  if (h.length > 253 || !h.includes(".")) return null;
  const labels = h.split(".");
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (/^\d+$/.test(labels.at(-1)!)) return null; // IPv4
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return null;
  const app = appHost.toLowerCase();
  if (h === app || h === apex(app) || h.endsWith(`.${apex(app)}`)) return null;
  return h;
}

type HostRow = { agencyId: string; status: string };

/** Only the agency that added a hostname may see, refresh or delete it. */
export const ownsHostname = (row: HostRow | null | undefined, agencyId: string) => !!row && row.agencyId === agencyId;

/** A verified custom hostname serves its agency's workspace and that agency's clients — nobody else's. */
export function hostServesWorkspace(row: HostRow | null | undefined, workspace: { id: string; agencyId: string | null }) {
  if (!row || row.status !== "active") return false;
  return workspace.id === row.agencyId || workspace.agencyId === row.agencyId;
}
