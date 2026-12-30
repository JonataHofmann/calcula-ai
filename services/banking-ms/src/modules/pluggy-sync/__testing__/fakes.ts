import type { Repository } from 'typeorm';
import type {
  PluggyAccount,
  PluggyClient,
  PluggyConnectToken,
  PluggyItem,
  PluggyTransaction,
} from '../../bank-connections/pluggy-client.port';
import { LinkTargetNotFoundError, PluggyInvalidCredentialsError } from '../../bank-connections/errors';
import type {
  CreateSyncedAccountInput,
  CreateSyncedCardInput,
  SyncedBatchInput,
  SyncedBatchResponse,
  SyncedBatchTransactionSnapshot,
  TransactionsImporter,
} from '../../bank-connections/transactions-importer.port';
import { PluggyClientFactory } from '../pluggy-client.factory';

type Row = Record<string, unknown> & { id: string };

interface OperatorLike {
  type?: string;
  value?: unknown;
  child?: OperatorLike;
  _type?: string;
  _value?: unknown;
}

function matchField(actual: unknown, expected: unknown): boolean {
  if (expected !== null && typeof expected === 'object' && !(expected instanceof Date) && !Buffer.isBuffer(expected)) {
    const op = expected as OperatorLike;
    const type = op.type ?? op._type;
    const value = op.value ?? op._value;
    switch (type) {
      case 'isNull':
        return actual === null || actual === undefined;
      case 'lessThan':
        return actual != null && (actual as Date) < (value as Date);
      case 'lessThanOrEqual':
        return actual != null && (actual as Date) <= (value as Date);
      case 'in':
        return (value as unknown[]).includes(actual);
      case 'not':
        return !matchField(actual, op.child ?? value);
      default:
        throw new Error(`fake repo: unsupported operator ${String(type)}`);
    }
  }
  return actual === expected;
}

function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => matchField(row[k], v));
}

interface FindOptions {
  where?: Record<string, unknown>;
  order?: Record<string, 'ASC' | 'DESC'>;
  skip?: number;
  take?: number;
}

/** Id-keyed fake of the TypeORM subset the pluggy-sync services use. */
export function makeRepo<E extends Row>() {
  const store = new Map<string, E>();
  const fake = {
    store,
    create(partial: Partial<E>): E {
      return { ...partial } as E;
    },
    async save(entity: E): Promise<E> {
      store.set(entity.id, { ...entity });
      return entity;
    },
    async delete(where: Record<string, unknown>): Promise<{ affected: number }> {
      let affected = 0;
      for (const [id, row] of store) {
        if (matches(row, where)) {
          store.delete(id);
          affected += 1;
        }
      }
      return { affected };
    },
    async update(where: Record<string, unknown>, partial: Partial<E>): Promise<{ affected: number }> {
      let affected = 0;
      for (const [id, row] of store) {
        if (matches(row, where)) {
          store.set(id, { ...row, ...partial });
          affected += 1;
        }
      }
      return { affected };
    },
    async findOne(options: FindOptions): Promise<E | null> {
      const rows = (await fake.find(options)) as E[];
      return rows[0] ?? null;
    },
    async find(options: FindOptions = {}): Promise<E[]> {
      let rows = [...store.values()].filter((r) => matches(r, options.where)).map((r) => ({ ...r }));
      const order = options.order ? Object.entries(options.order)[0] : undefined;
      if (order) {
        const [field, dir] = order;
        rows = rows.sort((a, b) => {
          const av = a[field] as Date | number | string;
          const bv = b[field] as Date | number | string;
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return dir === 'DESC' ? -cmp : cmp;
        });
      }
      if (options.skip !== undefined || options.take !== undefined) {
        const skip = options.skip ?? 0;
        rows = rows.slice(skip, options.take !== undefined ? skip + options.take : undefined);
      }
      return rows as E[];
    },
    async findAndCount(options: FindOptions = {}): Promise<[E[], number]> {
      const all = await fake.find({ where: options.where, order: options.order });
      const rows = await fake.find(options);
      return [rows, all.length];
    },
  };
  return fake;
}

