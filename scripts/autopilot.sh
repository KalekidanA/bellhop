#!/usr/bin/env bash
# Runs every unchecked phase in PROGRESS.md, each in a brand-new Claude Code session.
# Usage: scripts/autopilot.sh [max_phases]
set -euo pipefail
cd "$(dirname "$0")/.."

max=${1:-10}
for ((i = 1; i <= max; i++)); do
  next=$(grep -E '^- \[ \]' PROGRESS.md | grep -v 'ON HOLD' | head -1 || true)
  if [[ -z "$next" ]]; then
    echo "All phases complete."
    exit 0
  fi
  echo "▶ Session $i: $next"
  before=$(git rev-parse HEAD)

  claude -p "Read CLAUDE.md and PROGRESS.md. Do the first unchecked phase in PROGRESS.md (\"$next\") per working rule 2: build it, run typecheck/lint/tests until green, commit, tick it in PROGRESS.md, update the notes for the next session, push. Don't ask questions; log decisions in DECISIONS.md. End with a 3-line summary." \
    --permission-mode auto --permission-prompts none

  if [[ "$(git rev-parse HEAD)" == "$before" ]]; then
    echo "✖ No commit from that session; stopping so you can look." >&2
    exit 1
  fi
done
echo "Stopped after $max sessions."
