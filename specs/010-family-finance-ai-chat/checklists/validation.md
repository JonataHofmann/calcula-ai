# Validation Log — 010 Family Finance AI Chat

## T005 — Ordem de merge com 009-whatsapp-integration
- Status (2026-12-26): `009-whatsapp-integration` **ainda não** está na `main` (branch local separada, 30 commits atrás da `main`).
- Decisão de execução: implementar Setup/Foundational/ai-ms/bff/web normalmente; a rota `GET /transactions/summary` é implementada de forma **autocontida** (método `getSummary` sobre `find` + `toCents/fromCents`) e deve ser **reconciliada com `TransactionsService.summarize`** no rebase/merge do 009-whatsapp (um único agregador; `summarize` pode passar a delegar a `getSummary`).
- Colisões evitadas: módulo `chat` (não `assistant`), rotas `/chat/*`, `AI_CHAT_MODEL`.

## T006 — Spike do gateway (tools/stream)
- Script: `services/ai-ms/scripts/spike-router-tools.mjs`.
- Resultado: **pendente** — 9Router local (`localhost:20128`) estava fora do ar em 2026-12-26.
- Até lá: `RouterAiProvider.chat()` é implementado e testado com fetch mockado; fallback JSON-em-texto documentado em `research.md` R2.
