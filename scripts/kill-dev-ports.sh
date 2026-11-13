#!/usr/bin/env bash
#
# kill-dev-ports.sh — frees the ports the dev stack listens on before `pnpm dev`
# starts, so a stale process from a previous run (crashed `next dev`, a Claude
# background task that outlived its session, etc.) never blocks a fresh start
# with EADDRINUSE. Run automatically as the root `predev` script.
#
# Ports (env var, default): WEB_PORT/3030, API_PORT/3031, BFF_PORT/3032,
# MARKETPLACE_MS_PORT/3034, WHATSAPP_MS_PORT/3035.
set -uo pipefail

PORTS=(
  "${WEB_PORT:-3030}"
  "${API_PORT:-3031}"
  "${BFF_PORT:-3032}"
  "${MARKETPLACE_MS_PORT:-3034}"
  "${WHATSAPP_MS_PORT:-3035}"
)

for port in "${PORTS[@]}"; do
  pids=$(lsof -ti "tcp:${port}" 2>/dev/null || true)
  if [[ -n "$pids" ]]; then
    echo "kill-dev-ports: freeing port ${port} (pid(s): ${pids//$'\n'/, })"
    kill -9 $pids 2>/dev/null || true
  fi
done

exit 0
