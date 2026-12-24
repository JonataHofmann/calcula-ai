#!/usr/bin/env bash
# Arquivos alterados (commitados, não commitados e novos) + avisos heurísticos para review.
# Uso: scripts/review-context.sh [base]
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
base="${1:-main}"
mb=$(git merge-base "$base" HEAD) || { echo "base inválida: $base" >&2; exit 2; }

files=$({ git diff --name-only "$mb"; git ls-files --others --exclude-standard; } | sort -u)
echo "== Arquivos alterados desde $base =="
if [[ -z "$files" ]]; then echo "(nenhum)"; exit 0; fi
echo "$files"

src=$(echo "$files" | grep -E '^(apps|services|packages|libs)/.*\.(ts|tsx)$' | grep -vE '\.spec\.tsx?$')

# flag <título> <regex> <filtro de caminho>
flag() {
  local hits="" f
  while IFS= read -r f; do
    [[ -f "$f" ]] && hits+=$(grep -nHE "$2" "$f")$'\n'
  done < <(echo "$src" | grep -E "$3")
  hits=$(echo "$hits" | sed '/^$/d')
  [[ -n "$hits" ]] && { echo; echo "-- $1"; echo "$hits"; }
}

echo; echo "== Avisos (confirmar no código) =="
flag "dinheiro como float" 'parseFloat|Number\([^)]*(amount|limit|balance)|double precision|type: .float' '.'
flag "userId vindo do cliente" '@(Body|Query|Param)\(.userId|(body|query|params)\.userId' '^services/'
flag "synchronize ligado" 'synchronize: *true' '.'
flag "possível segredo em log" '(log|warn|error|debug)\(.*(token|password|secret|cookie|authorization)' '.'
flag "fetch fora do api-client" '(^|[^A-Za-z_.])fetch\(' '^apps/web/(features|components|app)/'
flag "cor fora dos tokens" '#[0-9a-fA-F]{6}\b|(bg|text|border)-(red|blue|green|gray|slate|zinc|yellow)-[0-9]' '^apps/web/(features|components|app)/'
flag "lib de backend importada no front" '@finance/(auth|config|events|logger|observability)' '^(apps|packages/(ui|contracts))/'

entities=$(echo "$files" | grep -E '\.entity\.ts$')
migrations=$(echo "$files" | grep -E '/database/migrations/')
[[ -n "$entities" && -z "$migrations" ]] && { echo; echo "-- entidade alterada sem migration"; echo "$entities"; }
exit 0
