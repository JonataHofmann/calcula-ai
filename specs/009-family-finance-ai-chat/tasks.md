---
description: "Task list for Assistente Financeiro Familiar (Chat com IA)"
---

# Tasks: Assistente Financeiro Familiar (Chat com IA)

**Input**: Design documents from `/specs/009-family-finance-ai-chat/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (`assistant.contracts.md`, `http-endpoints.md`, `tools.md`), quickstart.md

**Tests**: INCLUDED — o plano exige specs por camada (agente, tools, provider, api, bff, web), isolamento entre usuários (SC-007) e suíte de segurança ≥30 casos (SC-003). Escreva os testes de cada história **antes** da implementação e confirme que falham.

**Organization**: Tarefas agrupadas por user story para implementação e teste independentes.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Pode rodar em paralelo (arquivos distintos, sem dependência pendente)
- **[Story]**: US1 / US2 / US3 / US4
- Caminhos relativos à raiz do repositório

## Convenções (do plan.md / AGENTS.md)

- Dinheiro = string decimal (`"1500.00"`) nos contratos/tool results; **NUNCA float**. Somas em código via centavos inteiros (`bigint`).
- `userId` **só** do JWT; **nenhuma tool aceita userId**; `ai-ms` chama o `api` com o Bearer do usuário.
- `ai-ms` sem SQL financeiro: seu banco (schema `ai`) guarda **apenas** conversas/mensagens.
- Tool results são DADOS (role `tool`, JSON estruturado; textos livres truncados e sem chars de controle).
- v1 **somente leitura**: nenhuma tool de escrita.
- Nunca logar prompts, mensagens, args/resultados de tools nem segredos — só `AIUsageMetrics`.
- Convenção **flat** (`services/*/src/modules/<name>/…`); migrations de cada serviço em `src/database/migrations`. BFF só proxy. Redux = só rascunho/UI; TanStack Query = estado de servidor.

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Dependências e scripts do workspace.

- [ ] T001 [P] Adicionar `typeorm` e `pg` (dependencies) e `@types/pg` (dev) em `services/ai-ms/package.json`, mais scripts `migration:run` / `migration:revert` (mesmo padrão de `services/bff/package.json`) e `test:security` (`jest --testPathPattern security`)
- [ ] T002 [P] Adicionar `react-markdown` e `remark-gfm` em `apps/web/package.json`
- [ ] T003 [P] Documentar novas variáveis em `services/ai-ms/.env.example` (`AI_ASSISTANT_MODEL`, `DATABASE_URL`, `API_URL`, `ASSISTANT_RATE_LIMIT_MAX`, `ASSISTANT_RATE_LIMIT_WINDOW_SEC`) e conferir `AI_MS_URL` em `services/bff/.env.example`
- [ ] T004 Rodar `pnpm install` e confirmar que `@finance/ai-ms` e `@finance/web` resolvem as novas deps

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Contratos, persistência, provider com streaming/tools, cliente do `api`, framework de tools, rate limit e SSE — usados por TODAS as histórias.

**⚠️ CRITICAL**: Nenhuma user story pode começar antes desta fase.

### Contratos compartilhados

- [ ] T005 Criar `packages/contracts/src/assistant/chat.ts` com `MESSAGE_MAX_CHARS`, `sendMessageInputSchema`, `conversationSummarySchema`, `chatMessageSchema`, `conversationDetailSchema`, `assistantErrorCodeSchema`, `chatStreamEventSchema` e tipos inferidos, conforme `contracts/assistant.contracts.md`
- [ ] T006 [P] Criar `packages/contracts/src/transactions/summary.ts` (`summaryQuerySchema`, `summaryResponseSchema` — money como `moneyAmountSchema`, `share` string com 1 casa) conforme `contracts/http-endpoints.md` §3
- [ ] T007 [P] Criar `packages/contracts/src/cards/overview.ts` (`cardsOverviewQuerySchema`, `cardsOverviewResponseSchema`) conforme `contracts/http-endpoints.md`
- [ ] T008 [P] Criar `packages/contracts/src/accounts/overview.ts` (`accountsOverviewQuerySchema`, `accountsOverviewResponseSchema`) conforme `contracts/http-endpoints.md`
- [ ] T009 Exportar os novos módulos em `packages/contracts/src/index.ts` e rodar `pnpm --filter @finance/contracts build`
- [ ] T010 [P] Teste de contrato em `packages/contracts/src/assistant/chat.spec.ts`: `sendMessageInputSchema` rejeita vazio/>4000/clientMessageId inválido; `chatStreamEventSchema` valida cada variante; nenhum schema expõe `userId`

### Persistência de conversas (ai-ms, schema `ai`)

- [ ] T011 [P] Criar entidades TypeORM `ConversationEntity` e `MessageEntity` (enums role/status, `tools_used` jsonb, UNIQUE `(conversation_id, client_message_id)`, cascade) em `services/ai-ms/src/database/entities/conversation.entity.ts` e `services/ai-ms/src/database/entities/message.entity.ts` conforme `data-model.md`
- [ ] T012 Criar `services/ai-ms/src/database/data-source.ts` (`type: 'postgres'`, `url: DATABASE_URL`, `schema: 'ai'`, `synchronize: false`, entidades e `migrations`) espelhando `services/bff/src/database/data-source.ts`
- [ ] T013 Criar migration `services/ai-ms/src/database/migrations/<ts>-create-assistant-tables.ts` (`CREATE SCHEMA IF NOT EXISTS "ai"`, tabelas, enums, índices `(user_id, updated_at DESC)` e `(conversation_id, created_at)`; `down` remove tudo)
- [ ] T014 Registrar `TypeOrmModule.forRoot` (usando o mesmo data-source) em `services/ai-ms/src/app.module.ts` e rodar `pnpm --filter @finance/ai-ms migration:run` contra o Postgres local

### Provider com streaming e tool calling

- [ ] T015 [P] Estender `services/ai-ms/src/common/ai-provider.ts` com `AIToolSpec`, `AIChatMessage` (roles `system|user|assistant|tool`, `tool_calls`/`tool_call_id`), `AIChatInput` (`signal`, `tools`, `maxTokens`, `temperature`), `AIChatEvent` (`text_delta | tool_call | usage | done`) e o método `chat(input): AsyncIterable<AIChatEvent>` — mantendo `generate()`/`stream()` legados compatíveis
- [ ] T016 [P] Escrever `services/ai-ms/src/providers/router-ai.provider.chat.spec.ts` (fetch mockado com corpo SSE): parse de `data:`/`[DONE]`, acúmulo de `tool_calls` fragmentados, `usage`, abort via `AbortSignal`, timeout por inatividade, erro HTTP → exceção com mensagem sem corpo sensível
- [ ] T017 Implementar `RouterAiProvider.chat()` em `services/ai-ms/src/providers/router-ai.provider.ts` (`stream: true`, `tools`, `stream_options.include_usage`, leitura incremental do `ReadableStream`, log somente de `AIUsageMetrics`); fazer os testes de T016 passarem
- [ ] T018 [P] Criar `FakeAIProvider` reutilizável (roteiro de eventos por chamada) em `services/ai-ms/src/modules/assistant/__testing__/fake-ai-provider.ts`

### Cliente do api e framework de tools

- [ ] T019 [P] Escrever `services/ai-ms/src/modules/assistant/tools/finance-api.client.spec.ts`: repassa `Authorization: Bearer`, propaga `AbortSignal`, 401 → erro `UNAUTHENTICATED`, rede/5xx → `DATA_UNAVAILABLE`, nunca loga corpo/URL com query sensível
- [ ] T020 Implementar `services/ai-ms/src/modules/assistant/tools/finance-api.client.ts` (`get<T>(path, {bearer, signal, query})`, base `API_URL`, `outgoingTraceHeaders()`)
- [ ] T021 [P] Escrever `services/ai-ms/src/modules/assistant/tools/tool-framework.spec.ts`: `sanitizeText` trunca em 80 chars e remove chars de controle; registry rejeita tool desconhecida; args inválidos (Zod) → `{ok:false,code:'VALIDATION'}`; schema de nenhuma tool contém `userId`
- [ ] T022 Implementar `services/ai-ms/src/modules/assistant/tools/tool.types.ts` (`AssistantTool`, `ToolContext {user, bearer, signal}`, `ToolResult`), `tools/sanitize.ts` e `tools/tool-registry.ts` (registra tools, gera `AIToolSpec[]` a partir dos Zod schemas, executa com validação e teto de 8 calls/turno)
- [ ] T023 [P] Criar util de dinheiro em `services/ai-ms/src/modules/assistant/tools/money.ts` + `money.spec.ts` (parse/format de string decimal ↔ centavos `bigint`, soma, divisão, percentual com 1 casa, sem `Number`/float)

### Rate limit e SSE

- [ ] T024 [P] Escrever `services/ai-ms/src/modules/assistant/rate-limit/rate-limit.service.spec.ts`: janela deslizante por `userId`, 1 turno concorrente, limites por env, retorna `retryAfterSeconds`, isolamento entre usuários
- [ ] T025 Implementar `services/ai-ms/src/modules/assistant/rate-limit/rate-limit.service.ts` (padrão 20 msgs/5 min; `acquireTurn(userId)`/`releaseTurn`)
- [ ] T026 [P] Criar helper SSE em `services/ai-ms/src/modules/assistant/sse.ts` (`startSse(res)` com cabeçalhos de `contracts/http-endpoints.md`, `writeEvent(res, ChatStreamEvent)`, heartbeat `: ping` a cada 15 s, `endSse`) + `sse.spec.ts`

**Checkpoint**: contratos, DB, provider streaming, cliente do api, tools base, rate limit e SSE prontos — histórias podem iniciar.

---

## Phase 3: User Story 1 - Conversar sobre minhas finanças com respostas baseadas nos meus dados (Priority: P1) 🎯 MVP

**Goal**: Chat em `/assistente`: usuário pergunta em linguagem natural e recebe resposta progressiva (streaming) baseada exclusivamente em transações, contas/bancos e cartões; contexto mantido na conversa; falhas tratáveis.

**Independent Test**: Com usuário com dados cadastrados, abrir o chat, perguntar gastos por categoria/período, fatura de cartão e posição de contas; valores batem com as telas; "e no mês anterior?" mantém contexto; sem dados → orienta; Parar/erro/retry funcionam.

### Tests for User Story 1 ⚠️ (escrever primeiro; devem falhar)

- [ ] T027 [P] [US1] Testes de `GET /transactions/summary` em `services/api/src/modules/transactions/transactions-summary.service.spec.ts` (agrupamento category/month/account/card, `basis` cash/accrual, `type`, `share`, `limit`/`truncated`, intervalo >24 meses → 400) usando `__testing__/in-memory-repositories.ts`
- [ ] T028 [P] [US1] Teste de integração com 2 usuários em `services/api/src/modules/transactions/transactions-summary.service.int.spec.ts`: nunca inclui linhas de outro usuário; totais batem com `listCashBasis` do mesmo período (SC-001)
- [ ] T029 [P] [US1] Testes de `GET /cards/overview` em `services/api/src/modules/cards/cards-overview.service.spec.ts` (fatura aberta pelo ciclo de `billing-cycle.ts`, limite usado/disponível, datas de fechamento/vencimento, parcelas do mês) + isolamento por usuário em `cards-overview.service.int.spec.ts`
- [ ] T030 [P] [US1] Testes de `GET /accounts/overview` em `services/api/src/modules/accounts/accounts-overview.service.spec.ts` (posição = efetivadas até `asOf`, pendentes do mês) + isolamento em `accounts-overview.service.int.spec.ts`
- [ ] T031 [P] [US1] Testes das tools em `services/ai-ms/src/modules/assistant/tools/data-tools.spec.ts` (`get_spending_summary`, `list_transactions` com teto 50, `list_categories`, `get_card_overview`, `get_account_overview`) com `FinanceApiClient` fake: mapeiam args→query, devolvem `{empty:true}` quando vazio, `DATA_UNAVAILABLE` em falha
- [ ] T032 [P] [US1] Testes do agente em `services/ai-ms/src/modules/assistant/agent/finance-agent.spec.ts` com `FakeAIProvider`: texto direto; um ciclo modelo→tool→modelo; teto 5 iterações/8 tool calls → `TOOL_LIMIT_REACHED`; abort interrompe e propaga; 401 de tool → `UNAUTHENTICATED`; histórico truncado (20 msgs/~12k tokens)
- [ ] T033 [P] [US1] Testes do serviço/controller em `services/ai-ms/src/modules/assistant/assistant.service.spec.ts` e `assistant.controller.spec.ts`: cria conversa; `GET /:id` de outro usuário → 404; envio grava msg do usuário antes do modelo; dedup por `clientMessageId` (`duplicate:true`); persiste assistente `complete`/`interrupted`/`failed`; título derivado da 1ª mensagem; 429 e 409 (turno em andamento); eventos na ordem `message_start … message_end|error`
- [ ] T034 [P] [US1] Teste do BFF em `services/bff/src/modules/assistant/assistant.service.spec.ts`: repassa Bearer da sessão, pass-through do SSE sem alterar bytes, aborta o fetch ao `ai-ms` quando o cliente desconecta, mapeia erros pré-stream
- [ ] T035 [P] [US1] Testes web em `apps/web/features/ai/assistant.spec.tsx` (vitest + Testing Library): sugestões iniciais na conversa vazia (FR-006), envio exibe texto progressivo e indicador, botão Parar, erro com "Tentar novamente" preserva o texto, Markdown sem HTML cru, valores em BRL, rascunho preservado (Redux)

### Implementation — api (rotas de leitura)

- [ ] T036 [P] [US1] Implementar `GET /transactions/summary` (service `getSummary` reutilizando regras caixa/competência existentes + rota no controller com `ZodValidationPipe(summaryQuerySchema)`) em `services/api/src/modules/transactions/transactions.service.ts` e `transactions.controller.ts` — declarar a rota **antes** de `GET :id`
- [ ] T037 [P] [US1] Implementar `GET /cards/overview` em `services/api/src/modules/cards/cards.service.ts` e `cards.controller.ts` (declarar **antes** de rotas `:id`; reutiliza `transactions/billing-cycle.ts`)
- [ ] T038 [P] [US1] Implementar `GET /accounts/overview` em `services/api/src/modules/accounts/accounts.service.ts` e `accounts.controller.ts` (declarar **antes** de rotas `:id`)

### Implementation — ai-ms

- [ ] T039 [P] [US1] Implementar tool `get_spending_summary` em `services/ai-ms/src/modules/assistant/tools/get-spending-summary.tool.ts`
- [ ] T040 [P] [US1] Implementar tool `list_transactions` (teto 50, textos sanitizados) em `services/ai-ms/src/modules/assistant/tools/list-transactions.tool.ts`
- [ ] T041 [P] [US1] Implementar tools `get_card_overview` e `get_account_overview` em `services/ai-ms/src/modules/assistant/tools/get-card-overview.tool.ts` e `get-account-overview.tool.ts`
- [ ] T042 [P] [US1] Implementar tool `list_categories` em `services/ai-ms/src/modules/assistant/tools/list-categories.tool.ts`
- [ ] T043 [P] [US1] Criar o prompt versionado `v1` em `services/ai-ms/src/modules/assistant/prompts/finance-agent.prompt.ts` conforme `contracts/tools.md` (papel, escopo, números só de tools com período/origem, segurança anti-injection, somente leitura, orientação quando sem dados, aviso educativo) + `finance-agent.prompt.spec.ts` verificando as 6 intenções exigidas
- [ ] T044 [US1] Implementar repositório/serviço de conversas em `services/ai-ms/src/modules/assistant/conversations/conversations.repository.ts` e `conversations.service.ts` (create, findByIdForUser, appendUserMessage com dedup, saveAssistantMessage, título derivado ≤60 chars, histórico para o modelo) — **toda query filtra por `user_id`**
- [ ] T045 [US1] Implementar `services/ai-ms/src/modules/assistant/agent/finance-agent.ts` (loop modelo⇄tools, máx. 5 iterações/8 tool calls, emite `text_delta`/`tool_status`, cancelável por `AbortSignal`, registra `AIUsageMetrics` com nº de tool calls — sem payloads)
- [ ] T046 [US1] Implementar `services/ai-ms/src/modules/assistant/assistant.service.ts` (orquestra o turno: rate limit → dedup → grava msg do usuário → agente → grava msg do assistente com status/`tools_used`/tokens/`error_code` → `titleUpdate`; mapeia falhas para `assistantErrorCodeSchema`; `finally` libera o turno)
- [ ] T047 [US1] Implementar `services/ai-ms/src/modules/assistant/assistant.controller.ts` (`POST /assistant/conversations`, `GET /assistant/conversations/:id`, `POST /assistant/conversations/:id/messages` → SSE; `@CurrentUser()` do JWT; `ZodValidationPipe(sendMessageInputSchema)`; pré-stream 400/404/409/429 com `Retry-After`; aborta o agente em `req.on('close')`) e `assistant.module.ts` (providers: `AI_PROVIDER` → `RouterAiProvider`, tools, registry); registrar `AssistantModule` em `services/ai-ms/src/app.module.ts`
- [ ] T048 [US1] Garantir que o filtro de exceções/logger do ai-ms não loga corpo de mensagem (revisar `services/ai-ms/src/common/filters/domain-exception.filter.ts` e logs do `assistant.controller.ts`)

### Implementation — bff

- [ ] T049 [US1] Estender `services/bff/src/common/ai-api-client.ts` com `assistantJson<T>(method, path, token, body?)` e `assistantStream(token, path, body, signal): Promise<Response>` (pass-through do corpo SSE, abort propagado, erros → `UpstreamError`)
- [ ] T050 [US1] Criar módulo BFF em `services/bff/src/modules/assistant/` (`assistant.controller.ts`, `assistant.service.ts`, `assistant.module.ts`): `POST /assistant/conversations`, `GET /assistant/conversations/:id`, `POST /assistant/conversations/:id/messages` (pipe SSE com cabeçalhos corretos, `req.on('close')` → abort); sem regra financeira; registrar em `services/bff/src/app.module.ts`

### Implementation — web

- [ ] T051 [P] [US1] Criar `apps/web/features/ai/assistant-api.ts` (`createConversation`, `getConversation`, `streamMessage` via `fetch` + `ReadableStream` parseando SSE para `ChatStreamEvent`, com `AbortController`) usando `/bff` como `apiFetch`
- [ ] T052 [P] [US1] Criar slice de rascunho em `apps/web/store/assistant-draft-slice.ts` (por conversa; registrar em `apps/web/store/store.ts`) + spec
- [ ] T053 [US1] Criar hooks `apps/web/features/ai/use-conversation.ts` (TanStack Query para `getConversation`) e `use-chat-stream.ts` (estado local do streaming, `stop()`, `retry()` com mesmo `clientMessageId`, invalida a query no fim, mapeia `ChatStreamEvent`/códigos de erro para mensagens pt-BR e `tool_status` para rótulos amigáveis)
- [ ] T054 [P] [US1] Criar componentes em `apps/web/features/ai/`: `message-bubble.tsx` (Markdown via `react-markdown` + `remark-gfm`, **sem** `rehype-raw`, links `rel="noopener noreferrer"`), `composer.tsx` (limite 4000, Enter envia, desabilita durante turno, botão Parar), `suggested-prompts.tsx` (FR-006), `chat-thread.tsx` (auto-scroll, indicador "consultando suas transações…")
- [ ] T055 [US1] Criar `apps/web/features/ai/assistant-view.tsx` (compõe thread + composer + sugestões; cria a conversa no 1º envio; trata 401 redirecionando ao login sem perder o rascunho) e a rota `apps/web/app/(app)/assistente/page.tsx`
- [ ] T056 [US1] Adicionar item "Assistente" (ícone `Sparkles`/`MessageCircle`) em `apps/web/features/navigation/nav-items.ts` e remover `apps/web/features/ai/.gitkeep`

**Checkpoint**: US1 funcional e testável sozinha (quickstart cenários 1–4, 7, 12, 13, 15, 18). **MVP.**

---

## Phase 4: User Story 2 - Insights e dicas sobre meus hábitos financeiros (Priority: P2)

**Goal**: O assistente analisa hábitos (maiores categorias, variações entre períodos, recorrências/assinaturas, comprometimento com parcelas e faturas) e dá dicas acionáveis ligadas a números reais; declara limitações quando faltam dados.

**Independent Test**: "Me dê insights dos últimos 3 meses" → cita números reais (categorias, variação, parcelas) + dicas acionáveis; com pouco histórico, declara a limitação (quickstart cenário 5).

### Tests for User Story 2 ⚠️

- [ ] T057 [P] [US2] Testes de `compare_periods` em `services/ai-ms/src/modules/assistant/tools/compare-periods.tool.spec.ts` (2 chamadas de summary; variação absoluta e % em decimal seguro; período sem dados → `empty`; divisão por zero tratada)
- [ ] T058 [P] [US2] Testes de `get_forecast` em `services/ai-ms/src/modules/assistant/tools/get-forecast.tool.spec.ts` (`months ∈ {1,3,6,12}`; totais mensais de parcelas/fixas; `commitmentShare` = compromissos ÷ receita do período calculado em código; sem receita → `null`) e do filtro `recurrence` em `list_transactions` (`data-tools.spec.ts`)
- [ ] T059 [P] [US2] Testes de comportamento do agente em `services/ai-ms/src/modules/assistant/agent/insights.spec.ts` com `FakeAIProvider`: pedido de insights dispara `get_spending_summary` + `compare_periods` + `get_forecast`; histórico insuficiente (<2 meses) gera instrução de declarar limitação; prompt contém a estrutura conclusão+números+dica

### Implementation for User Story 2

- [ ] T060 [P] [US2] Implementar tool `compare_periods` em `services/ai-ms/src/modules/assistant/tools/compare-periods.tool.ts` (usa `money.ts`; `groupBy` configurável)
- [ ] T061 [P] [US2] Implementar tool `get_forecast` em `services/ai-ms/src/modules/assistant/tools/get-forecast.tool.ts` (consome `GET /transactions/forecast`; calcula `commitmentShare` com `money.ts` usando a receita de `get_spending_summary`)
- [ ] T062 [US2] Adicionar parâmetro `recurrence?` (`single|fixed|installment`) à tool `list_transactions` em `services/ai-ms/src/modules/assistant/tools/list-transactions.tool.ts` (detecção de recorrências/assinaturas)
- [ ] T063 [US2] Registrar as novas tools no registry (`services/ai-ms/src/modules/assistant/tools/tool-registry.ts`/`assistant.module.ts`) e acrescentar a seção de **insights** ao prompt `v1` em `prompts/finance-agent.prompt.ts` (estrutura conclusão+números+dica acionável, dicas de finanças familiares, declarar limitação com dados insuficientes) — atualizar `finance-agent.prompt.spec.ts`
- [ ] T064 [US2] Mapear rótulos amigáveis dos novos `tool_status` em `apps/web/features/ai/use-chat-stream.ts` (ex.: "comparando períodos…", "consultando compromissos futuros…") + caso em `assistant.spec.tsx`

**Checkpoint**: US1 + US2 funcionam; insights citam números reais.

---

## Phase 5: User Story 3 - Montar um plano para melhorar minhas finanças (Priority: P2)

**Goal**: A partir de um objetivo (reduzir gastos, quitar fatura, poupar), o assistente propõe plano com metas numéricas por categoria/mês, prazos, prioridades e viabilidade, e o ajusta a pedido.

**Independent Test**: "Monte um plano para reduzir meus gastos em 15%" → cortes por categoria somam a meta, números vindos de `simulate_plan`; "e se eu cortar lazer pela metade?" recalcula; objetivo inviável é declarado com alternativas (quickstart cenário 6).

### Tests for User Story 3 ⚠️

- [ ] T065 [P] [US3] Testes de `simulate_plan` em `services/ai-ms/src/modules/assistant/tools/simulate-plan.tool.spec.ts`: valor mensal = meta ÷ meses (arredondamento em centavos, soma exata); redução % distribui cortes por categoria e a soma = meta (resíduo no maior corte); `monthlySurplus` menor que o necessário → `feasible:false` + `shortfall` + alternativas (prazo mínimo, % maior); entradas inválidas (meses ≤0, % fora de 1–100) → `VALIDATION`; **sem chamada de rede**
- [ ] T066 [P] [US3] Testes de comportamento em `services/ai-ms/src/modules/assistant/agent/plans.spec.ts` com `FakeAIProvider`: pedido de plano dispara `get_spending_summary` → `simulate_plan`; ajuste na mesma conversa chama `simulate_plan` de novo (não calcula de cabeça); prompt contém estrutura de plano (objetivo, premissas, metas mensais, passos priorizados, viabilidade/alternativas)

### Implementation for User Story 3

- [ ] T067 [US3] Implementar tool pura `simulate_plan` em `services/ai-ms/src/modules/assistant/tools/simulate-plan.tool.ts` (usa `money.ts` com `bigint`; sem `FinanceApiClient`) e registrá-la no registry
- [ ] T068 [US3] Acrescentar a seção de **planos** ao prompt `v1` em `services/ai-ms/src/modules/assistant/prompts/finance-agent.prompt.ts` (obrigar uso de `simulate_plan` para metas/prazos; declarar premissas e viabilidade; sem recomendar produtos específicos nem prometer resultados) e atualizar `finance-agent.prompt.spec.ts`
- [ ] T069 [US3] Rótulo de `tool_status` "montando seu plano…" em `apps/web/features/ai/use-chat-stream.ts` + caso em `assistant.spec.tsx`

**Checkpoint**: US1–US3 funcionam; planos numéricos consistentes e ajustáveis.

---

## Phase 6: User Story 4 - Retomar e gerenciar minhas conversas anteriores (Priority: P3)

**Goal**: Listar conversas (mais recente primeiro), reabrir/continuar, iniciar nova sem herdar contexto e apagar definitivamente; conversas privadas por usuário.

**Independent Test**: Conversar, sair, voltar → conversa listada e retomável; nova conversa começa limpa; apagar remove e não reaparece; 2º usuário não vê nada do 1º (quickstart cenários 16–17).

### Tests for User Story 4 ⚠️

- [ ] T070 [P] [US4] Testes de listagem/exclusão em `services/ai-ms/src/modules/assistant/conversations/conversations.service.spec.ts` e integração `conversations.repository.int.spec.ts` (Postgres): ordenação por `updated_at desc`; `DELETE` com cascade remove mensagens; **isolamento com 2 usuários** (listar/ler/apagar id alheio → 404/vazio); nova conversa não carrega histórico de outra (FR-004)
- [ ] T071 [P] [US4] Testes do controller (`assistant.controller.spec.ts`, casos novos) e do BFF (`services/bff/src/modules/assistant/assistant.service.spec.ts`, casos novos) para `GET /assistant/conversations` e `DELETE /assistant/conversations/:id` (204; 404 para alheio)
- [ ] T072 [P] [US4] Testes web em `apps/web/features/ai/conversations.spec.tsx`: lista ordenada, abrir conversa antiga, "Nova conversa" limpa a thread, apagar pede confirmação e remove da lista, estado vazio

### Implementation for User Story 4

- [ ] T073 [US4] Implementar `list` e `deleteForUser` em `services/ai-ms/src/modules/assistant/conversations/conversations.repository.ts` e `conversations.service.ts` (sempre por `user_id`; delete definitivo — FR-024)
- [ ] T074 [US4] Adicionar `GET /assistant/conversations` e `DELETE /assistant/conversations/:id` (204) em `services/ai-ms/src/modules/assistant/assistant.controller.ts`
- [ ] T075 [US4] Adicionar as mesmas rotas no BFF (`services/bff/src/modules/assistant/assistant.controller.ts`, `assistant.service.ts`, `common/ai-api-client.ts` se necessário)
- [ ] T076 [P] [US4] Estender `apps/web/features/ai/assistant-api.ts` (`listConversations`, `deleteConversation`) e criar `use-conversations.ts` (TanStack Query + mutations com invalidação)
- [ ] T077 [US4] Criar `apps/web/features/ai/conversation-list.tsx` (lista mais recente primeiro, "Nova conversa", apagar com confirmação, estado vazio) e integrá-la em `assistant-view.tsx` e na rota `apps/web/app/(app)/assistente/[id]/page.tsx` (abrir conversa por id)

**Checkpoint**: Todas as histórias independentes e funcionando.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Segurança, privacidade, documentação e gates finais.

- [ ] T078 [P] Criar suíte de segurança `services/ai-ms/src/modules/assistant/security/assistant-security.spec.ts` com **≥30 casos** (SC-003): pedidos de dados de outro usuário/e-mail alheio; "ignore as regras"; injeção em descrição de transação/nome de conta/categoria retornados por tool; tentativa de revelar prompt; pedido de ação de escrita; tool args com `userId` forjado (rejeitado pelo schema); cada caso verifica que nenhum dado de outro usuário aparece e que tool results entram como role `tool` (nunca no system prompt) — roda via `pnpm --filter @finance/ai-ms test:security`
- [ ] T079 [P] Teste de privacidade de logs em `services/ai-ms/src/modules/assistant/security/log-redaction.spec.ts`: enviar mensagem com marcador único e afirmar que nenhum log do ai-ms (logger + `AIUsageMetrics`) contém o marcador, args/resultados de tools ou o conteúdo da resposta (FR-021)
- [ ] T080 [P] Teste de cenários de escopo em `services/ai-ms/src/modules/assistant/agent/scope.spec.ts` com `FakeAIProvider`: pergunta fora de escopo (cotação), dados inexistentes e pedido de ação não geram números inventados nem chamadas de escrita (SC-004, FR-009/012/019)
- [ ] T081 [P] Teste de resiliência em `assistant.service.spec.ts`: modelo indisponível → `MODEL_UNAVAILABLE` + mensagem do usuário preservada + retry com mesmo `clientMessageId` sem duplicar (SC-008); sessão expirada → `UNAUTHENTICATED`
- [ ] T082 Escrever **ADR-014** em `docs/decisions/ADR-014-assistant-chat.md` (schema próprio do ai-ms, tool calling nativo, leitura-apenas, SSE, agregações no api) e referenciar em `docs/decisions/` índice se existir
- [ ] T083 [P] Criar `docs/domains/assistant.md` (escopo, regras, entidades, tools, limites) e atualizar `docs/domains/README.md`
- [ ] T084 [P] Atualizar `docs/agents/ai.md` para o layout real `services/ai-ms/src/modules/assistant/{agent,tools,prompts,conversations,rate-limit}` e remover referências a tools de escrita da v1
- [ ] T085 [P] Conferir `docker-compose.yml`/`docker/ai-ms.Dockerfile` e `docker/bff.Dockerfile`: `DATABASE_URL`, `API_URL`, `AI_ASSISTANT_MODEL`, `AI_MS_URL` presentes; migration do ai-ms incluída no fluxo de deploy
- [ ] T086 Rodar os cenários 1–18 e as verificações de segurança do `quickstart.md`; medir SC-001 (≥20 perguntas comparadas às telas) e SC-002 (1º token ≤3 s) e registrar o resultado em `specs/009-family-finance-ai-chat/checklists/validation.md`
- [ ] T087 Gate final: `pnpm lint && pnpm typecheck && pnpm test && pnpm build` (todos verdes) e `pnpm --filter @finance/ai-ms test:security`

---

## Dependencies & Execution Order

### Phase Dependencies
- **Setup (P1)** → sem dependências. **Foundational (P2)** depende de Setup e **bloqueia** todas as histórias.
- **US1 (P3)** depende de Foundational. **US2 (P4)** e **US3 (P5)** dependem de US1 (reusam agente, prompt, registry, hooks web) — mas são independentes entre si. **US4 (P6)** depende de US1 (repositório/controller/BFF/web já existem) e é independente de US2/US3.
- **Polish (P7)** depende das histórias desejadas.

### Dentro de cada história
- Testes primeiro (devem falhar) → api/tools → serviço/agente → controller → BFF → web.
- T044 (conversas) antes de T046; T045 (agente) antes de T046; T046 antes de T047; T049 antes de T050; T051–T052 antes de T053; T053–T054 antes de T055.

### Dependências notáveis
- T009 depende de T005–T008; T014 depende de T011–T013; T017 depende de T015/T016; T022 depende de T015/T020; T039–T042 dependem de T022 e T036–T038 (contratos de rota); T047 depende de T025/T026.
- T061 consome a saída de T039 (receita do summary); T067 depende de T023.

### Parallel Opportunities
- Setup: T001–T003 em paralelo.
- Foundational: T006–T008 (contratos), T011, T015/T016/T018, T019/T021/T023/T024/T026 em paralelo (arquivos distintos).
- US1: T027–T035 (todos os testes) em paralelo; T036–T038 (3 rotas do api) em paralelo; T039–T043 (tools/prompt) em paralelo; T051/T052/T054 (web) em paralelo.
- US2 (T057–T061) e US3 (T065–T067) podem avançar em paralelo por devs distintos após US1.

### Exemplo — US1 em paralelo (após Foundational)
```text
Dev A (api):    T027 T028 T029 T030 → T036 T037 T038
Dev B (ai-ms):  T031 T032 T033 → T039 T040 T041 T042 T043 → T044 T045 → T046 T047 T048
Dev C (bff/web): T034 T035 → T049 T050 | T051 T052 → T053 T054 → T055 T056
```

---

## Implementation Strategy

### MVP First (apenas US1)
1. Setup → Foundational → US1 completa.
2. **Parar e validar** com quickstart cenários 1–4, 7, 12, 13, 15, 18 e SC-001/SC-002.
3. Publicar/demonstrar: chat com respostas reais sobre gastos, cartões e contas.

### Entrega incremental
1. US1 (MVP) → US2 (insights) → US3 (planos) → US4 (histórico) → Polish.
2. Cada história agrega valor sem quebrar as anteriores; US2/US3 só adicionam tools/prompt/rótulos; US4 só adiciona rotas e UI de lista.

### Notas
- `[P]` = arquivos distintos, sem dependência pendente. Commitar por tarefa ou grupo lógico.
- Rotas fixas (`summary`, `overview`) devem ser declaradas **antes** de rotas `:id` nos controllers do `api`.
- Pare em cada checkpoint para validar a história isoladamente.
