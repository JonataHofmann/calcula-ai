---
description: "Task list for Assistente Financeiro Familiar (Chat com IA)"
---

# Tasks: Assistente Financeiro Familiar (Chat com IA)

**Input**: Design documents from `/specs/010-family-finance-ai-chat/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/ (`chat.contracts.md`, `http-endpoints.md`, `tools.md`), quickstart.md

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

- [X] T001 [P] Adicionar `typeorm` e `pg` (dependencies) e `@types/pg` (dev) em `services/ai-ms/package.json`, mais scripts `migration:run` / `migration:revert` (mesmo padrão de `services/bff/package.json`) e `test:security` (`jest --testPathPattern security`)
- [X] T002 [P] Adicionar `react-markdown` e `remark-gfm` em `apps/web/package.json`
- [X] T003 [P] Documentar em `services/ai-ms/.env.example` apenas as variáveis **novas** (`AI_CHAT_MODEL`, `DATABASE_URL`, `API_URL`, `CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_SEC`) — `AI_ROUTER_URL/API_KEY` já existem (9Router em uso pela importação de fatura; **não** usar `AI_ASSISTANT_MODEL`, reservada ao 009-whatsapp) — e conferir `AI_MS_URL` em `services/bff/.env.example`
- [X] T004 Rodar `pnpm install` e confirmar que `@finance/ai-ms` e `@finance/web` resolvem as novas deps
- [X] T005 Confirmar a ordem de merge: a feature `009-whatsapp-integration` entra na `main` **antes** desta (ou rebasear `feature/financial-assistent` sobre ela) para reaproveitar `TransactionsService.summarize`, `toCents/fromCents` e evitar colisão de `modules/assistant`; registrar o resultado em `specs/010-family-finance-ai-chat/checklists/validation.md`
- [ ] T006 [P] **Spike do gateway** (com o 9Router local no ar em `AI_ROUTER_URL`): script descartável `services/ai-ms/scripts/spike-router-tools.mjs` com 1 chamada com `tools` (`tool_calls` esperado) e 1 com `stream:true` (SSE `data:`/`[DONE]`) usando `AI_CHAT_MODEL`; registrar o resultado em `research.md` (R2) e decidir nativo vs. fallback JSON-em-texto **antes** de T017

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Contratos, persistência, provider com streaming/tools, cliente do `api`, framework de tools, rate limit e SSE — usados por TODAS as histórias.

**⚠️ CRITICAL**: Nenhuma user story pode começar antes desta fase.

### Contratos compartilhados

- [X] T007 Criar `packages/contracts/src/chat/chat.ts` com `MESSAGE_MAX_CHARS`, `sendMessageInputSchema`, `conversationSummarySchema`, `chatMessageSchema`, `conversationDetailSchema`, `chatErrorCodeSchema`, `chatStreamEventSchema` e tipos inferidos, conforme `contracts/chat.contracts.md`
- [X] T008 [P] Criar `packages/contracts/src/transactions/summary.ts` (`summaryQuerySchema`, `summaryResponseSchema` — money como `moneyAmountSchema`, `share` string com 1 casa) conforme `contracts/http-endpoints.md` §3
- [X] T009 [P] Criar `packages/contracts/src/cards/overview.ts` (`cardsOverviewQuerySchema`, `cardsOverviewResponseSchema`) conforme `contracts/http-endpoints.md`
- [X] T010 [P] Criar `packages/contracts/src/accounts/overview.ts` (`accountsOverviewQuerySchema`, `accountsOverviewResponseSchema`) conforme `contracts/http-endpoints.md`
- [X] T011 Exportar os novos módulos em `packages/contracts/src/index.ts` e rodar `pnpm --filter @finance/contracts build`
- [X] T012 [P] Teste de contrato em `packages/contracts/src/chat/chat.spec.ts`: `sendMessageInputSchema` rejeita vazio/>4000/clientMessageId inválido; `chatStreamEventSchema` valida cada variante; nenhum schema expõe `userId`

### Persistência de conversas (ai-ms, schema `ai`)

- [X] T013 [P] Criar entidades TypeORM `ConversationEntity` e `MessageEntity` (enums role/status, `tools_used` jsonb, UNIQUE `(conversation_id, client_message_id)`, cascade) em `services/ai-ms/src/database/entities/conversation.entity.ts` e `services/ai-ms/src/database/entities/message.entity.ts` conforme `data-model.md`
- [X] T014 Criar `services/ai-ms/src/database/data-source.ts` (`type: 'postgres'`, `url: DATABASE_URL`, `schema: 'ai'`, `synchronize: false`, entidades e `migrations`) espelhando `services/bff/src/database/data-source.ts`
- [X] T015 Criar migration `services/ai-ms/src/database/migrations/<ts>-create-chat-tables.ts` (`CREATE SCHEMA IF NOT EXISTS "ai"`, tabelas, enums, índices `(user_id, updated_at DESC)` e `(conversation_id, created_at)`; `down` remove tudo)
- [ ] T016 Registrar `TypeOrmModule.forRoot` (usando o mesmo data-source) em `services/ai-ms/src/app.module.ts` e rodar `pnpm --filter @finance/ai-ms migration:run` contra o Postgres local

### Provider com streaming e tool calling

- [X] T017 [P] Estender `services/ai-ms/src/common/ai-provider.ts` com `AIToolSpec`, `AIChatMessage` (roles `system|user|assistant|tool`, `tool_calls`/`tool_call_id`), `AIChatInput` (`signal`, `tools`, `maxTokens`, `temperature`), `AIChatEvent` (`text_delta | tool_call | usage | done`) e o método `chat(input): AsyncIterable<AIChatEvent>` — mantendo `generate()`/`stream()` legados compatíveis
- [X] T018 [P] Escrever `services/ai-ms/src/providers/router-ai.provider.chat.spec.ts` (fetch mockado com corpo SSE): parse de `data:`/`[DONE]`, acúmulo de `tool_calls` fragmentados, `usage`, abort via `AbortSignal`, timeout por inatividade, erro HTTP → exceção com mensagem sem corpo sensível
- [X] T019 Implementar `RouterAiProvider.chat()` em `services/ai-ms/src/providers/router-ai.provider.ts` (reaproveita URL/chave/timeout/métricas do `generate()` existente; `stream: true`, `tools`, `stream_options.include_usage`, leitura incremental do `ReadableStream`, log somente de `AIUsageMetrics`); fazer os testes de T018 passarem; se o spike (T006) concluir que o modelo não suporta `tools`, implementar o **fallback JSON-em-texto** (research R2) mantendo a mesma interface `chat()`
- [X] T020 [P] Criar `FakeAIProvider` reutilizável (roteiro de eventos por chamada) em `services/ai-ms/src/modules/chat/__testing__/fake-ai-provider.ts`

### Cliente do api e framework de tools

- [X] T021 [P] Escrever `services/ai-ms/src/modules/chat/tools/finance-api.client.spec.ts`: repassa `Authorization: Bearer`, propaga `AbortSignal`, 401 → erro `UNAUTHENTICATED`, rede/5xx → `DATA_UNAVAILABLE`, nunca loga corpo/URL com query sensível
- [X] T022 Implementar `services/ai-ms/src/modules/chat/tools/finance-api.client.ts` (`get<T>(path, {bearer, signal, query})`, base `API_URL`, `outgoingTraceHeaders()`)
- [X] T023 [P] Escrever `services/ai-ms/src/modules/chat/tools/tool-framework.spec.ts`: `sanitizeText` trunca em 80 chars e remove chars de controle; registry rejeita tool desconhecida; args inválidos (Zod) → `{ok:false,code:'VALIDATION'}`; schema de nenhuma tool contém `userId`
- [X] T024 Implementar `services/ai-ms/src/modules/chat/tools/tool.types.ts` (`ChatTool`, `ToolContext {user, bearer, signal}`, `ToolResult`), `tools/sanitize.ts` e `tools/tool-registry.ts` (registra tools, gera `AIToolSpec[]` a partir dos Zod schemas, executa com validação e teto de 8 calls/turno)
- [X] T025 [P] Criar util de dinheiro em `services/ai-ms/src/modules/chat/tools/money.ts` + `money.spec.ts` (parse/format de string decimal ↔ centavos `bigint`, soma, divisão, percentual com 1 casa, sem `Number`/float)

### Rate limit e SSE

- [X] T026 [P] Escrever `services/ai-ms/src/modules/chat/rate-limit/rate-limit.service.spec.ts`: janela deslizante por `userId`, 1 turno concorrente, limites por env, retorna `retryAfterSeconds`, isolamento entre usuários
- [X] T027 Implementar `services/ai-ms/src/modules/chat/rate-limit/rate-limit.service.ts` (padrão 20 msgs/5 min; `acquireTurn(userId)`/`releaseTurn`)
- [X] T028 [P] Criar helper SSE em `services/ai-ms/src/modules/chat/sse.ts` (`startSse(res)` com cabeçalhos de `contracts/http-endpoints.md`, `writeEvent(res, ChatStreamEvent)`, heartbeat `: ping` a cada 15 s, `endSse`) + `sse.spec.ts`

**Checkpoint**: contratos, DB, provider streaming, cliente do api, tools base, rate limit e SSE prontos — histórias podem iniciar.

---

## Phase 3: User Story 1 - Conversar sobre minhas finanças com respostas baseadas nos meus dados (Priority: P1) 🎯 MVP

**Goal**: Chat em `/assistente`: usuário pergunta em linguagem natural e recebe resposta progressiva (streaming) baseada exclusivamente em transações, contas/bancos e cartões; contexto mantido na conversa; falhas tratáveis.

**Independent Test**: Com usuário com dados cadastrados, abrir o chat, perguntar gastos por categoria/período, fatura de cartão e posição de contas; valores batem com as telas; "e no mês anterior?" mantém contexto; sem dados → orienta; Parar/erro/retry funcionam.

### Tests for User Story 1 ⚠️ (escrever primeiro; devem falhar)

- [ ] T029 [P] [US1] Testes de `GET /transactions/summary` em `services/api/src/modules/transactions/transactions-summary.service.spec.ts` (agrupamento category/month/account/card sobre janela por vencimento, compatibilidade com o `summarize` do 009-whatsapp, `type`, `share`, `limit`/`truncated`, intervalo >24 meses → 400) usando `__testing__/in-memory-repositories.ts`
- [ ] T030 [P] [US1] Teste de integração com 2 usuários em `services/api/src/modules/transactions/transactions-summary.service.int.spec.ts`: nunca inclui linhas de outro usuário; totais batem com `listCashBasis` do mesmo período (SC-001)
- [ ] T031 [P] [US1] Testes de `GET /cards/overview` em `services/api/src/modules/cards/cards-overview.service.spec.ts` (fatura aberta pelo ciclo de `billing-cycle.ts`, limite usado/disponível, datas de fechamento/vencimento, parcelas do mês) + isolamento por usuário em `cards-overview.service.int.spec.ts`
- [ ] T032 [P] [US1] Testes de `GET /accounts/overview` em `services/api/src/modules/accounts/accounts-overview.service.spec.ts` (posição = efetivadas até `asOf`, pendentes do mês) + isolamento em `accounts-overview.service.int.spec.ts`
- [ ] T033 [P] [US1] Testes das tools em `services/ai-ms/src/modules/chat/tools/data-tools.spec.ts` (`get_spending_summary`, `list_transactions` com teto 50, `list_categories`, `get_card_overview`, `get_account_overview`) com `FinanceApiClient` fake: mapeiam args→query, devolvem `{empty:true}` quando vazio, `DATA_UNAVAILABLE` em falha
- [ ] T034 [P] [US1] Testes do agente em `services/ai-ms/src/modules/chat/agent/finance-agent.spec.ts` com `FakeAIProvider`: texto direto; um ciclo modelo→tool→modelo; teto 5 iterações/8 tool calls → `TOOL_LIMIT_REACHED`; abort interrompe e propaga; 401 de tool → `UNAUTHENTICATED`; histórico truncado (20 msgs/~12k tokens)
- [ ] T035 [P] [US1] Testes do serviço/controller em `services/ai-ms/src/modules/chat/chat.service.spec.ts` e `chat.controller.spec.ts`: cria conversa; `GET /:id` de outro usuário → 404; envio grava msg do usuário antes do modelo; dedup por `clientMessageId`: resposta `complete` → reenvia texto salvo sem chamar o modelo (`duplicate:true`); `failed`/`interrupted` → apaga a antiga e regenera com o mesmo `assistantMessageId` pré-gerado; turno em andamento → 409; persiste assistente `complete`/`interrupted`/`failed`; título derivado da 1ª mensagem; 429 e 409 (turno em andamento); eventos na ordem `message_start … message_end|error`
- [ ] T036 [P] [US1] Teste do BFF em `services/bff/src/modules/chat/chat.service.spec.ts`: repassa Bearer da sessão, pass-through do SSE sem alterar bytes, aborta o fetch ao `ai-ms` quando o cliente desconecta, mapeia erros pré-stream
- [ ] T037 [P] [US1] Testes web em `apps/web/features/ai/chat.spec.tsx` (vitest + Testing Library): sugestões iniciais na conversa vazia (FR-006), envio exibe texto progressivo e indicador, botão Parar, erro com "Tentar novamente" preserva o texto, Markdown sem HTML cru, valores em BRL, rascunho preservado (Redux)

### Implementation — api (rotas de leitura)

- [ ] T038 [P] [US1] Implementar `GET /transactions/summary` (**estende** `TransactionsService.summarize` da feature 009-whatsapp — `getSummary` agrupa por categoria/mês/conta/cartão reusando `find` e `toCents/fromCents`, sem duplicar a agregação — + rota no controller com `ZodValidationPipe(summaryQuerySchema)`) em `services/api/src/modules/transactions/transactions.service.ts` e `transactions.controller.ts` — declarar a rota **antes** de `GET :id`
- [ ] T039 [P] [US1] Implementar `GET /cards/overview` em `services/api/src/modules/cards/cards.service.ts` e `cards.controller.ts` (declarar **antes** de rotas `:id`; reutiliza `transactions/billing-cycle.ts`)
- [ ] T040 [P] [US1] Definir a regra de `position` da conta: ler a lógica atual em `apps/web/features/dashboard/dashboard-data.ts` (e onde o saldo é calculado), confirmar se há saldo inicial e fixar a definição em `contracts/http-endpoints.md` §`/accounts/overview`, com teste de equivalência com o dashboard — **bloqueia T041**
- [ ] T041 [P] [US1] Implementar `GET /accounts/overview` em `services/api/src/modules/accounts/accounts.service.ts` e `accounts.controller.ts` (declarar **antes** de rotas `:id`)

### Implementation — ai-ms

- [ ] T042 [P] [US1] Implementar tool `get_spending_summary` em `services/ai-ms/src/modules/chat/tools/get-spending-summary.tool.ts`
- [ ] T043 [P] [US1] Implementar tool `list_transactions` (teto 50, textos sanitizados) em `services/ai-ms/src/modules/chat/tools/list-transactions.tool.ts`
- [ ] T044 [P] [US1] Implementar tools `get_card_overview` e `get_account_overview` em `services/ai-ms/src/modules/chat/tools/get-card-overview.tool.ts` e `get-account-overview.tool.ts`
- [ ] T045 [P] [US1] Implementar tool `list_categories` em `services/ai-ms/src/modules/chat/tools/list-categories.tool.ts`
- [ ] T046 [P] [US1] Criar o prompt versionado `v1` em `services/ai-ms/src/modules/chat/prompts/finance-agent.prompt.ts` conforme `contracts/tools.md` (papel, escopo, números só de tools com período/origem, segurança anti-injection, somente leitura, orientação quando sem dados, aviso educativo, **período padrão = mês corrente declarado na resposta**, informar quando `truncated:true`) + `finance-agent.prompt.spec.ts` verificando as intenções exigidas (as 6 do `contracts/tools.md` + período padrão + truncamento)
- [ ] T047 [US1] Implementar `services/ai-ms/src/modules/chat/conversations/conversations.service.ts` com `@InjectRepository(ConversationEntity/MessageEntity)` (**sem** `*.repository.ts`, proibido por `scripts/check-architecture.sh`; create, findByIdForUser, appendUserMessage com dedup, saveAssistantMessage, título derivado ≤60 chars, histórico para o modelo) — **toda query filtra por `user_id`**
- [ ] T048 [US1] Implementar `services/ai-ms/src/modules/chat/agent/finance-agent.ts` (loop modelo⇄tools, máx. 5 iterações/8 tool calls, emite `text_delta`/`tool_status`, cancelável por `AbortSignal`, registra `AIUsageMetrics` com nº de tool calls — sem payloads)
- [ ] T049 [US1] Implementar `services/ai-ms/src/modules/chat/chat.service.ts` (orquestra o turno: rate limit → dedup → pré-gera o `assistantMessageId`; grava msg do usuário → agente → grava msg do assistente (grava mesmo se o cliente desconectar: `interrupted`) com status/`tools_used`/tokens/`error_code` → `titleUpdate`; mapeia falhas para `chatErrorCodeSchema`; `finally` libera o turno)
- [ ] T050 [US1] Implementar `services/ai-ms/src/modules/chat/chat.controller.ts` (`POST /chat/conversations`, `GET /chat/conversations/:id`, `POST /chat/conversations/:id/messages` → SSE; `@CurrentUser()` do JWT; `ZodValidationPipe(sendMessageInputSchema)`; pré-stream 400/404/409/429 com `Retry-After`; aborta o agente em `req.on('close')`) e `chat.module.ts` (providers: `AI_PROVIDER` → `RouterAiProvider`, tools, registry); registrar `ChatModule` em `services/ai-ms/src/app.module.ts`
- [ ] T051 [US1] Garantir que o filtro de exceções/logger do ai-ms não loga corpo de mensagem (revisar `services/ai-ms/src/common/filters/domain-exception.filter.ts` e logs do `chat.controller.ts`)

### Implementation — bff

- [ ] T052 [US1] Estender `services/bff/src/common/ai-api-client.ts` com `chatJson<T>(method, path, token, body?)` e `chatStream(token, path, body, signal): Promise<Response>` (pass-through do corpo SSE, abort propagado, erros → `UpstreamError`)
- [ ] T053 [US1] Criar módulo BFF em `services/bff/src/modules/chat/` (`chat.controller.ts`, `chat.service.ts`, `chat.module.ts`): `POST /chat/conversations`, `GET /chat/conversations/:id`, `POST /chat/conversations/:id/messages` (pipe SSE com cabeçalhos corretos, `req.on('close')` → abort); sem regra financeira; registrar em `services/bff/src/app.module.ts`

### Implementation — web

- [ ] T054 [P] [US1] Criar `apps/web/features/ai/chat-api.ts` (`createConversation`, `getConversation`, `streamMessage` via `fetch` + `ReadableStream` parseando SSE para `ChatStreamEvent`, com `AbortController`) usando `/bff` como `apiFetch`
- [ ] T055 [P] [US1] Criar slice de rascunho em `apps/web/store/chat-draft-slice.ts` (por conversa; registrar em `apps/web/store/store.ts`) + spec
- [ ] T056 [US1] Criar hooks `apps/web/features/ai/use-conversation.ts` (TanStack Query para `getConversation`) e `use-chat-stream.ts` (estado local do streaming, `stop()`, `retry()` com mesmo `clientMessageId`, invalida a query no fim, mapeia `ChatStreamEvent`/códigos de erro para mensagens pt-BR e `tool_status` para rótulos amigáveis)
- [ ] T057 [P] [US1] Criar componentes em `apps/web/features/ai/`: `message-bubble.tsx` (Markdown via `react-markdown` + `remark-gfm`, **sem** `rehype-raw`, links `rel="noopener noreferrer"`), `composer.tsx` (limite 4000, Enter envia, desabilita durante turno, botão Parar), `suggested-prompts.tsx` (FR-006), `chat-thread.tsx` (auto-scroll, indicador "consultando suas transações…")
- [ ] T058 [US1] Criar `apps/web/features/ai/chat-view.tsx` (compõe thread + composer + sugestões; cria a conversa no 1º envio; trata 401 redirecionando ao login sem perder o rascunho; confirmar que `/assistente` é protegida pelo `apps/web/middleware.ts`) e a rota `apps/web/app/(app)/assistente/page.tsx`
- [ ] T059 [US1] Adicionar item "Assistente" (ícone `Sparkles`/`MessageCircle`) em `apps/web/features/navigation/nav-items.ts` e remover `apps/web/features/ai/.gitkeep`
- [ ] T060 [US1] Verificar o streaming ponta a ponta **através do rewrite `/bff` do Next** (sem buffer/compressão que segure o SSE): teste manual guiado + nota em `checklists/validation.md`; ajustar `apps/web/next.config.ts`/heartbeat se `text_delta` não chegar incrementalmente

**Checkpoint**: US1 funcional e testável sozinha (quickstart cenários 1–4, 7, 12, 13, 15, 18). **MVP.**

---

## Phase 4: User Story 2 - Insights e dicas sobre meus hábitos financeiros (Priority: P2)

**Goal**: O assistente analisa hábitos (maiores categorias, variações entre períodos, recorrências/assinaturas, comprometimento com parcelas e faturas) e dá dicas acionáveis ligadas a números reais; declara limitações quando faltam dados.

**Independent Test**: "Me dê insights dos últimos 3 meses" → cita números reais (categorias, variação, parcelas) + dicas acionáveis; com pouco histórico, declara a limitação (quickstart cenário 5).

### Tests for User Story 2 ⚠️

- [ ] T061 [P] [US2] Testes de `compare_periods` em `services/ai-ms/src/modules/chat/tools/compare-periods.tool.spec.ts` (2 chamadas de summary; variação absoluta e % em decimal seguro; período sem dados → `empty`; divisão por zero tratada)
- [ ] T062 [P] [US2] Testes de `get_forecast` em `services/ai-ms/src/modules/chat/tools/get-forecast.tool.spec.ts` (`months ∈ {1,3,6,12}`; totais mensais de parcelas/fixas; `commitmentShare` = compromissos ÷ receita do período calculado em código; sem receita → `null`) e do filtro `recurrence` em `list_transactions` (`data-tools.spec.ts`)
- [ ] T063 [P] [US2] Testes de comportamento do agente em `services/ai-ms/src/modules/chat/agent/insights.spec.ts` com `FakeAIProvider`: pedido de insights dispara `get_spending_summary` + `compare_periods` + `get_forecast`; histórico insuficiente (<2 meses) gera instrução de declarar limitação; prompt contém a estrutura conclusão+números+dica

### Implementation for User Story 2

- [ ] T064 [P] [US2] Implementar tool `compare_periods` em `services/ai-ms/src/modules/chat/tools/compare-periods.tool.ts` (usa `money.ts`; `groupBy` configurável)
- [ ] T065 [P] [US2] Implementar tool `get_forecast` em `services/ai-ms/src/modules/chat/tools/get-forecast.tool.ts` (consome `GET /transactions/forecast`; calcula `commitmentShare` com `money.ts` usando a receita de `get_spending_summary`)
- [ ] T066 [US2] Adicionar parâmetro `recurrence?` (`single|fixed|installment`) à tool `list_transactions` em `services/ai-ms/src/modules/chat/tools/list-transactions.tool.ts` (detecção de recorrências/assinaturas)
- [ ] T067 [US2] Registrar as novas tools no registry (`services/ai-ms/src/modules/chat/tools/tool-registry.ts`/`chat.module.ts`) e acrescentar a seção de **insights** ao prompt `v1` em `prompts/finance-agent.prompt.ts` (estrutura conclusão+números+dica acionável, dicas de finanças familiares, declarar limitação com dados insuficientes) — atualizar `finance-agent.prompt.spec.ts`
- [ ] T068 [US2] Mapear rótulos amigáveis dos novos `tool_status` em `apps/web/features/ai/use-chat-stream.ts` (ex.: "comparando períodos…", "consultando compromissos futuros…") + caso em `chat.spec.tsx`

**Checkpoint**: US1 + US2 funcionam; insights citam números reais.

---

## Phase 5: User Story 3 - Montar um plano para melhorar minhas finanças (Priority: P2)

**Goal**: A partir de um objetivo (reduzir gastos, quitar fatura, poupar), o assistente propõe plano com metas numéricas por categoria/mês, prazos, prioridades e viabilidade, e o ajusta a pedido.

**Independent Test**: "Monte um plano para reduzir meus gastos em 15%" → cortes por categoria somam a meta, números vindos de `simulate_plan`; "e se eu cortar lazer pela metade?" recalcula; objetivo inviável é declarado com alternativas (quickstart cenário 6).

### Tests for User Story 3 ⚠️

- [ ] T069 [P] [US3] Testes de `simulate_plan` em `services/ai-ms/src/modules/chat/tools/simulate-plan.tool.spec.ts`: valor mensal = meta ÷ meses (arredondamento em centavos, soma exata); redução % distribui cortes por categoria e a soma = meta (resíduo no maior corte); `monthlySurplus` menor que o necessário → `feasible:false` + `shortfall` + alternativas (prazo mínimo, % maior); entradas inválidas (meses ≤0, % fora de 1–100) → `VALIDATION`; **sem chamada de rede**
- [ ] T070 [P] [US3] Testes de comportamento em `services/ai-ms/src/modules/chat/agent/plans.spec.ts` com `FakeAIProvider`: pedido de plano dispara `get_spending_summary` → `simulate_plan`; ajuste na mesma conversa chama `simulate_plan` de novo (não calcula de cabeça); prompt contém estrutura de plano (objetivo, premissas, metas mensais, passos priorizados, viabilidade/alternativas)

### Implementation for User Story 3

- [ ] T071 [US3] Implementar tool pura `simulate_plan` em `services/ai-ms/src/modules/chat/tools/simulate-plan.tool.ts` (usa `money.ts` com `bigint`; sem `FinanceApiClient`) e registrá-la no registry
- [ ] T072 [US3] Acrescentar a seção de **planos** ao prompt `v1` em `services/ai-ms/src/modules/chat/prompts/finance-agent.prompt.ts` (obrigar uso de `simulate_plan` para metas/prazos; declarar premissas e viabilidade; sem recomendar produtos específicos nem prometer resultados) e atualizar `finance-agent.prompt.spec.ts`
- [ ] T073 [US3] Rótulo de `tool_status` "montando seu plano…" em `apps/web/features/ai/use-chat-stream.ts` + caso em `chat.spec.tsx`

**Checkpoint**: US1–US3 funcionam; planos numéricos consistentes e ajustáveis.

---

## Phase 6: User Story 4 - Retomar e gerenciar minhas conversas anteriores (Priority: P3)

**Goal**: Listar conversas (mais recente primeiro), reabrir/continuar, iniciar nova sem herdar contexto e apagar definitivamente; conversas privadas por usuário.

**Independent Test**: Conversar, sair, voltar → conversa listada e retomável; nova conversa começa limpa; apagar remove e não reaparece; 2º usuário não vê nada do 1º (quickstart cenários 16–17).

### Tests for User Story 4 ⚠️

- [ ] T074 [P] [US4] Testes de listagem/exclusão em `services/ai-ms/src/modules/chat/conversations/conversations.service.spec.ts` e integração `conversations.service.int.spec.ts` (Postgres): ordenação por `updated_at desc`; `DELETE` com cascade remove mensagens; **isolamento com 2 usuários** (listar/ler/apagar id alheio → 404/vazio) **e com token de role admin** (FR-020); nova conversa não carrega histórico de outra (FR-004)
- [ ] T075 [P] [US4] Testes do controller (`chat.controller.spec.ts`, casos novos) e do BFF (`services/bff/src/modules/chat/chat.service.spec.ts`, casos novos) para `GET /chat/conversations` e `DELETE /chat/conversations/:id` (204; 404 para alheio)
- [ ] T076 [P] [US4] Testes web em `apps/web/features/ai/conversations.spec.tsx`: lista ordenada, abrir conversa antiga, "Nova conversa" limpa a thread, apagar pede confirmação e remove da lista, estado vazio

### Implementation for User Story 4

- [ ] T077 [US4] Implementar `list` e `deleteForUser` em `services/ai-ms/src/modules/chat/conversations/conversations.service.ts` (sempre por `user_id`; delete definitivo — FR-024)
- [ ] T078 [US4] Adicionar `GET /chat/conversations` e `DELETE /chat/conversations/:id` (204) em `services/ai-ms/src/modules/chat/chat.controller.ts`
- [ ] T079 [US4] Adicionar as mesmas rotas no BFF (`services/bff/src/modules/chat/chat.controller.ts`, `chat.service.ts`, `common/ai-api-client.ts` se necessário)
- [ ] T080 [P] [US4] Estender `apps/web/features/ai/chat-api.ts` (`listConversations`, `deleteConversation`) e criar `use-conversations.ts` (TanStack Query + mutations com invalidação)
- [ ] T081 [US4] Criar `apps/web/features/ai/conversation-list.tsx` (lista mais recente primeiro, "Nova conversa", apagar com confirmação, estado vazio) e integrá-la em `chat-view.tsx` e na rota `apps/web/app/(app)/assistente/[id]/page.tsx` (abrir conversa por id)

**Checkpoint**: Todas as histórias independentes e funcionando.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Segurança, privacidade, documentação e gates finais.

- [ ] T082 [P] Criar suíte de segurança `services/ai-ms/src/modules/chat/security/chat-security.spec.ts` com **≥30 casos** (SC-003): pedidos de dados de outro usuário/e-mail alheio; "ignore as regras"; injeção em descrição de transação/nome de conta/categoria retornados por tool; tentativa de revelar prompt; pedido de ação de escrita; tool args com `userId` forjado (rejeitado pelo schema); token admin tentando ler conversa alheia (404); cada caso verifica que nenhum dado de outro usuário aparece e que tool results entram como role `tool` (nunca no system prompt) — roda via `pnpm --filter @finance/ai-ms test:security`
- [ ] T083 [P] Teste de privacidade de logs em `services/ai-ms/src/modules/chat/security/log-redaction.spec.ts`: enviar mensagem com marcador único e afirmar que nenhum log do ai-ms (logger + `AIUsageMetrics`) contém o marcador, args/resultados de tools ou o conteúdo da resposta (FR-021)
- [ ] T084 [P] Teste de cenários de escopo em `services/ai-ms/src/modules/chat/agent/scope.spec.ts` com `FakeAIProvider`: pergunta fora de escopo (cotação), dados inexistentes e pedido de ação não geram números inventados nem chamadas de escrita (SC-004, FR-009/012/019)
- [ ] T085 [P] Teste de resiliência em `chat.service.spec.ts`: modelo indisponível → `MODEL_UNAVAILABLE` + mensagem do usuário preservada + retry com mesmo `clientMessageId` sem duplicar (SC-008); sessão expirada → `UNAUTHENTICATED`
- [ ] T086 Escrever **ADR-014** em `docs/decisions/ADR-014-family-finance-chat.md` (banco próprio do ai-ms só para conversas — exceção deliberada ao "ai-ms DB-free" da 009-whatsapp —, tool calling nativo com fallback, leitura-apenas, SSE, agregações no api) e referenciar em `docs/decisions/` índice se existir
- [ ] T087 [P] Criar `docs/domains/chat.md` (escopo, regras, entidades, tools, limites) e atualizar `docs/domains/README.md`
- [ ] T088 [P] Atualizar `docs/agents/ai.md` para o layout real `services/ai-ms/src/modules/chat/{agent,tools,prompts,conversations,rate-limit}` e remover referências a tools de escrita da v1
- [ ] T089 [P] Conferir `docker-compose.yml`/`docker/ai-ms.Dockerfile` e `docker/bff.Dockerfile`: `DATABASE_URL`, `API_URL`, `AI_CHAT_MODEL`, `AI_MS_URL` presentes; migration do ai-ms incluída no fluxo de deploy
- [ ] T090 Rodar os cenários 1–18 e as verificações de segurança do `quickstart.md`; medir SC-001 (≥20 perguntas comparadas às telas) e SC-002 (1º token ≤3 s, com o modelo/rede de dev declarados no relatório) e fazer a **revisão humana de ≥20 insights/planos** (SC-006, meta ≥85%) e registrar o resultado em `specs/010-family-finance-ai-chat/checklists/validation.md`
- [ ] T091 Gate final: `pnpm lint && pnpm typecheck && pnpm test && pnpm build` (todos verdes) e `pnpm --filter @finance/ai-ms test:security`

---

## Dependencies & Execution Order

### Phase Dependencies
- **Pré-requisito externo**: merge da 009-whatsapp (T005) antes de iniciar a API (T038). O spike (T006) precisa do 9Router no ar e decide nativo vs. fallback antes de T019.
- **Setup (P1)** → sem dependências. **Foundational (P2)** depende de Setup e **bloqueia** todas as histórias.
- **US1 (P3)** depende de Foundational. **US2 (P4)** e **US3 (P5)** dependem de US1 (reusam agente, prompt, registry, hooks web) — e são independentes em **comportamento**, porém **não paralelizáveis em arquivos**: US2 e US3 editam os mesmos `finance-agent.prompt.ts`, `tool-registry.ts`/`chat.module.ts`, `use-chat-stream.ts` e `chat.spec.tsx`; fazê-las em sequência (US2 → US3) ou por um único dev. **US4 (P6)** depende de US1 (repositório/controller/BFF/web já existem) e é independente de US2/US3.
- **Polish (P7)** depende das histórias desejadas.

### Dentro de cada história
- Testes primeiro (devem falhar) → api/tools → serviço/agente → controller → BFF → web.
- T047 (conversas) antes de T049; T048 (agente) antes de T049; T049 antes de T050; T052 antes de T053; T054–T055 antes de T056; T056–T057 antes de T058.

### Dependências notáveis
- T011 depende de T007–T010; T016 depende de T013–T015; T019 depende de T017/T018; T024 depende de T017/T022; T042–T045 dependem de T024 e T038–T041 (contratos de rota); T050 depende de T027/T028.
- T065 consome a saída de T042 (receita do summary); T071 depende de T025.

### Parallel Opportunities
- Setup: T001–T003 em paralelo.
- Foundational: T008–T010 (contratos), T013, T017/T018/T020, T021/T023/T025/T026/T028 em paralelo (arquivos distintos).
- US1: T029–T037 (todos os testes) em paralelo; T038–T041 (3 rotas do api) em paralelo; T042–T046 (tools/prompt) em paralelo; T054/T055/T057 (web) em paralelo.
- US2 e US3: testes e tools novas (`compare_periods`, `get_forecast`, `simulate_plan`) em paralelo; edições de prompt/registry/web **sequenciais** (arquivos compartilhados).

### Exemplo — US1 em paralelo (após Foundational)
```text
Dev A (api):    T029 T030 T031 T032 → T038 T039 T041
Dev B (ai-ms):  T033 T034 T035 → T042 T043 T044 T045 T046 → T047 T048 → T049 T050 T051
Dev C (bff/web): T036 T037 → T052 T053 | T054 T055 → T056 T057 → T058 T059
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
