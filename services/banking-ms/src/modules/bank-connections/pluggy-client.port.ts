export const PLUGGY_CLIENT = Symbol('PLUGGY_CLIENT');

export type PluggyItemStatus =
  | 'UPDATING'
  | 'LOGIN_ERROR'
  | 'OUTDATED'
  | 'UPDATED'
  | 'WAITING_USER_INPUT'
  | 'ERROR';

export interface PluggyConnectToken {
  connectToken: string;
  expiresAt: Date;
}

export interface PluggyItem {
  id: string;
  status: PluggyItemStatus;
  institutionId: string;
  institutionName: string;
}

export interface PluggyCreditData {
  brand: string | null;
  creditLimit: number | null;
  availableCreditLimit: number | null;
  balanceCloseDate: string | null;
  balanceDueDate: string | null;
}

export interface PluggyAccount {
  id: string;
  itemId: string;
  type: 'BANK' | 'CREDIT';
  name: string;
  number: string | null;
  balance: number;
  currencyCode: string;
  creditData: PluggyCreditData | null;
}

export interface PluggyCreditCardMetadata {
  installmentNumber: number | null;
  totalInstallments: number | null;
  /** Statement (closing) date of the bill this line belongs to, `YYYY-MM-DD`, when Pluggy reports it. */
  billPostDate?: string | null;
}

export interface PluggyTransaction {
  id: string;
  accountId: string;
  description: string;
  amount: number;
  date: string;
  type: 'CREDIT' | 'DEBIT';
  status: 'PENDING' | 'POSTED';
  creditCardMetadata: PluggyCreditCardMetadata | null;
  /** Pluggy's own category label (e.g. "Credit card payment"), when reported. */
  category?: string | null;
  /** The transaction object exactly as Pluggy returned it (kept in the import log). */
  raw?: unknown;
}

/** Thin authenticated client over the Pluggy REST API (docs.pluggy.ai). */
export interface PluggyClient {
  createConnectToken(input: { itemId?: string }): Promise<PluggyConnectToken>;
  getItem(itemId: string): Promise<PluggyItem>;
  forceRefreshItem(itemId: string): Promise<PluggyItem>;
  listAccounts(itemId: string): Promise<PluggyAccount[]>;
  /** Validates the credentials against POST /auth. Throws PluggyInvalidCredentialsError on 401/403. */
  authenticate(): Promise<void>;
  /**
   * With `to`: paged `/transactions` (pageSize 500, until totalPages), `from`/`to` as YYYY-MM-DD.
   * Without `to`: legacy cursor-based `/v2/transactions` used by the bank-connections sync.
   */
  listTransactions(accountId: string, from: Date, to?: Date): Promise<PluggyTransaction[]>;
}
