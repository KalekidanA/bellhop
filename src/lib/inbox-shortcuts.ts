export type ShortcutAction = "next" | "prev" | "reply" | "resolve" | "assign_me" | "hand_back" | "help";

export const SHORTCUTS: { key: string; action: ShortcutAction; label: string }[] = [
  { key: "j", action: "next", label: "Next conversation" },
  { key: "k", action: "prev", label: "Previous conversation" },
  { key: "r", action: "reply", label: "Reply" },
  { key: "e", action: "resolve", label: "Resolve" },
  { key: "a", action: "assign_me", label: "Assign to me" },
  { key: "h", action: "hand_back", label: "Hand back to AI" },
  { key: "?", action: "help", label: "Show these shortcuts" },
];

const BY_KEY = new Map(SHORTCUTS.map((s) => [s.key, s.action]));

/** The inbox action for a key press, or null. Ignored while typing in a field or with modifier keys (Shift only for "?"). */
export function shortcutFor(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; inField: boolean }): ShortcutAction | null {
  if (e.inField || e.metaKey || e.ctrlKey || e.altKey) return null;
  return BY_KEY.get(e.key) ?? null;
}

/** Index of the conversation to open for j/k (wraps at neither end). */
export function stepIndex(currentIndex: number, length: number, dir: 1 | -1) {
  if (!length) return -1;
  if (currentIndex < 0) return dir === 1 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, currentIndex + dir));
}
