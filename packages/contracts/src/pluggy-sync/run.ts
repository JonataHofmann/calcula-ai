import { z } from 'zod';
import { moneyAmountSchema } from '../common/money.js';
import { paginationQuerySchema } from '../common/pagination.js';

export const pluggyImportRunTriggerSchema = z.enum(['scheduled', 'manual']);
export type PluggyImportRunTrigger = z.infer<typeof pluggyImportRunTriggerSchema>;

export const pluggyImportRunStatusSchema = z.enum(['running', 'success', 'partial', 'failed']);
export type PluggyImportRunStatus = z.infer<typeof pluggyImportRunStatusSchema>;

export const pluggyImportRunCountsSchema = z.object({
  imported: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  duplicate: z.number().int().nonnegative(),
  error: z.number().int().nonnegative(),
});
export type PluggyImportRunCounts = z.infer<typeof pluggyImportRunCountsSchema>;

export const pluggyImportRunSummaryDtoSchema = z.object({
  id: z.string().uuid(),
  trigger: pluggyImportRunTriggerSchema,
  status: pluggyImportRunStatusSchema,
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  counts: pluggyImportRunCountsSchema,
});
export type PluggyImportRunSummaryDto = z.infer<typeof pluggyImportRunSummaryDtoSchema>;

export const pluggyImportRunItemDtoSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  institutionName: z.string(),
  status: z.enum(['success', 'failed', 'skipped']),
  refreshRequested: z.boolean(),
  refreshOutcome: z.string().nullable(),
  windowFrom: z.string().nullable(),
  windowTo: z.string().nullable(),
  counts: pluggyImportRunCountsSchema,
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  errorDetail: z.string().nullable(),
});
export type PluggyImportRunItemDto = z.infer<typeof pluggyImportRunItemDtoSchema>;

export const pluggyImportRunDetailDtoSchema = pluggyImportRunSummaryDtoSchema.extend({
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  errorDetail: z.string().nullable(),
  items: z.array(pluggyImportRunItemDtoSchema),
});
export type PluggyImportRunDetailDto = z.infer<typeof pluggyImportRunDetailDtoSchema>;

export const pluggyImportRunEntryActionSchema = z.enum([
  'created',
  'updated',
  'removed',
  'duplicate',
  'skipped_user_edited',
  'ignored',
  'error',
]);
export type PluggyImportRunEntryAction = z.infer<typeof pluggyImportRunEntryActionSchema>;

export const pluggyImportRunEntryReasonSchema = z.enum([
  'duplicate_external',
  'duplicate_equivalent',
  'reconciled',
  'claimed_installment',
  'projected_installment',
  'unsupported_currency',
  'invalid_amount',
  'invoice_payment',
  'skipped_user_edited',
  'not_found',
]);
export type PluggyImportRunEntryReason = z.infer<typeof pluggyImportRunEntryReasonSchema>;

export const pluggyImportRunEntryDtoSchema = z.object({
  id: z.string().uuid(),
  action: pluggyImportRunEntryActionSchema,
  transactionId: z.string().uuid().nullable(),
  description: z.string(),
  amount: moneyAmountSchema,
  date: z.string(),
  type: z.enum(['expense', 'income']),
  categoryId: z.string().uuid().nullable(),
  accountId: z.string().uuid().nullable(),
  creditCardId: z.string().uuid().nullable(),
  installmentNumber: z.number().int().nullable(),
  installmentCount: z.number().int().nullable(),
  reason: pluggyImportRunEntryReasonSchema.nullable(),
});
export type PluggyImportRunEntryDto = z.infer<typeof pluggyImportRunEntryDtoSchema>;

export const pluggyImportRunsQuerySchema = paginationQuerySchema;
export type PluggyImportRunsQuery = z.infer<typeof pluggyImportRunsQuerySchema>;

export const pluggyImportRunEntriesQuerySchema = paginationQuerySchema.extend({
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  action: pluggyImportRunEntryActionSchema.optional(),
});
export type PluggyImportRunEntriesQuery = z.infer<typeof pluggyImportRunEntriesQuerySchema>;

export const pluggyStartRunResponseSchema = z.object({ runId: z.string().uuid() });
export type PluggyStartRunResponse = z.infer<typeof pluggyStartRunResponseSchema>;

/** `DELETE /pluggy-sync/imported-data`: what the "limpar dados do Pluggy" cleanup did. */
export const pluggyClearDataResultSchema = z.object({
  /** Transactions removed from the app. */
  removedCount: z.number().int().min(0),
  /** Tracked transactions that no longer existed in the app (already deleted). */
  alreadyGoneCount: z.number().int().min(0),
});
export type PluggyClearDataResultDto = z.infer<typeof pluggyClearDataResultSchema>;

/** JSON exactly as received from Pluggy for one item of a run (kept 14 days). `GET /pluggy-sync/runs/:id/items/:runItemId/payload`. */
export const pluggyRunItemPayloadSchema = z.object({
  runItemId: z.string().uuid(),
  runId: z.string().uuid(),
  receivedAt: z.string().datetime(),
  accounts: z.array(
    z.object({
      pluggyAccountId: z.string(),
      type: z.enum(['BANK', 'CREDIT']),
      name: z.string(),
      windowFrom: z.string(),
      windowTo: z.string(),
      /** Technical reason when reading this account failed (transactions is empty then). */
      error: z.string().nullable(),
      /** Raw transaction objects of `GET /v2/transactions`. */
      transactions: z.array(z.unknown()),
    }),
  ),
});
export type PluggyRunItemPayloadDto = z.infer<typeof pluggyRunItemPayloadSchema>;
