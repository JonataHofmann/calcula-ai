# Contratos compartilhados — `@finance/contracts` (`src/chat/chat.ts`)

Zod schemas usados por `web`, `bff` e `ai-ms`. Exportar em `packages/contracts/src/index.ts`.

```ts
// IDs/datas
const isoInstant = z.string().datetime();

export const MESSAGE_MAX_CHARS = 4000;

// ── Entradas ─────────────────────────────────────────────────────────────────
export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1).max(MESSAGE_MAX_CHARS),
  clientMessageId: z.string().uuid(),         // dedup/retry (FR-022)
});

// ── Saídas (JSON) ────────────────────────────────────────────────────────────
export const conversationSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});

export const messageStatusSchema = z.enum(['complete', 'interrupted', 'failed']);
export const toolUsageSchema = z.object({
  name: z.string(), ok: z.boolean(), durationMs: z.number().int().nonnegative(),
});

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  status: messageStatusSchema,
  errorCode: chatErrorCodeSchema.nullable(),
  toolsUsed: z.array(toolUsageSchema),
  createdAt: isoInstant,
});

export const conversationDetailSchema = conversationSummarySchema.extend({
  messages: z.array(chatMessageSchema),       // ordem cronológica
});

// ── Códigos de erro (estáveis; UI mapeia para mensagens em pt-BR) ────────────
export const chatErrorCodeSchema = z.enum([
  'VALIDATION',          // mensagem vazia/longa
  'RATE_LIMITED',        // 429 (retryAfterSeconds)
  'TURN_IN_PROGRESS',    // já existe turno ativo p/ o usuário
  'MODEL_UNAVAILABLE',   // gateway/modelo fora, timeout ou sem suporte a tools
  'DATA_UNAVAILABLE',    // api indisponível ao consultar dados
  'UNAUTHENTICATED',     // token expirado → reautenticar
  'TOOL_LIMIT_REACHED',  // excedeu iterações/tool calls do turno
  'INTERNAL',
]);

// ── Eventos SSE (campo `event:` + `data:` JSON) ──────────────────────────────
export const chatStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message_start'),
             conversationId: z.string().uuid(), userMessageId: z.string().uuid(),
             assistantMessageId: z.string().uuid(), duplicate: z.boolean() }),
  z.object({ type: z.literal('text_delta'), delta: z.string() }),
  z.object({ type: z.literal('tool_status'),                 // "consultando suas transações…"
             tool: z.string(), status: z.enum(['start', 'done', 'error']) }),
  z.object({ type: z.literal('message_end'),
             status: messageStatusSchema, titleUpdate: z.string().nullable() }),
  z.object({ type: z.literal('error'),
             code: chatErrorCodeSchema, message: z.string(),
             retryAfterSeconds: z.number().int().positive().optional() }),
]);
```

## Regras de contrato
- `message_start` é sempre o 1º evento; `message_end` **ou** `error` é sempre o último. `: ping` (comentário SSE) a cada 15 s não é evento tipado.
- `duplicate: true` ⇒ o `clientMessageId` já existia; o servidor **nunca** cria 2ª mensagem do usuário. Se a resposta existente é `complete`: emite um único `text_delta` com o texto salvo e `message_end` (sem chamar o modelo). Se era `failed`/`interrupted`: apaga a resposta antiga e **regenera** (`duplicate:true` ainda é enviado, com o mesmo `assistantMessageId`). Se há turno em andamento: `409 TURN_IN_PROGRESS` antes do stream.
- `assistantMessageId` é pré-gerado no `message_start` e é o id definitivo da linha gravada ao fim do turno.
- `tool_status` expõe apenas o **nome** da tool (rótulo amigável mapeado no web) — nunca args/resultados.
- Nenhum schema contém `userId`; identidade é sempre a do token.
- Dinheiro nunca trafega estruturado neste contrato (aparece só em texto Markdown); contratos de tools/`api` usam `moneyAmountSchema` (string decimal).
