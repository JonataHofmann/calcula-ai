import { z } from 'zod';

/** Intervalos de busca automática permitidos, em horas (FR-004). */
export const pluggySyncIntervalSchema = z.union([
  z.literal(1),
  z.literal(6),
  z.literal(12),
  z.literal(24),
]);
export type PluggySyncInterval = z.infer<typeof pluggySyncIntervalSchema>;

export const pluggySyncConfigStatusSchema = z.enum(['active', 'needs_attention']);
export type PluggySyncConfigStatus = z.infer<typeof pluggySyncConfigStatusSchema>;

/** `clientSecret` é opcional na atualização (omitido = mantém o atual) e nunca é devolvido. */
export const pluggySyncConfigInputSchema = z.object({
  clientId: z.string().trim().min(1).max(128),
  clientSecret: z.string().min(1).max(256).optional(),
  intervalHours: pluggySyncIntervalSchema,
  refreshOnSchedule: z.boolean(),
  enabled: z.boolean(),
});
export type PluggySyncConfigInput = z.infer<typeof pluggySyncConfigInputSchema>;

export const pluggySyncConfigDtoSchema = z.object({
  /** Últimos 4 caracteres do Client ID — o Client Secret nunca é exposto. */
  clientIdHint: z.string(),
  clientSecretSet: z.boolean(),
  intervalHours: pluggySyncIntervalSchema,
  refreshOnSchedule: z.boolean(),
  enabled: z.boolean(),
  status: pluggySyncConfigStatusSchema,
  statusReason: z.string().nullable(),
  nextRunAt: z.string().datetime().nullable(),
  lastRunAt: z.string().datetime().nullable(),
  running: z.boolean(),
});
export type PluggySyncConfigDto = z.infer<typeof pluggySyncConfigDtoSchema>;

export const pluggySyncStatusReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('config'), code: z.string(), message: z.string() }),
  z.object({
    kind: z.literal('item'),
    itemId: z.string().uuid(),
    code: z.string(),
    message: z.string(),
  }),
  z.object({
    kind: z.literal('last_run'),
    runId: z.string().uuid(),
    code: z.string(),
    message: z.string(),
  }),
]);
export type PluggySyncStatusReason = z.infer<typeof pluggySyncStatusReasonSchema>;

export const pluggySyncStatusDtoSchema = z.object({
  configured: z.boolean(),
  needsAttention: z.boolean(),
  reasons: z.array(pluggySyncStatusReasonSchema),
});
export type PluggySyncStatusDto = z.infer<typeof pluggySyncStatusDtoSchema>;
