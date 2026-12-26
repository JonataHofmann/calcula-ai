# Validation Log — 010 Family Finance AI Chat

## T005 — Ordem de merge com 009-whatsapp-integration
- Status (2026-12-26): `009-whatsapp-integration` **ainda não** está na `main` (branch local separada, 30 commits atrás da `main`).
- Decisão de execução: implementar Setup/Foundational/ai-ms/bff/web normalmente; a rota `GET /transactions/summary` é implementada de forma **autocontida** (método `getSummary` sobre `find` + `toCents/fromCents`) e deve ser **reconciliada com `TransactionsService.summarize`** no rebase/merge do 009-whatsapp (um único agregador; `summarize` pode passar a delegar a `getSummary`).
- Colisões evitadas: módulo `chat` (não `assistant`), rotas `/chat/*`, `AI_CHAT_MODEL`.

## T006 — Spike do gateway (tools/stream)
- Script: `services/ai-ms/scripts/spike-router-tools.mjs`.
- Resultado (2026-12-26, 9Router no ar, `gemini/gemini-3.5-flash-lite`): **tools OK** (1 `tool_call` devolvido), **stream OK** (HTTP 200, SSE com `usage`; o gateway NÃO envia `[DONE]` — o parser trata fim de stream sem ele). **Decisão: tool calling nativo confirmado; fallback JSON-em-texto não é necessário.**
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

## Gate parcial (T091) — 2026-12-26

| Pacote | typecheck | lint | testes | build |
|---|---|---|---|---|
| `@finance/contracts` | ✅ | ✅ | ✅ 12/12 | ✅ |
| `@finance/ai-ms` | ✅ | ✅ | ✅ 210 passam, 5 pulados (int spec sem Postgres); `test:security` 51/51 | ✅ |
| `@finance/api` | ✅ | ✅ | ⚠ 241 passam, 50 pulados (int sem Postgres), **1 falha pré-existente** (`cross-cutting-security.spec.ts`) | — |
| `@finance/bff` | ✅ | ⚠ **1 erro pré-existente** (`all-exceptions.filter.ts:96`) | ✅ 79/79 | — |
| `@finance/web` | ✅ | ✅ (3 warnings antigos) | ⚠ **8 falhas pré-existentes** (header/sidebar) | ✅ `next build` |
| `check-architecture.sh` | — | — | ⚠ FAIL só por `NO-LOGGER` pré-existente em `bff/invoice-import.service.ts` (ai-ms: PASS) | — |

Gate **não** está 100% verde por falhas anteriores à feature (confirmadas sem as mudanças). T090 (cenários manuais 1–18, SC-001/SC-002/SC-006) e T006/T016/T060 dependem de Docker/Postgres e do 9Router no ar.

### Risco a confirmar no primeiro boot do ai-ms
TypeORM cria a tabela `migrations` dentro do schema `ai` antes da migration que cria o schema (mesmo padrão já usado por `bff` e `banking-ms`). Se falhar num banco vazio: `CREATE SCHEMA IF NOT EXISTS ai;` em `docker/postgres/init.sql` ou bootstrap do schema no `app.module`.

## Decisões do responsável (2026-12-26) — todas "manter como está"

| # | Decisão | Escolha | Risco aceito |
|---|---|---|---|
| 1 | `position` da conta | Manter (pagas até `asOf`, sem saldo inicial; texto da tool segue "saldo") | Sem saldo inicial o valor pode divergir do saldo real do banco; o assistente pode chamá-lo de "saldo" |
| 2 | `ensureFixedOccurrences` em `/transactions/summary` | Manter (materializa fixas até 24 meses) | Rota "de leitura" cria linhas derivadas idempotentes |
| 3 | Boot do ai-ms (schema `ai` x tabela `migrations`) | Manter sem alteração | Pode falhar no 1º boot em banco vazio; confirmar ao rodar `migration:run` |
| 4 | Merge com 009-whatsapp | Manter as duas implementações (`getSummary` e `summarize`) | Agregação duplicada; reconciliar quando as duas branches se encontrarem |

## Execução local (2026-12-26) — Docker + `pnpm run dev`
- Docker Desktop iniciado; `docker compose up -d` → postgres (healthy) + keycloak.
- **Decisão #3 revertida pelos fatos**: `migration:run` falhou com `schema "ai" does not exist` (TypeORM cria `ai.migrations` antes da migration que cria o schema). Correção mínima: `src/database/ensure-schema.ts` (CREATE SCHEMA IF NOT EXISTS via `pg`) usado por `migrate.ts` (CLI) e por `dataSourceFactory` no `app.module`. Migration aplicada: `CreateChatTables1766700000000`; tabelas `ai.conversations`, `ai.messages`, `ai.migrations` confirmadas.
- `pnpm run dev`: web :3030, api :3031, bff :3032, ai-ms :3033 e banking-ms no ar, sem erros de compilação.
- Fumaça: rotas novas respondem 401 sem token (ai-ms `/chat/conversations`, api `/transactions/summary`, `/cards/overview`, `/accounts/overview`, bff `/chat/conversations`); web `/assistente` redireciona ao login (307).
- 9Router local (`:20128`) **fora do ar** → spike T006 e respostas reais do modelo ainda pendentes. Adicionadas ao `services/ai-ms/.env` (não versionado): `DATABASE_URL`, `API_URL`, `AI_CHAT_MODEL`.

## Verificação real do provider + agente contra o 9Router (2026-12-26)
Pergunta: "Quanto gastei com mercado em novembro de 2026?" (API financeira FALSA, gateway/modelo REAIS).
- O modelo chamou `list_categories` → resolveu "Mercado" → chamou `get_spending_summary` com `categoryId` correto, `from/to=2026-11`, `type=expense` → respondeu **R$ 1.820,10 (34 lançamentos)**, citando o período e a categoria, exatamente o valor devolvido pela tool.
- Streaming e tool_status funcionando; uso de tokens contabilizado.
- **Observações de desempenho**: ~5,7k tokens de prompt por chamada (system prompt + 8 tool specs; `zod-to-json-schema` é verboso) → 17k prompt tokens numa pergunta com 2 tools; 1º `text_delta` em ~5,2 s com 2 rodadas de tools (SC-002 pede ≤3 s para o INÍCIO da resposta; o indicador `tool_status` aparece antes). Otimizações possíveis: enxugar descrições/JSON Schema das tools, evitar `list_categories` quando o nome já for conhecido, cache curto de categorias.

## Persona editável do assistente (2026-12-26)
- Prompt dividido em NÚCLEO fixo + persona ("Papel e tom"); `buildSystemPrompt()` sem persona é byte-idêntico ao anterior (conferido contra o HEAD). Persona custom vai em bloco delimitado ANTES do núcleo, com frase de não-anulação; delimitadores removidos da persona.
- Testes AI-safety: núcleo preservado, persona maliciosa não reordena/fecha o bloco, serviço escopado por userId, persona nunca em logs, falha de leitura cai no padrão. Migration `1766800000000` aplicada no banco local (`ai.assistant_settings`).
