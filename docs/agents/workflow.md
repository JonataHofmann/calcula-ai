# Agent Guide: Agentes, skills e scripts (Claude Code)

## Agentes (`.claude/agents/`)

| Agente | Responsabilidade | Escreve em |
|---|---|---|
| `architect` | plano técnico, fronteiras, ADRs | `docs/` |
| `developer` | implementação | código |
| `tester` | testes e reprodução de bugs | specs |
| `code-reviewer` | revisão do diff | nada |

## Skills (`.claude/skills/`)

`ship-feature` (fluxo completo), `project-rules`, `backend-feature`, `web-feature`, `db-migration`, `quality-gate`.

## Scripts

| Comando | Faz |
|---|---|
| `pnpm gate` / `pnpm gate:changed` | arch, lint, typecheck, test, build |
| `scripts/review-context.sh [base]` | arquivos alterados + avisos |
| `scripts/new-module.sh <svc> <nome>` | esqueleto de módulo NestJS |
| `scripts/new-migration.sh <svc> <nome>` | migration na ordem certa |
| `scripts/new-adr.sh "<título>"` | ADR numerado |

## Uso

`/ship-feature <descrição>`, ou peça um agente pelo nome ("use o code-reviewer").
