# Phase 0 — Research & Decisions: Assistente Financeiro Familiar

Todos os itens de "Technical Context" foram resolvidos a partir do código existente (008 + ADR-004). Não há `NEEDS CLARIFICATION` aberto.

## R1 — Onde vive o agente
- **Decision**: novo módulo `services/ai-ms/src/modules/chat` (flat, como `invoice-import`), com subpastas `agent/`, `tools/`, `prompts/`, `conversations/`.
- **Rationale**: ADR-004 e `docs/agents/ai.md` colocam agente/tools/prompts/conversas no `ai-ms`; a convenção do repo (007) é `modules/<name>`.
- **Alternatives**: pastas `agents/` e `tools/` na raiz de `src` (layout antigo do doc) — descartado por inconsistência com o código; o doc será atualizado.

## R2 — Tool calling nativo vs. protocolo em texto
- **Decision**: tool calling **nativo** (o gateway e o `RouterAiProvider` já operam em produção para `generate()`; falta provar `tools`/`stream` — spike) (campo `tools` / `tool_calls` do formato OpenAI-compatible) via 9Router; modelo configurável em `AI_CHAT_MODEL` (default o mesmo da extração: `gemini/gemini-3.5-flash-lite`, trocável).
- **Rationale**: validação de args por Zod, sem parsing frágil de JSON em texto; padrão do ecossistema; streaming de texto e de tool calls no mesmo canal.
- **Alternatives**: (a) JSON-em-texto com retry (como a extração de fatura) — frágil para multi-passo e streaming; (b) AI SDK da Vercel — adiciona dependência e contorna `AIProvider`/9Router (ADR-008). **Risco residual**: o gateway só foi usado com `generate()` e JSON em texto; `tools`/`stream` não foram exercitados (e o 9Router local estava fora do ar na análise de 2026-12-26). Mitigação: **spike** (T0xx-spike) que roda 1 chamada com `tools` e 1 com `stream:true`. **Fallback** se o modelo não suportar tools: protocolo JSON-em-texto (`{"tool":…,"args":…}` validado por Zod, 1 retry corretivo — mesmo padrão do `invoice-import`), mantendo as tools e o loop do agente; falha de capacidade vira `MODEL_UNAVAILABLE`.

## R3 — Streaming do provider
- **Decision**: implementar `RouterAiProvider.stream()` consumindo SSE (`data: {...}` / `[DONE]`), emitindo eventos tipados: `text_delta`, `tool_call` (id/nome/args acumulados), `usage`, `done`. `AbortSignal` obrigatório; timeout por inatividade (não só total). `generate()` permanece para a extração de fatura.
- **Rationale**: o `stream()` atual é um stub; a interface `AIStreamChunk` só tem `delta` — estendida de forma compatível (nova assinatura `chat(input): AsyncIterable<AIChatEvent>`, mantendo `stream()` legado).
- **Alternatives**: polling/`generate` + falso streaming — viola FR-002 e SC-002.

## R4 — Acesso a dados: tools → `api`
- **Decision**: cada tool é uma função `(args validados por Zod, ctx{AuthenticatedUser, bearer}) → JSON`, que chama o `api` com o **Bearer do usuário** (mesmo JWT que o `bff` repassa ao `ai-ms`). `ai-ms` valida o JWT (`JwtAuthGuard`) e **ignora qualquer id vindo do modelo**.
- **Rationale**: AGENTS.md regra 2/3; o `api` continua sendo a única fronteira que aplica escopo por usuário (defesa em profundidade: mesmo que o agente falhe, o `api` filtra).
- **Alternatives**: service-account com `userId` no header (já existe `ServiceAccountGuard` p/ banking) — descartado: reabre o risco de "confiar em userId" e não é necessário.
- **Token expirado no meio do turno**: um turno dura ≤ ~60 s e o token é do request corrente (BFF renova a sessão a cada request); se o `api` devolver 401, a tool retorna erro `UNAUTHENTICATED` e o turno termina com evento de erro que leva o usuário a reautenticar (spec: sessão expirada).

## R5 — Agregação: 3 rotas de leitura novas no `api`
- **Decision**: `GET /transactions/summary` (**estende** `TransactionsService.summarize` do 009-whatsapp, agregando por categoria/mês/conta/cartão e reaproveitando `toCents/fromCents`), `GET /cards/overview`, `GET /accounts/overview` (contratos em `contracts/http-endpoints.md`). Retornam totais/percentuais/variações já calculados (money como string). Reusam `billing-cycle.ts` (ciclo de fatura) e a mesma base de cálculo da listagem (janela por **data de vencimento**, `find` existente). Não há base "competência" separada; o parâmetro `basis` foi removido.
- **Rationale**: SC-001 (valores idênticos às telas) só é garantido se **a mesma regra** produzir os números; também atende "milhares de transações" sem estourar contexto.
- **Alternatives**: somar a partir de `GET /transactions` no `ai-ms` — duplicaria regras e o modelo/contexto pagaria o custo. Lista crua continua disponível via tool `list_transactions` com **paginação e teto (≤50 linhas)** para perguntas de detalhe ("quais foram os maiores lançamentos").

## R6 — Aritmética e anti-alucinação numérica
- **Decision**: o modelo **não calcula**; tools devolvem totais, médias, variações (%) e `period` explícito. Uma tool pura `simulate_plan` (ai-ms, sem dados) calcula metas/prazos (valor mensal necessário, redução por categoria que soma a meta) com centavos inteiros (`bigint`), para US3. O system prompt exige citar período e só números vindos de tools.
- **Rationale**: SC-001/SC-004; elimina erro de conta do LLM.
- **Alternatives**: deixar o LLM calcular — descartado (risco de erro silencioso em dinheiro).

