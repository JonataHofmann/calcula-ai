import { z } from 'zod';
import { moneyAmountSchema } from '@finance/contracts';

/**
 * Service-to-service schemas for `POST/PATCH/DELETE /transactions/synced-import*`
 * (banking-ms -> Transactions MS only). Deliberately NOT exported from
 * `@finance/contracts` — these routes never appear in the Transactions MS's
 * public API used by BFF/web (transactions-import-api.md, "Regra transversal").
 */

export const pluggyStatusSchema = z.enum(['pending', 'posted']);

/** userId travels explicitly in the body for patch/delete too — service-account callers have no user JWT (R5). */
export const userIdSchema = z.string().uuid();

export const importSyncedTransactionInput = z.object({
  userId: z.string().uuid(),
  description: z.string().trim().min(1).max(120),
  amount: moneyAmountSchema,
  dueDate: z.string().datetime(),
  type: z.enum(['expense', 'income']),
  /** Omitted when banking-ms has no matching category — defaults to the type's "Outros" system category. */
  categoryId: z.string().uuid().optional(),
  accountId: z.string().uuid().nullable(),
  creditCardId: z.string().uuid().nullable(),
  source: z.literal('synced'),
  externalId: z.string().uuid(),
  pluggyStatus: pluggyStatusSchema,
  installmentNumber: z.number().int().min(1).nullable().optional(),
  installmentCount: z.number().int().min(1).nullable().optional(),
});
export type ImportSyncedTransactionInput = z.infer<typeof importSyncedTransactionInput>;

export const patchSyncedTransactionInput = z
  .object({
    description: z.string().trim().min(1).max(120),
    amount: moneyAmountSchema,
    dueDate: z.string().datetime(),
    pluggyStatus: pluggyStatusSchema,
    installmentNumber: z.number().int().min(1).nullable(),
    installmentCount: z.number().int().min(1).nullable(),
  })
  .partial();
export type PatchSyncedTransactionInput = z.infer<typeof patchSyncedTransactionInput>;

export interface SyncedImportResult {
  id: string;
  source: 'synced';
  externalId: string;
  pluggyStatus: z.infer<typeof pluggyStatusSchema>;
}

// --- batch import (feature 011): POST /transactions/synced-import/batch ---

const positiveMoneySchema = moneyAmountSchema.refine(
  (v) => /^\d+\.\d{2}$/.test(v) && !/^0+\.00$/.test(v),
  { message: 'Amount must be greater than zero' },
);

/** Calendar day `YYYY-MM-DD` (a real date, UTC). */
const calendarDaySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'date must be a valid calendar day');

const installmentFields = {
  installmentNumber: z.number().int().min(1).nullable().optional(),
  installmentCount: z.number().int().min(1).max(999).nullable().optional(),
};

/** installmentNumber/installmentCount travel together, with number <= count. */
function installmentPairIsValid(v: {
  installmentNumber?: number | null;
  installmentCount?: number | null;
}): boolean {
  const n = v.installmentNumber ?? null;
  const t = v.installmentCount ?? null;
  if ((n === null) !== (t === null)) return false;
  return n === null || t === null || n <= t;
}
const INSTALLMENT_PAIR_MESSAGE = 'installmentNumber and installmentCount must be provided together, with number <= count';

export const syncedBatchCreateSchema = z
  .object({
    externalId: z.string().uuid(),
    description: z.string().trim().min(1).max(120),
    amount: positiveMoneySchema,
    date: calendarDaySchema,
    type: z.enum(['expense', 'income']),
    accountId: z.string().uuid().nullable(),
    creditCardId: z.string().uuid().nullable(),
    /** Statement (closing) date of the bill the line belongs to, when the provider reports it: it decides the invoice. */
    billPostDate: calendarDaySchema.nullable().optional(),
    ...installmentFields,
  })
  .refine((v) => (v.accountId === null) !== (v.creditCardId === null), {
    message: 'Exactly one of accountId or creditCardId is required',
    path: ['accountId'],
  })
  .refine(installmentPairIsValid, { message: INSTALLMENT_PAIR_MESSAGE, path: ['installmentNumber'] });
export type SyncedBatchCreate = z.infer<typeof syncedBatchCreateSchema>;

export const syncedBatchUpdateSchema = z
  .object({
    externalId: z.string().uuid(),
    description: z.string().trim().min(1).max(120),
    amount: positiveMoneySchema,
    date: calendarDaySchema,
    billPostDate: calendarDaySchema.nullable().optional(),
    ...installmentFields,
  })
  .refine(installmentPairIsValid, { message: INSTALLMENT_PAIR_MESSAGE, path: ['installmentNumber'] });
export type SyncedBatchUpdate = z.infer<typeof syncedBatchUpdateSchema>;

export const syncedBatchDeleteSchema = z.object({
  externalId: z.string().uuid(),
  /** Explicit user-requested cleanup: also removes a row the user edited (default: skipped_user_edited). */
  force: z.boolean().optional(),
});
export type SyncedBatchDelete = z.infer<typeof syncedBatchDeleteSchema>;

export const importSyncedBatchInput = z.object({
  userId: z.string().uuid(),
  creates: z.array(syncedBatchCreateSchema).max(1000).default([]),
  updates: z.array(syncedBatchUpdateSchema).max(1000).default([]),
  deletes: z.array(syncedBatchDeleteSchema).max(1000).default([]),
});
/** Parsed batch (defaults applied) — what the service receives. */
export type ImportSyncedBatchInput = z.infer<typeof importSyncedBatchInput>;

export type SyncedBatchOutcome =
  | 'created'
  | 'claimed_installment'
  | 'duplicate_external'
  | 'duplicate_equivalent'
  | 'updated'
  | 'removed'
  | 'not_found'
  | 'skipped_user_edited';

/** Snapshot of a persisted row as seen by banking-ms (`date`/`dueDate` are `YYYY-MM-DD`). */
export interface SyncedTransactionSnapshot {
  id: string;
  description: string;
  amount: string;
  /** Transaction date: purchase date for card rows, the transaction day for account rows. */
  date: string;
  dueDate: string;
  type: 'expense' | 'income';
  status: 'pending' | 'paid';
  categoryId: string;
  accountId: string | null;
  creditCardId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
}

export interface SyncedBatchOpResult {
  op: 'create' | 'update' | 'delete';
  externalId: string;
  outcome: SyncedBatchOutcome;
  transaction: SyncedTransactionSnapshot | null;
  matchedTransactionId?: string;
  projectedInstallments?: SyncedTransactionSnapshot[];
  removedInstallmentIds?: string[];
}

export interface SyncedBatchResult {
  results: SyncedBatchOpResult[];
}
