# Validation Log — 010 Family Finance AI Chat

## T005 — Ordem de merge com 009-whatsapp-integration
- Status (2026-12-26): `009-whatsapp-integration` **ainda não** está na `main` (branch local separada, 30 commits atrás da `main`).
- Decisão de execução: implementar Setup/Foundational/ai-ms/bff/web normalmente; a rota `GET /transactions/summary` é implementada de forma **autocontida** (método `getSummary` sobre `find` + `toCents/fromCents`) e deve ser **reconciliada com `TransactionsService.summarize`** no rebase/merge do 009-whatsapp (um único agregador; `summarize` pode passar a delegar a `getSummary`).
- Colisões evitadas: módulo `chat` (não `assistant`), rotas `/chat/*`, `AI_CHAT_MODEL`.

## T006 — Spike do gateway (tools/stream)
- Script: `services/ai-ms/scripts/spike-router-tools.mjs`.
- Resultado: **pendente** — 9Router local (`localhost:20128`) estava fora do ar em 2026-12-26.
- Até lá: `RouterAiProvider.chat()` é implementado e testado com fetch mockado; fallback JSON-em-texto documentado em `research.md` R2.

## Estado da implementação — US1 (2026-12-26)

### Não executado (ambiente sem Docker/Postgres/9Router)
- **T016**: migration do ai-ms criada, `migration:run` **não executado**.
- **T030/T031/T032 (parte `*.int.spec.ts`)**: escritos, **não executados** (precisam de `TEST_DATABASE_URL`). Cobrem janela por vencimento, `Between` em timestamptz, somas `numeric` e isolamento com 2 usuários.
- **T006**: spike do gateway pendente (9Router fora do ar). `RouterAiProvider.chat()` testado só com fetch mockado.
- **T060**: streaming via rewrite `/bff` do Next **não verificado** (BFF/ai-ms/web não foram executados juntos). Risco: compressão do `next start` pode segurar chunks pequenos de SSE; mitigação: `no-transform` + heartbeat 15 s já implementados; se necessário `compress:false` em `apps/web/next.config.ts`.

### Falhas pré-existentes (confirmadas sem as mudanças da feature)
- `apps/web`: 8 testes (`components/header.spec.tsx` ×5 "app router not mounted", `components/sidebar.spec.tsx` ×3).
- `services/api`: `src/test/cross-cutting-security.spec.ts` (categories hide default twice).
- `services/bff`: lint `all-exceptions.filter.ts:96` (`status` não usado) e `check-architecture` NO-LOGGER em `invoice-import.service.ts`.

### Decisões tomadas na implementação (revisar)
- **`position` da conta (T040)**: soma com sinal das transações **pagas** da conta com `effectiveDate` (fallback `dueDate`) ≤ `asOf`, usando `effectiveAmount ?? amount`; sem saldo inicial (não existe no `api`); pendentes e linhas de cartão fora. O "dashboard" atual é dado mockado; a única regra real é `sum(income) − sum(expense)`.
- **`GET /transactions/summary`**: autocontido (sem o `summarize` da 009-whatsapp); chama `ensureFixedOccurrences` como a listagem — **efeito colateral idempotente** (materializa fixas na janela, até 24 meses) numa rota "somente leitura"; necessário para bater com as telas (SC-001). Reconciliar com `summarize` no merge da 009.
- **`GET /cards/overview`**: `limitUsed` = pendentes do cartão em qualquer mês (inclui vencidas/futuras); `limitAvailable` pode ser negativo.
- **Web**: rascunho também em `localStorage` (`finance.chat.drafts`) por causa do redirect de login; ao navegar e voltar a conversa recomeça vazia (histórico/lista é a US4).
- **BFF**: desconexão detectada em `res.on('close')` (não `req.on('close')`); `UpstreamError` ganhou `retryAfter`.
- **ai-ms**: `AIChatProvider` é interface separada de `AIProvider` (não quebra a extração de fatura); testes de `money.ts`, tools e provider foram escritos junto com a implementação (não estritamente test-first).
