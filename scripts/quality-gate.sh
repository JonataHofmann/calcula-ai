#!/usr/bin/env bash
# Arquitetura + lint + typecheck + test + build. Roda todas as etapas e resume no fim.
# Uso: scripts/quality-gate.sh [--changed [base]]
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

filter=()
if [[ "${1:-}" == "--changed" ]]; then
  base="${2:-main}"
  git rev-parse --verify --quiet "$base" >/dev/null || { echo "base inexistente: $base" >&2; exit 2; }
  filter=("--filter=...[$base]")
elif [[ $# -gt 0 ]]; then
  echo "uso: $0 [--changed [base]]" >&2; exit 2
fi
[[ -d node_modules ]] || { echo "rode 'pnpm install' antes" >&2; exit 2; }

summary=()
status=0
step() {
  local name="$1"; shift
  echo; echo "=============== $name ==============="
  if "$@"; then summary+=("OK     $name"); else summary+=("FALHOU $name"); status=1; fi
}

step "arch" bash scripts/check-architecture.sh --no-build
for task in lint typecheck test build; do
  step "$task" pnpm exec turbo run "$task" --continue ${filter[@]+"${filter[@]}"}
done

echo; echo "=============== resumo ==============="
printf '%s\n' "${summary[@]}"
exit $status