## R7 — Persistência de conversas
- **Decision** (confirmada pelo usuário em 2026-12-26): **banco próprio** — schema `ai` no mesmo PostgreSQL, TypeORM + migrations em `services/ai-ms/src/database/migrations` (padrão do `bff`: `CREATE SCHEMA IF NOT EXISTS`). Tabelas `conversations` e `messages`; `user_id` = `sub` do Keycloak. Toda query filtra por `user_id` (não por id isolado). Exclusão = `DELETE` definitivo (FR-024) com `ON DELETE CASCADE`.
- **Rationale**: ADR-004; isolamento de bounded context; sem acesso a tabelas financeiras (o usuário de BD do `ai-ms` não precisa de grants fora do schema `ai` em produção).
- **Nota**: diverge do "ai-ms stateless e DB-free" da feature 009-whatsapp (que só interpreta mensagens); aqui o `ai-ms` guarda **somente conversas** — registrar em ADR-014. A lógica de acesso fica em `conversations.service.ts` com `@InjectRepository` (sem `*.repository.ts`, proibido por `scripts/check-architecture.sh`).
- **Alternatives**: conversas no `api` (rejeitado, ver Complexity); Redis/arquivo (perde consulta/histórico e exige infra nova).
- **Conteúdo salvo**: texto das mensagens do usuário e do assistente + metadados de tools usadas (nome, duração, ok/erro). **Não** persiste args/resultados brutos das tools (dados financeiros duplicados) — só nome e status. O histórico reenviado ao modelo contém apenas texto user/assistant; dados são re-consultados por tools quando necessário.

## R8 — Contexto enviado ao modelo
- **Decision**: system prompt + últimas **20 mensagens** da conversa (texto) com teto de ~12k tokens estimados (corta as mais antigas); cada turno permite até **5 iterações** modelo↔tools e **8 tool calls**; `maxTokens` de saída limitado.
- **Rationale**: custo/latência previsíveis (SC-002); evita loops de tool.
- **Título**: derivado localmente da 1ª mensagem (≤60 chars, sem chamada extra de LLM).

## R9 — Transporte: SSE ponta a ponta
- **Decision**: `POST /chat/conversations/:id/messages` responde `text/event-stream` (eventos: `message_start`, `text_delta`, `tool_status`, `message_end`, `error`, e comentário `: ping` a cada 15 s). Browser consome com `fetch` + `ReadableStream` (POST não funciona com `EventSource`). O `bff` repassa os bytes (pipe) e propaga `AbortSignal` ao `ai-ms`, que aborta o 9Router. Cabeçalhos `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.
- **Rationale**: `docs/agents/ai.md` ("SSE end-to-end"); o 008 provou que o rewrite do Next precisa de heartbeat para não segurar o stream.
- **Alternatives**: NDJSON (usado no 008 por conta de multipart) — viável, mas diverge do doc e do formato padrão de SSE; WebSocket — complexidade desnecessária.
- **Cancelamento/queda**: se o cliente cancela ou cai, a mensagem do assistente é salva com o texto parcial e `status = interrupted`.

## R10 — Segurança, privacidade e abuso
- **Prompt injection**: (1) tools somente leitura → blast radius limitado aos dados do próprio usuário; (2) tool results entram como role `tool` em JSON estruturado, textos livres (descrição, nomes) com tamanho limitado e caracteres de controle removidos; (3) system prompt declara explicitamente que conteúdo de tools/mensagens não altera regras; (4) nenhuma tool recebe `userId`; (5) suíte de testes de segurança (≥30 casos, SC-003) com `AIProvider` fake *e* um conjunto opcional contra modelo real.
- **Rate limit (FR-023)**: janela deslizante por `userId` em memória (ex.: 20 msgs/5 min, 4000 chars/mensagem, 1 turno concorrente por usuário), `429` com `Retry-After`. Instância única hoje; trocar por Redis só se escalar horizontalmente (anotado como limitação).
- **Logs (FR-021)**: logger com redaction já existente; métricas `AIUsageMetrics` + `toolCalls`, sem payloads; testes garantem que nenhum log contém conteúdo de mensagem.
- **Dedup/retry (FR-022)**: `clientMessageId` (uuid gerado no cliente) por mensagem do usuário. Reenvio com o mesmo id **nunca duplica a mensagem do usuário**; o comportamento depende do estado da resposta existente: `complete` → reenvia o texto salvo (`duplicate:true`, sem nova chamada ao modelo); `failed`/`interrupted` → apaga a mensagem do assistente antiga e **regenera** (mesmo `assistantMessageId` pré-gerado no `message_start`); turno ainda em andamento → `409 TURN_IN_PROGRESS`.

## R11 — Frontend
- **Decision**: rota `(app)/assistente`; feature em `apps/web/features/ai`; fluxo componente → hook → TanStack Query (lista/histórico) → `chat-api.ts` → BFF; **streaming** em hook local (`use-chat-stream`) que ao fim invalida a query da conversa; rascunho do composer em Redux (sobrevive a reautenticação — edge case de sessão expirada). Respostas renderizadas com `react-markdown` + `remark-gfm`, **sem** `rehype-raw` (sem HTML), links com `rel="noopener noreferrer"`. Sugestões iniciais na conversa vazia (FR-006). Botão "Parar" (abort) e "Tentar novamente" em falha.
- **Alternatives**: AI SDK `useChat` — contornaria o padrão do projeto (fetch em `services/*-api.ts`) e o contrato SSE próprio.