export function asRepo<E extends Row>(fake: ReturnType<typeof makeRepo<E>>): Repository<E & object> {
  return fake as unknown as Repository<E & object>;
}

/** DataSource whose `transaction` hands the callback a manager resolving entity classes to the given fake repos. */
type EntityClass = abstract new (...args: never[]) => object;
type AnyFakeRepo = ReturnType<typeof makeRepo<Row>>;

export class FakeDataSource {
  transactions = 0;
  constructor(private readonly repos: Array<[EntityClass, unknown]>) {}
  async transaction<T>(work: (manager: { getRepository(entity: EntityClass): unknown }) => Promise<T>): Promise<T> {
    this.transactions += 1;
    const manager = {
      getRepository: (entity: EntityClass) => {
        const found = this.repos.find(([cls]) => cls === entity);
        if (!found) throw new Error(`FakeDataSource: no repo for ${entity.name}`);
        return found[1] as AnyFakeRepo;
      },
    };
    return work(manager);
  }
}

/** Shared seed data of the fake Pluggy API (items, accounts, transactions per account). */
export class PluggyWorld {
  readonly items = new Map<string, PluggyItem>();
  readonly accounts = new Map<string, PluggyAccount[]>();
  readonly transactions = new Map<string, PluggyTransaction[]>();
  /** getItem statuses returned in order after a refresh (last one repeats). */
  readonly statusSequence = new Map<string, PluggyItem['status'][]>();
  readonly refreshCalls: string[] = [];
  readonly listCalls: Array<{ accountId: string; from: Date; to?: Date }> = [];
  failListFor = new Set<string>();
  refreshError: Error | null = null;

  addItem(id: string, institutionName = 'Banco Teste', status: PluggyItem['status'] = 'UPDATED'): this {
    this.items.set(id, { id, status, institutionId: '1', institutionName });
    return this;
  }
}

/** Fake Pluggy: `authenticate` rejects unless credentials are accepted; data comes from a {@link PluggyWorld}. */
export class FakePluggyClient implements PluggyClient {
  constructor(
    private readonly accepted: () => boolean,
    private readonly world: PluggyWorld = new PluggyWorld(),
  ) {}
  authCalls = 0;
  async authenticate(): Promise<void> {
    this.authCalls += 1;
    if (!this.accepted()) throw new PluggyInvalidCredentialsError();
  }
  async createConnectToken(): Promise<PluggyConnectToken> {
    throw new Error('not used');
  }
  async getItem(itemId: string): Promise<PluggyItem> {
    const item = this.world.items.get(itemId);
    if (!item) throw Object.assign(new Error('Pluggy request GET /items failed with status 404'), { status: 404 });
    const seq = this.world.statusSequence.get(itemId);
    if (seq && seq.length > 0) {
      const status = seq.length > 1 ? seq.shift()! : seq[0]!;
      return { ...item, status };
    }
    return { ...item };
  }
  async forceRefreshItem(itemId: string): Promise<PluggyItem> {
    this.world.refreshCalls.push(itemId);
    if (this.world.refreshError) throw this.world.refreshError;
    const item = await this.getItem(itemId);
    return { ...item, status: 'UPDATING' };
  }
  async listAccounts(itemId: string): Promise<PluggyAccount[]> {
    return this.world.accounts.get(itemId) ?? [];
  }
  async listTransactions(accountId: string, from: Date, to?: Date): Promise<PluggyTransaction[]> {
    this.world.listCalls.push({ accountId, from, to });
    if (this.world.failListFor.has(accountId)) throw new Error('Pluggy request failed with status 500');
    return [...(this.world.transactions.get(accountId) ?? [])];
  }
}

/** Factory whose clients accept only `validSecret`. Records every create/invalidate. */
export class FakePluggyClientFactory extends PluggyClientFactory {
  validSecret = 'good-secret';
  readonly world = new PluggyWorld();
  readonly created: Array<{ configId: string; clientId: string; clientSecret: string }> = [];
  readonly invalidated: string[] = [];
  readonly clients: FakePluggyClient[] = [];

