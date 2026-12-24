#!/usr/bin/env bash
# Uso: scripts/new-adr.sh "<título>"
set -euo pipefail
cd "$(dirname "$0")/.."
title="${1:-}"
[[ -n "$title" ]] || { echo "uso: $0 \"<título>\"" >&2; exit 2; }
last=$(ls docs/decisions | sed -nE 's/^ADR-([0-9]+)-.*/\1/p' | sort -n | tail -1)
num=$(printf '%03d' $(( 10#${last:-0} + 1 )))
slug=$(node -e 'console.log(process.argv[1].normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,""))' "$title")
file="docs/decisions/ADR-$num-$slug.md"
printf '# ADR-%s: %s\n\n## Context\n\n## Problem\n\n## Decision\n\n## Alternatives\n\n## Consequences\n' "$num" "$title" > "$file"
echo "$file"
