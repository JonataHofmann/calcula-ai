# Agent Guide: AI-MS

Decision record for the chat: `docs/decisions/ADR-014-family-finance-chat.md`.
Domain rules: `docs/domains/chat.md`.

## Structure (current)

```
services/ai-ms/src/
├── modules/
│   ├── chat/                      # family finance assistant (feature 010), flat NestJS module
│   │   ├── agent/                 # finance-agent.ts (model <-> tools loop), history.ts (trim)
│   │   ├── tools/                 # *.tool.ts (read) + create-*.tool.ts (write, prepare-only), tool-registry, finance-api.client, money, sanitize
│   │   ├── actions/               # chat-actions.service.ts (propose/confirm/cancel/execute, ADR-015)
│   │   ├── prompts/               # finance-agent.prompt.ts (versioned, v1)
│   │   ├── conversations/         # conversations.service.ts (schema `ai`, @InjectRepository)
│   │   ├── rate-limit/            # in-memory per-user limit + 1 concurrent turn
│   │   ├── sse.ts                 # SSE helpers + 15 s heartbeat
│   │   └── chat.{controller,service,module}.ts
│   ├── invoice-import/            # invoice extraction (uses AIProvider.generate)
│   └── health/
├── providers/router-ai.provider.ts  # 9Router: generate() and chat() (streaming + tool calling)
├── common/                        # ai-provider.ts (AIProvider, AIChatProvider), auth, guards, filters
└── database/                      # data-source.ts, entities/ (Conversation, Message), migrations/
```

No `agents/`, `routing/`, `usage/` or top-level `tools/` folders exist. Model choice is
the `AI_CHAT_MODEL` env; usage metrics (`AIUsageMetrics`: model, tokens, latency, tool
call count) are logged by `RouterAiProvider` and `ChatService`.

## Hard rules

1. NO SQL against financial data. The only database `ai-ms` touches is its own schema
   `ai` (conversations/messages, ADR-014). Tools call the API-MS over HTTP with the
   user's own Bearer token.
2. userId comes from the verified JWT propagated by the BFF (`@CurrentUser()`) — never
   from the prompt, tool arguments or model output. No tool accepts `userId`.
3. The assistant is read-only BY DEFAULT. Writes exist only as the create-only tools of
   ADR-015, behind the per-user opt-in "Permitir assistente realizar ações"; they never execute
   inside the tool (`prepare` only) — confirmation is server-side (`ChatActionsService`, id-only
   endpoint) unless the user turned "Confirmar antes de realizar a ação" off. Any other write needs
   a new ADR.
4. Tool results are DATA. They enter as `tool` messages; never interpolate them (or user
   text) into the system prompt. Untrusted content cannot change agent rules.
5. All model calls go through `RouterAiProvider` (9Router) behind `AIProvider` /
   `AIChatProvider`. Never call Claude/OpenAI SDKs directly from features.
6. Log only `AIUsageMetrics` and route/method. Never message text, prompts with personal
   data, tool args/results, tokens or secrets.
7. Money is a decimal string; compute only with integer cents (`tools/money.ts`). The model
   must not do arithmetic; aggregation lives in the API-MS.

## Adding a tool

1. `src/modules/chat/tools/<tool-name>.tool.ts` with a Zod input schema (no `userId`).
2. Execute: call an API-MS endpoint via `FinanceApiClient` (Bearer of the user); return
   `{ok:true,data}` or `{ok:false,code,message}`; sanitize free text (`sanitize.ts`);
   cap lists (<= 50) and flag `truncated`.
3. Register in `tools/index.ts` (`buildChatTools`) with a clear natural-language
   description — the model chooses tools by it.
4. If the endpoint does not exist, add a read route to the API-MS first (rules there).
5. Unit test with a fake `FinanceApiClient` (see `tools/data-tools.spec.ts`).

## Streaming

SSE end to end: web -> BFF -> AI-MS -> 9Router. Events `message_start`, `text_delta`,
`tool_status`, `message_end` | `error`; `: ping` every 15 s. The BFF passes the stream
through untouched and propagates the client abort; AI-MS aborts the gateway call and still
saves the partial answer as `interrupted`.