  constructor() {
    super('https://fake.pluggy');
  }

  override create(configId: string, clientId: string, clientSecret: string): PluggyClient {
    this.created.push({ configId, clientId, clientSecret });
    const client = new FakePluggyClient(() => clientSecret === this.validSecret, this.world);
    this.clients.push(client);
    return client;
  }

  override invalidate(configId: string): void {
    this.invalidated.push(configId);
  }
}

/** Fake service-to-service importer: records calls; the default batch handler echoes creates/updates/deletes as successes. */
export class FakeTransactionsImporter implements TransactionsImporter {
  readonly createdAccounts: CreateSyncedAccountInput[] = [];
  readonly createdCards: CreateSyncedCardInput[] = [];
  readonly batches: Array<{ input: SyncedBatchInput; idempotencyKey: string }> = [];
  readonly foreignAccounts = new Set<string>();
  readonly foreignCards = new Set<string>();
  batchHandler: (input: SyncedBatchInput) => SyncedBatchResponse | Promise<SyncedBatchResponse> = (input) =>
    defaultBatchResponse(input);

  async importTransaction(): Promise<{ transactionsMsId: string }> {
    throw new Error('not used');
  }
  async updateTransaction(): Promise<void> {
    throw new Error('not used');
  }
  async deleteTransaction(): Promise<void> {
    throw new Error('not used');
  }
  async createSyncedAccount(input: CreateSyncedAccountInput): Promise<{ id: string }> {
    this.createdAccounts.push(input);
    return { id: `api-account-${this.createdAccounts.length}` };
  }
  async createSyncedCard(input: CreateSyncedCardInput): Promise<{ id: string }> {
    this.createdCards.push(input);
    return { id: `api-card-${this.createdCards.length}` };
  }
  async importBatch(input: SyncedBatchInput, idempotencyKey: string): Promise<SyncedBatchResponse> {
    this.batches.push({ input, idempotencyKey });
    return this.batchHandler(input);
  }
  async assertOwnedAccount(_token: string, accountId: string): Promise<void> {
    if (this.foreignAccounts.has(accountId)) throw new LinkTargetNotFoundError('account', accountId);
  }
  async assertOwnedCard(_token: string, cardId: string): Promise<void> {
    if (this.foreignCards.has(cardId)) throw new LinkTargetNotFoundError('card', cardId);
  }
}

export function snapshotOf(
  externalId: string,
  c: { description: string; amount: string; date: string; type: 'expense' | 'income'; accountId?: string | null; creditCardId?: string | null; installmentNumber?: number | null; installmentCount?: number | null },
): SyncedBatchTransactionSnapshot {
  return {
    id: `tx-${externalId}`,
    description: c.description,
    amount: c.amount,
    date: c.date,
    type: c.type,
    categoryId: 'cat-1',
    accountId: c.accountId ?? null,
    creditCardId: c.creditCardId ?? null,
    installmentNumber: c.installmentNumber ?? null,
    installmentCount: c.installmentCount ?? null,
  };
}

export function defaultBatchResponse(input: SyncedBatchInput): SyncedBatchResponse {
  const results: SyncedBatchResponse['results'] = [];
  for (const d of input.deletes) {
    results.push({ op: 'delete', externalId: d.externalId, outcome: 'removed', transaction: snapshotOf(d.externalId, { description: 'GONE', amount: '1.00', date: '2026-12-01', type: 'expense' }) });
  }
  for (const u of input.updates) {
    results.push({ op: 'update', externalId: u.externalId, outcome: 'updated', transaction: snapshotOf(u.externalId, { ...u, type: 'expense' }) });
  }
  for (const c of input.creates) {
    results.push({ op: 'create', externalId: c.externalId, outcome: 'created', transaction: snapshotOf(c.externalId, c) });
  }
  return { results };
}
