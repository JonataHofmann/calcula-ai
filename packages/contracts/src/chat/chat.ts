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

// ── Ações do assistente (criar despesa/receita/categoria/conta/cartão) ───────────
/** Ferramentas de escrita do assistente (nome = identificador estável). */
export const assistantActionKindSchema = z.enum([
  'create_transaction',
  'create_category',
  'create_account',
  'create_credit_card',
]);
export type AssistantActionKind = z.infer<typeof assistantActionKindSchema>;

/**
 * pending = aguardando o usuário confirmar; confirmed = executada; cancelled = recusada pelo
 * usuário; failed = tentativa de execução falhou; expired = confirmação não chegou a tempo.
 */
export const assistantActionStatusSchema = z.enum(['pending', 'confirmed', 'cancelled', 'failed', 'expired']);
export type AssistantActionStatus = z.infer<typeof assistantActionStatusSchema>;

/** Ação proposta/executada exibida no chat. Só texto de apresentação — nunca ids nem payload. */
export const assistantActionSchema = z.object({
  id: z.string().uuid(),
  kind: assistantActionKindSchema,
  status: assistantActionStatusSchema,
  /** Ex.: "Criar despesa". */
  title: z.string(),
  /** Pares rótulo/valor já formatados (pt-BR) para o usuário conferir. */
  fields: z.array(z.object({ label: z.string(), value: z.string() })),
  /** Resultado legível (sucesso ou motivo da falha); null enquanto pendente/cancelada. */
  resultMessage: z.string().nullable(),
  createdAt: isoInstant,
});
export type AssistantAction = z.infer<typeof assistantActionSchema>;

export const chatMessageSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  status: messageStatusSchema,
  errorCode: chatErrorCodeSchema.nullable(),
  toolsUsed: z.array(toolUsageSchema),
  /** Ações que o assistente propôs/executou neste turno (vazio na maioria das mensagens). */
  actions: z.array(assistantActionSchema).default([]),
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
  /** Ação proposta (aguardando confirmação) ou já executada, para o card no chat. */
  z.object({ type: z.literal('action_proposal'), action: assistantActionSchema }),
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
  /** "Permitir assistente realizar ações": liga as ferramentas de escrita. Padrão: desligado. */
  actionsEnabled: z.boolean(),
  /** "Confirmar antes de realizar a ação": mostra um resumo e espera o usuário. Padrão: ligado. */
  confirmBeforeAction: z.boolean(),
});
export type AssistantSettings = z.infer<typeof assistantSettingsSchema>;

export const updateAssistantSettingsInputSchema = z
  .object({
    persona: z.string().max(PERSONA_MAX_CHARS, `Máximo de ${PERSONA_MAX_CHARS} caracteres`).optional(),
    model: z.string().min(1).max(100).optional(),
    actionsEnabled: z.boolean().optional(),
    confirmBeforeAction: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.persona !== undefined ||
      v.model !== undefined ||
      v.actionsEnabled !== undefined ||
      v.confirmBeforeAction !== undefined,
    { message: 'Informe ao menos um campo para alterar' },
  );
export type UpdateAssistantSettingsInput = z.infer<typeof updateAssistantSettingsInputSchema>;
