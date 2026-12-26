# ADR-014: Family Finance Chat (read-only assistant in AI-MS)

## Context

Feature 010 adds a conversational assistant that answers questions about the
user's own finances (spending by category/month/account/card, card invoices and
installments, account positions) and gives educational advice. ADR-004 already
places agent, prompts, tools, conversations and streaming in `services/ai-ms`;
ADR-008 puts all LLM traffic behind 9Router. Until now `ai-ms` only did invoice
extraction (`generate()`, JSON in text) and was stateless; the feature
`009-whatsapp` also assumes an `ai-ms` that is stateless and DB-free.

## Problem

How to host conversations, tool calling and streaming in `ai-ms` without
breaking the project's hard rules (AI never touches financial tables, `userId`
only from the JWT, tool results are data, money never as float), and without
over-engineering a v1.

## Decision

1. **Own database for `ai-ms`, schema `ai`, conversations only.** Same
   PostgreSQL instance, TypeORM, migrations in
   `services/ai-ms/src/database/migrations` (run on boot, `synchronize: false`).
   Only `ai.conversations` and `ai.messages` (text, status, tool name/ok/duration,
   token counts). No financial table is read, copied or granted. Every query
   filters by `user_id` (Keycloak `sub`); another user's id answers 404, admin
   tokens included. This is a **deliberate exception** to the "ai-ms stateless /
   DB-free" assumption of 009-whatsapp, which only interprets messages.
2. **Native tool calling via 9Router, with a JSON-in-text fallback.** The model
   (`AI_CHAT_MODEL`) receives `tools` in the OpenAI-compatible format; arguments
   are validated with Zod. If the model/gateway does not support tools, the
   fallback is the same protocol used by invoice extraction (`{"tool","args"}`
   validated by Zod, one corrective retry) behind the same `chat()` interface;
   failure of capability maps to `MODEL_UNAVAILABLE`. The spike that proves
   `tools` + `stream:true` against the real gateway (T006,
   `services/ai-ms/scripts/spike-router-tools.mjs`) is **pending**: the local
   9Router was down on 2026-12-26. `RouterAiProvider.chat()` is covered only with a
   mocked `fetch` until then.
3. **Read-only assistant in v1.** All tools only read. Write operations
   (create transaction/budget/goal) are out of scope; the assistant points the
   user to the app screens. When writes arrive they need a new ADR and the
   explicit-confirmation flow required by AGENTS.md.
4. **SSE end to end with heartbeat.** `POST /chat/conversations/:id/messages`
   answers `text/event-stream` (`message_start`, `text_delta`, `tool_status`,
   `message_end` | `error`); `: ping` every 15 s. The BFF pipes the bytes
   untouched and propagates the client `AbortSignal` to `ai-ms`, which aborts the
   gateway call. A client disconnect still persists the assistant message as
   `interrupted` with the partial text.
5. **Aggregation in `api`, not in `ai-ms`.** Three read routes are added to the
   API-MS: `GET /transactions/summary`, `GET /cards/overview`,
   `GET /accounts/overview`. They reuse the listing's due-date window and
   `toCents/fromCents`, so numbers match the screens (SC-001). The model never
   does arithmetic; `ai-ms` calls them with the user's own Bearer token (the `api`
   remains the only boundary that scopes by user).
6. **`AIChatProvider` separate from `AIProvider`.** Chat needs streaming events
   (`text_delta`, `tool_call`, `usage`, `done`), tool specs and `AbortSignal`.
   A new interface (`chat(input): AsyncIterable<AIChatEvent>`) is implemented by
   `RouterAiProvider` next to `generate()`, leaving the invoice extraction
   contract untouched.
7. **In-memory rate limit.** Per-user sliding window (default 20 messages / 5 min,
   `CHAT_RATE_LIMIT_MAX`, `CHAT_RATE_LIMIT_WINDOW_SEC`) plus one concurrent turn
   per user, in process memory. Limitation: valid for a **single `ai-ms`
   instance**; a restart resets counters; scaling horizontally requires a shared
   store (Redis) first.

## Alternatives

- **Conversations in `api`**: couples LLM-chat lifecycle to the financial
  monolith and gives the AI path write access to a financial database; rejected.
- **Stateless `ai-ms` with history kept by the client**: loses history across
  devices and complicates dedup/retry (FR-022); rejected.
- **JSON-in-text as the primary protocol**: fragile for multi-step loops and
  streaming; kept only as fallback.
- **Vercel AI SDK**: extra dependency that bypasses the 9Router/provider layer
  (ADR-008); rejected.
- **Summing transactions inside `ai-ms`** from `GET /transactions`: duplicates
  financial rules and floods the model context; rejected. Raw lines remain
  available via a capped `list_transactions` tool (max 50).
- **Service-account + `userId` header for tool calls** (as banking-ms): reopens
  "trusting a userId"; rejected in favor of forwarding the user's JWT.
- **Redis rate limit now**: new infra without need at current scale.
- **NDJSON or WebSocket instead of SSE**: diverges from `docs/agents/ai.md`;
  WebSocket adds complexity.

## Consequences

- `ai-ms` now needs `DATABASE_URL`, `API_URL` and `AI_CHAT_MODEL`, depends on
  PostgreSQL and the `api` at runtime, and runs its migration at boot.
- Isolation is enforced twice: `ai-ms` filters conversations by JWT `sub`; the
  `api` scopes every tool read by the same token.
- A read-only v1 limits prompt-injection blast radius to the user's own data.
- Tool results are never persisted (only name/ok/duration), so no financial data
  is duplicated into the `ai` schema.
- The summary route is self-contained and must be reconciled with
  `TransactionsService.summarize` from 009-whatsapp when that branch merges.
- Streaming through the Next.js `/bff` rewrite is not yet verified end to end;
  if chunks are buffered, set `compress: false` in the web app.
- Rate limiting is not horizontally safe (see item 7); the T006 spike must run
  before the feature is considered validated.
