export const TRANSACTIONS_IMPORTER = Symbol('TRANSACTIONS_IMPORTER');

export type ImportedTransactionType = 'expense' | 'income';

export interface ImportTransactionInput {
  userId: string;
  pluggyTransactionId: string;
  description: string;
  amount: string;
  dueDate: Date;
  type: ImportedTransactionType;
  accountId: string | null;
  creditCardId: string | null;
  installmentNumber?: number | null;
  installmentCount?: number | null;
  pluggyStatus: 'pending' | 'posted';
}

export interface UpdateTransactionInput {
  userId: string;
  pluggyTransactionId: string;
  description?: string;
  amount?: string;
  dueDate?: Date;
  pluggyStatus?: 'pending' | 'posted';
  installmentNumber?: number | null;
  installmentCount?: number | null;
}

export interface CreateSyncedAccountInput {
  userId: string;
  pluggyAccountId: string;
  name: string;
  bankId: string;
  icon: string;
  color: string;
}

export interface CreateSyncedCardInput {
  userId: string;
  pluggyAccountId: string;
  name: string;
  lastDigits: string;
  dueDay: number;
  closingDay: number;
  limit: string;
  brandId: string;
}

export interface SyncedBatchCreate {
  externalId: string;
  description: string;
  amount: string;
  /** YYYY-MM-DD */
  date: string;
  type: ImportedTransactionType;
  accountId: string | null;
  creditCardId: string | null;
  /** Statement date of the bill (card lines): decides the invoice, regardless of the card's configured closing day. */
  billPostDate?: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
}

export interface SyncedBatchUpdate {
  externalId: string;
  description: string;
  amount: string;
  date: string;
  billPostDate?: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
}

export interface SyncedBatchDelete {
  externalId: string;
  /** Explicit cleanup: also removes a transaction the user edited. */
  force?: boolean;
}

export interface SyncedBatchInput {
  userId: string;
  creates: SyncedBatchCreate[];
  updates: SyncedBatchUpdate[];
  deletes: SyncedBatchDelete[];
}

export type SyncedBatchOutcome =
  | 'created'
  | 'claimed_installment'
  | 'duplicate_external'
  | 'duplicate_equivalent'
  | 'updated'
  | 'removed'
  | 'not_found'
  | 'skipped_user_edited';

/** Snapshot of a transaction as stored by the API-MS (for the import log). */
export interface SyncedBatchTransactionSnapshot {
  id: string;
  description: string;
  amount: string;
  date: string;
  type: ImportedTransactionType;
  categoryId: string | null;
  accountId: string | null;
  creditCardId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  dueDate?: string;
}

export interface SyncedBatchResult {
  op: 'create' | 'update' | 'delete';
  externalId: string;
  outcome: SyncedBatchOutcome;
  transaction: SyncedBatchTransactionSnapshot | null;
  matchedTransactionId?: string;
  projectedInstallments?: SyncedBatchTransactionSnapshot[];
  removedInstallmentIds?: string[];
}

export interface SyncedBatchResponse {
  results: SyncedBatchResult[];
}

/**
 * Service-to-service client for services/api's transactions-import-api contract,
 * plus the synced-create routes used to materialize a real Account/CreditCard from a Pluggy sync.
 * Never bare `status` — `pluggyStatus` avoids colliding with the domestic TransactionStatus enum.
 */
export interface TransactionsImporter {
  importTransaction(input: ImportTransactionInput): Promise<{ transactionsMsId: string }>;
  updateTransaction(input: UpdateTransactionInput): Promise<void>;
  deleteTransaction(userId: string, pluggyTransactionId: string): Promise<void>;
  createSyncedAccount(input: CreateSyncedAccountInput): Promise<{ id: string }>;
  createSyncedCard(input: CreateSyncedCardInput): Promise<{ id: string }>;
  /** One atomic batch per item (deletes → updates → creates, applied by the API-MS). */
  importBatch(input: SyncedBatchInput, idempotencyKey: string): Promise<SyncedBatchResponse>;
  /** Uses the USER's token: 404 (not yours / missing) -> LinkTargetNotFoundError. */
  assertOwnedAccount(userToken: string, accountId: string): Promise<void>;
  assertOwnedCard(userToken: string, cardId: string): Promise<void>;
}
