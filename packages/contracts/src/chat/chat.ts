import { z } from 'zod';

/** Limite de caracteres de uma mensagem do usuário (FR-023). */
export const MESSAGE_MAX_CHARS = 4000;

const isoInstant = z.string().datetime();

// ── Códigos de erro (estáveis; a UI mapeia para mensagens em pt-BR) ─────────────
export const chatErrorCodeSchema = z.enum([
  'VALIDATION', // mensagem vazia/longa
  'RATE_LIMITED', // 429 (retryAfterSeconds)
  'TURN_IN_PROGRESS', // já existe turno ativo para o usuário
  'MODEL_UNAVAILABLE', // gateway/modelo fora, timeout ou sem suporte a tools
  'DATA_UNAVAILABLE', // api indisponível ao consultar dados
  'UNAUTHENTICATED', // token expirado → reautenticar
  'TOOL_LIMIT_REACHED', // excedeu iterações/tool calls do turno
  'INTERNAL',
]);
export type ChatErrorCode = z.infer<typeof chatErrorCodeSchema>;

// ── Entradas ────────────────────────────────────────────────────────────────────
export const sendMessageInputSchema = z.object({
  content: z.string().trim().min(1, 'Mensagem é obrigatória').max(MESSAGE_MAX_CHARS),
  /** Gerado no cliente; deduplica reenvios/retries (FR-022). */
  clientMessageId: z.string().uuid(),
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

// ── Saídas (JSON) ───────────────────────────────────────────────────────────────
export const conversationSummarySchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const messageStatusSchema = z.enum(['complete', 'interrupted', 'failed']);
export type MessageStatus = z.infer<typeof messageStatusSchema>;

/** Só nome/resultado/duração — nunca args nem resultados da tool. */
export const toolUsageSchema = z.object({
  name: z.string(),
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative(),
});
export type ToolUsage = z.infer<typeof toolUsageSchema>;

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  status: messageStatusSchema,
  errorCode: chatErrorCodeSchema.nullable(),
  toolsUsed: z.array(toolUsageSchema),
  createdAt: isoInstant,
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const conversationDetailSchema = conversationSummarySchema.extend({
  /** Ordem cronológica. */
  messages: z.array(chatMessageSchema),
});
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

// ── Eventos SSE (campo `event:` + `data:` JSON) ─────────────────────────────────
export const chatStreamEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message_start'),
    conversationId: z.string().uuid(),
    userMessageId: z.string().uuid(),
    /** Pré-gerado: é o id definitivo da linha gravada ao fim do turno. */
    assistantMessageId: z.string().uuid(),
    duplicate: z.boolean(),
  }),
  z.object({ type: z.literal('text_delta'), delta: z.string() }),
  z.object({
    type: z.literal('tool_status'),
    tool: z.string(),
    status: z.enum(['start', 'done', 'error']),
  }),
  z.object({
    type: z.literal('message_end'),
    status: messageStatusSchema,
    titleUpdate: z.string().nullable(),
  }),
  z.object({
    type: z.literal('error'),
    code: chatErrorCodeSchema,
    message: z.string(),
    retryAfterSeconds: z.number().int().positive().optional(),
  }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;

// ── Configurações do assistente (persona editável) ──────────────────────────────
/** Limite de caracteres da persona (instruções de tom/comportamento do usuário). */
export const PERSONA_MAX_CHARS = 4000;

/** Persona efetiva do usuário; `isDefault` = sem personalização salva. */
export const assistantSettingsSchema = z.object({
  persona: z.string(),
  isDefault: z.boolean(),
  /** Texto padrão, usado pela UI para "Restaurar padrão". */
  defaultPersona: z.string(),
  /** Modelo efetivo do chat (o padrão do servidor se não houver escolha). */
  model: z.string(),
  defaultModel: z.string(),
  /** Modelos que o usuário pode escolher (allowlist do servidor). */
  availableModels: z.array(z.string()),
});
export type AssistantSettings = z.infer<typeof assistantSettingsSchema>;

export const updateAssistantSettingsInputSchema = z
  .object({
    persona: z.string().max(PERSONA_MAX_CHARS, `Máximo de ${PERSONA_MAX_CHARS} caracteres`).optional(),
    model: z.string().min(1).max(100).optional(),
  })
  .refine((v) => v.persona !== undefined || v.model !== undefined, {
    message: 'Informe persona ou model',
  });
export type UpdateAssistantSettingsInput = z.infer<typeof updateAssistantSettingsInputSchema>;
