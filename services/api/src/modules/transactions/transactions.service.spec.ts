import { randomUUID } from 'node:crypto';
import type { CreateTransactionInput, ListTransactionsQuery } from '@finance/contracts';
import { TransactionsService } from './transactions.service';
import {
  AlreadyPaidError,
  InvalidTransactionError,
  NotPaidError,
  ReferenceNotFoundError,
  SyncedImportConflictError,
  TransactionNotFoundError,
} from './transactions.types';
import { toCents } from './recurrence';
import type { TransactionEntity } from './entities/transaction.entity';
import type {
  ImportSyncedBatchInput,
  ImportSyncedTransactionInput,
  SyncedBatchCreate,
} from './import-synced-transaction.schemas';
import { invoiceDueDateForPurchase } from './billing-cycle';
import {
  accountRow,
  cardRow,
  categoryRow,
  makeFakeAccountRepo,
  makeFakeProjectionEstimateRepo,
  makeFakeCategoryRepo,
  makeFakeCreditCardRepo,
  makeFakeTransactionRepo,
  linkFakeRepos,
  transactionEntity,
  USER_A,
  USER_B,
  type FakeTransactionRepo,
} from './__testing__/in-memory-repositories';

/**
 * Unit specs for {@link TransactionsService} — the 10 folded use-cases, reference
 * validation, and forecast projection — exercised against user-scoped in-memory
 * repository fakes (direct instantiation, no Nest TestingModule; per repo convention).
 * The service returns {@link Transaction} aggregates; persistence rows are read back
 * through the transaction repo fake's `store`/`find`.
 */

const CAT_EXPENSE = 'cat-expense';
const CAT_INCOME = 'cat-income';
const ACC = 'acc-1';
const CARD = 'card-1';

/** Service wired to the default fixtures: one expense + income category, an account owned by A and B, a card owned by A. */
function setup() {
  const txRepo = makeFakeTransactionRepo();
  const categoryRepo = makeFakeCategoryRepo([
    categoryRow({ id: CAT_EXPENSE, type: 'expense' }),
    categoryRow({ id: CAT_INCOME, type: 'income' }),
  ]);
  const accountRepo = makeFakeAccountRepo([accountRow(ACC, USER_A), accountRow(ACC, USER_B)]);
  const creditCardRepo = makeFakeCreditCardRepo([cardRow(CARD, USER_A)]);
  const service = new TransactionsService(
    txRepo,
    categoryRepo,
    accountRepo,
    creditCardRepo,
    makeFakeProjectionEstimateRepo(),
  );
  return { service, txRepo };
}

/** Group rows sorted by dueDate (entities read straight from the store). */
async function group(txRepo: FakeTransactionRepo, groupId: string): Promise<TransactionEntity[]> {
  return txRepo.find({ where: { groupId, userId: USER_A }, order: { dueDate: 'ASC' } });
}

// --- create ----------------------------------------------------------------------------------

describe('TransactionsService.create (single)', () => {
  const singleExpense = {
    recurrence: 'single',
    type: 'expense',
    description: 'Mercado',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '100.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('creates one row owned by the caller with a null groupId', async () => {
    const { service, txRepo } = setup();
    const [t] = await service.create(USER_A, singleExpense);
    expect(t.userId).toBe(USER_A);
    expect(t.recurrence).toBe('single');
    expect(t.groupId).toBeNull();
    expect(t.status).toBe('pending');
    expect(txRepo.store.size).toBe(1);
  });

  it('accepts an expense paid by card', async () => {
    const { service } = setup();
    const [t] = await service.create(USER_A, {
      ...singleExpense,
      accountId: undefined,
      creditCardId: CARD,
    } as CreateTransactionInput);
    expect(t.creditCardId).toBe(CARD);
    expect(t.accountId).toBeNull();
  });

  it('404s when the category does not belong to the user', async () => {
    const { service } = setup();
    await expect(
      service.create(USER_A, { ...singleExpense, categoryId: 'ghost' } as CreateTransactionInput),
    ).rejects.toBeInstanceOf(ReferenceNotFoundError);
  });

  it('rejects a category whose type mismatches the transaction type', async () => {
    const { service } = setup();
    await expect(
      service.create(USER_A, { ...singleExpense, categoryId: CAT_INCOME } as CreateTransactionInput),
    ).rejects.toBeInstanceOf(InvalidTransactionError);
  });

  it('404s when the account belongs to another user', async () => {
    const { service } = setup();
    await expect(
      service.create(USER_A, {
        ...singleExpense,
        accountId: 'someone-elses',
      } as CreateTransactionInput),
    ).rejects.toBeInstanceOf(ReferenceNotFoundError);
  });

  it('creates an already-effectuated row at the given effective date', async () => {
    const { service } = setup();
    const [t] = await service.create(USER_A, {
      ...singleExpense,
      paid: true,
      effectiveDate: '2026-01-08T00:00:00.000Z',
    } as CreateTransactionInput);
    expect(t.status).toBe('paid');
    expect(t.effectiveDate?.toISOString()).toBe('2026-01-08T00:00:00.000Z');
    expect(t.effectiveAmount).toBe('100.00');
  });

  it('defaults the effective date to the due date when paid without one', async () => {
    const { service } = setup();
    const [t] = await service.create(USER_A, {
      ...singleExpense,
      paid: true,
    } as CreateTransactionInput);
    expect(t.status).toBe('paid');
    expect(t.effectiveDate?.toISOString()).toBe(singleExpense.dueDate);
  });
});

describe('TransactionsService.create (fixed)', () => {
  const fixed = {
    recurrence: 'fixed',
    type: 'expense',
    description: 'Aluguel',
    dueDate: '2026-01-05T00:00:00.000Z',
    amount: '1500.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  };

  it('creates one row carrying a groupId so future occurrences can join', async () => {
    const { service, txRepo } = setup();
    const [t] = await service.create(USER_A, fixed as CreateTransactionInput);
    expect(txRepo.store.size).toBe(1);
    expect(t.recurrence).toBe('fixed');
    expect(t.groupId).not.toBeNull();
    expect(t.endDate).toBeNull();
  });

  it('keeps an optional end date on the fixed occurrence', async () => {
    const { service } = setup();
    const [t] = await service.create(USER_A, {
      ...fixed,
      endDate: '2026-12-05T00:00:00.000Z',
    } as CreateTransactionInput);
    expect(t.endDate?.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });
});

describe('TransactionsService.create (installment)', () => {
  const base = {
    recurrence: 'installment',
    type: 'expense',
    description: 'Notebook',
    dueDate: '2026-01-15T00:00:00.000Z',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  };

  it('creates N rows sharing a groupId with 1-based numbering and monthly due dates', async () => {
    const { service } = setup();
    const rows = await service.create(USER_A, {
      ...base,
      installmentCount: 3,
      amount: '100.00',
    } as CreateTransactionInput);

    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
    expect(rows.map((r) => r.installmentNumber)).toEqual([1, 2, 3]);
    expect(rows.every((r) => r.installmentCount === 3)).toBe(true);
    expect(rows.map((r) => r.dueDate.toISOString())).toEqual([
      '2026-01-15T00:00:00.000Z',
      '2026-02-15T00:00:00.000Z',
      '2026-03-15T00:00:00.000Z',
    ]);
  });

  it('splits a total amount so the parcels sum back to the total', async () => {
    const { service } = setup();
    const rows = await service.create(USER_A, {
      ...base,
      installmentCount: 3,
      totalAmount: '100.00',
    } as CreateTransactionInput);

    const sum = rows.reduce((acc, r) => acc + toCents(r.amount), 0);
    expect(sum).toBe(toCents('100.00'));
    expect(rows.map((r) => r.amount)).toEqual(['33.33', '33.33', '33.34']);
  });
});

// --- get / list / overdue --------------------------------------------------------------------

describe('TransactionsService.get', () => {
  const single = {
    recurrence: 'single',
    type: 'expense',
    description: 'Item',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '10.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('returns the caller-owned transaction', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    const found = await service.get(USER_A, created.id);
    expect(found.id).toBe(created.id);
  });

  it('404s when the transaction belongs to another user', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await expect(service.get(USER_B, created.id)).rejects.toBeInstanceOf(TransactionNotFoundError);
  });
});

describe('TransactionsService.list', () => {
  function single(dueDate: string, over: Partial<CreateTransactionInput> = {}): CreateTransactionInput {
    return {
      recurrence: 'single',
      type: 'expense',
      description: 'Item',
      dueDate,
      amount: '10.00',
      categoryId: CAT_EXPENSE,
      accountId: ACC,
      ...over,
    } as CreateTransactionInput;
  }

  const janQuery: ListTransactionsQuery = {
    dueFrom: '2026-01-01T00:00:00.000Z',
    dueTo: '2026-02-01T00:00:00.000Z',
    sort: 'dueDate',
    order: 'asc',
  };

  it('returns only rows whose dueDate is within the month window', async () => {
    const { service } = setup();
    await service.create(USER_A, single('2026-01-15T00:00:00.000Z'));
    await service.create(USER_A, single('2026-02-03T00:00:00.000Z'));
    const rows = await service.list(USER_A, janQuery);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dueDate.toISOString()).toBe('2026-01-15T00:00:00.000Z');
  });

  it('isolates rows by user', async () => {
    const { service } = setup();
    await service.create(USER_A, single('2026-01-10T00:00:00.000Z'));
    await service.create(USER_B, single('2026-01-11T00:00:00.000Z'));
    const rows = await service.list(USER_A, janQuery);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(USER_A);
  });

  it('filtering by a parent category also lists its subcategories transactions', async () => {
    const PARENT = 'cat-parent';
    const CHILD = 'cat-child';
    const OTHER = 'cat-other';
    const txRepo = makeFakeTransactionRepo();
    const categoryRepo = makeFakeCategoryRepo([
      categoryRow({ id: PARENT, type: 'expense', ownerId: USER_A }),
      categoryRow({ id: CHILD, type: 'expense', ownerId: USER_A, parentId: PARENT }),
      categoryRow({ id: OTHER, type: 'expense', ownerId: USER_A }),
    ]);
    const service = new TransactionsService(
      txRepo,
      categoryRepo,
      makeFakeAccountRepo([accountRow(ACC, USER_A)]),
      makeFakeCreditCardRepo([cardRow(CARD, USER_A)]),
      makeFakeProjectionEstimateRepo(),
    );
    await service.create(USER_A, single('2026-01-05T00:00:00.000Z', { categoryId: PARENT }));
    await service.create(USER_A, single('2026-01-06T00:00:00.000Z', { categoryId: CHILD }));
    await service.create(USER_A, single('2026-01-07T00:00:00.000Z', { categoryId: OTHER }));

    const parentFilter = await service.list(USER_A, { ...janQuery, categoryId: PARENT });
    expect(parentFilter.map((t) => t.categoryId).sort()).toEqual([CHILD, PARENT]);

    // A leaf selection stays exact — it has no children to include.
    const childFilter = await service.list(USER_A, { ...janQuery, categoryId: CHILD });
    expect(childFilter.map((t) => t.categoryId)).toEqual([CHILD]);
  });

  it('does not duplicate a fixed occurrence when overlapping windows materialize it concurrently', async () => {
    const { service, txRepo } = setup();
    const [created] = await service.create(USER_A, {
      recurrence: 'fixed',
      type: 'expense',
      description: 'Aluguel',
      dueDate: '2026-01-05T00:00:00.000Z',
      amount: '1500.00',
      categoryId: CAT_EXPENSE,
      accountId: ACC,
    } as CreateTransactionInput);

    const febQuery: ListTransactionsQuery = {
      dueFrom: '2026-02-01T00:00:00.000Z',
      dueTo: '2026-03-01T00:00:00.000Z',
      sort: 'dueDate',
      order: 'asc',
    };
    // Two list calls hitting the same next month in parallel (dashboard + transactions view).
    await Promise.all([service.list(USER_A, febQuery), service.list(USER_A, febQuery)]);

    const rows = await group(txRepo, created.groupId as string);
    const feb = rows.filter((r) => r.dueDate.toISOString() === '2026-02-05T00:00:00.000Z');
    expect(feb).toHaveLength(1);
  });
});

describe('TransactionsService.listOverdue', () => {
  function single(due: string): CreateTransactionInput {
    return {
      recurrence: 'single',
      type: 'expense',
      description: 'Conta',
      dueDate: due,
      amount: '100.00',
      categoryId: CAT_EXPENSE,
      accountId: ACC,
    } as CreateTransactionInput;
  }

  // Start of the current month, per the frontend's timezone computation.
  const BEFORE = '2026-02-01T00:00:00.000Z';

  it('returns pending occurrences due before the boundary, scoped to the user', async () => {
    const { service } = setup();
    await service.create(USER_A, single('2026-01-10T00:00:00.000Z')); // overdue
    await service.create(USER_A, single('2026-02-15T00:00:00.000Z')); // current month, not overdue
    await service.create(USER_B, single('2026-01-05T00:00:00.000Z')); // other user

    const rows = await service.listOverdue(USER_A, { before: BEFORE });
    expect(rows).toHaveLength(1);
    expect(rows[0].dueDate.toISOString()).toBe('2026-01-10T00:00:00.000Z');
  });

  it('excludes already-paid past occurrences', async () => {
    const { service } = setup();
    const [paid] = await service.create(USER_A, single('2026-01-10T00:00:00.000Z'));
    await service.effectuate(USER_A, paid.id, {});

    expect(await service.listOverdue(USER_A, { before: BEFORE })).toHaveLength(0);
  });
});

// --- effectuate / undo -----------------------------------------------------------------------

describe('TransactionsService.effectuate (single)', () => {
  const single = {
    recurrence: 'single',
    type: 'expense',
    description: 'Aluguel',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '1200.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('marks pending -> paid and preserves the amount when none is given', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    const { transaction, next } = await service.effectuate(USER_A, created.id, {});
    expect(transaction.status).toBe('paid');
    expect(transaction.effectiveAmount).toBe('1200.00');
    expect(transaction.effectiveDate).toBeInstanceOf(Date);
    expect(next).toBeNull();
  });

  it('honors an explicit effective date and amount', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    const { transaction } = await service.effectuate(USER_A, created.id, {
      date: '2026-01-15T00:00:00.000Z',
      amount: '1150.00',
    });
    expect(transaction.effectiveAmount).toBe('1150.00');
    expect(transaction.effectiveDate?.toISOString()).toBe('2026-01-15T00:00:00.000Z');
  });

  it('blocks effectuating an already-paid transaction', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await service.effectuate(USER_A, created.id, {});
    await expect(service.effectuate(USER_A, created.id, {})).rejects.toBeInstanceOf(AlreadyPaidError);
  });

  it('404s when the transaction belongs to another user', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await expect(service.effectuate(USER_B, created.id, {})).rejects.toBeInstanceOf(
      TransactionNotFoundError,
    );
  });
});

describe('TransactionsService.effectuate (fixed)', () => {
  const fixed = {
    recurrence: 'fixed',
    type: 'expense',
    description: 'Aluguel',
    dueDate: '2026-01-05T00:00:00.000Z',
    amount: '1500.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  };

  it('materializes the next monthly pending occurrence in the same group', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, fixed as CreateTransactionInput);
    const { transaction, next } = await service.effectuate(USER_A, created.id, {});
    expect(transaction.status).toBe('paid');
    expect(next).not.toBeNull();
    expect(next?.status).toBe('pending');
    expect(next?.groupId).toBe(created.groupId);
    expect(next?.dueDate.toISOString()).toBe('2026-02-05T00:00:00.000Z');
  });

  it('does not generate a next occurrence past the end date', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, {
      ...fixed,
      endDate: '2026-01-20T00:00:00.000Z',
    } as CreateTransactionInput);
    const { next } = await service.effectuate(USER_A, created.id, {});
    expect(next).toBeNull();
  });
});

describe('TransactionsService.undoEffectuate', () => {
  const single = {
    recurrence: 'single',
    type: 'expense',
    description: 'Aluguel',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '1200.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('marks paid -> pending, clearing effective date/amount', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await service.effectuate(USER_A, created.id, { amount: '1150.00' });
    const transaction = await service.undoEffectuate(USER_A, created.id);
    expect(transaction.status).toBe('pending');
    expect(transaction.effectiveDate).toBeNull();
    expect(transaction.effectiveAmount).toBeNull();
  });

  it('blocks undoing a still-pending transaction', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await expect(service.undoEffectuate(USER_A, created.id)).rejects.toBeInstanceOf(NotPaidError);
  });

  it('404s when the transaction belongs to another user', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await service.effectuate(USER_A, created.id, {});
    await expect(service.undoEffectuate(USER_B, created.id)).rejects.toBeInstanceOf(
      TransactionNotFoundError,
    );
  });
});

// --- update ----------------------------------------------------------------------------------

describe('TransactionsService.update (single)', () => {
  const single = {
    recurrence: 'single',
    type: 'expense',
    description: 'Item',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '10.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('applies editable fields to the single occurrence', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    const [updated] = await service.update(USER_A, created.id, {
      description: 'Novo nome',
      amount: '25.00',
    });
    expect(updated.description).toBe('Novo nome');
    expect(updated.amount).toBe('25.00');
  });

  it('404s when the transaction belongs to another user', async () => {
    const { service } = setup();
    const [created] = await service.create(USER_A, single);
    await expect(service.update(USER_B, created.id, { description: 'x' })).rejects.toBeInstanceOf(
      TransactionNotFoundError,
    );
  });
});

describe('TransactionsService.update (group scope)', () => {
  const installment = {
    recurrence: 'installment',
    type: 'expense',
    description: 'Curso',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '100.00',
    installmentCount: 4,
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  };

  it("scope 'one' touches only the target occurrence", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.update(USER_A, rows[1].id, { description: 'Curso B' }, 'one');

    const g = await group(txRepo, rows[0].groupId as string);
    expect(g.map((t) => t.description)).toEqual(['Curso', 'Curso B', 'Curso', 'Curso']);
  });

  it("scope 'future' touches the target and every later occurrence", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.update(USER_A, rows[1].id, { description: 'Novo' }, 'future');

    const g = await group(txRepo, rows[0].groupId as string);
    expect(g.map((t) => t.description)).toEqual(['Curso', 'Novo', 'Novo', 'Novo']);
  });

  it("scope 'all' touches every occurrence, including already-paid ones, preserving effectuation", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.effectuate(USER_A, rows[0].id, { amount: '100.00' });

    await service.update(USER_A, rows[3].id, { amount: '120.00' }, 'all');

    const g = await group(txRepo, rows[0].groupId as string);
    expect(g.every((t) => t.amount === '120.00')).toBe(true);
    expect(g[0].status).toBe('paid');
    expect(g[0].effectiveAmount).toBe('100.00');
  });

  it("scope 'all' keeps each parcel's own dueDate even when the patch carries a dueDate", async () => {
    // Regression: a single absolute dueDate applied to every row collapsed the group onto the same
    // (group_id, due_date), violating uq_transactions_group_due. Dates stay per-occurrence.
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    const before = (await group(txRepo, rows[0].groupId as string)).map((t) =>
      t.dueDate.toISOString(),
    );

    await service.update(
      USER_A,
      rows[1].id,
      { description: 'Novo', dueDate: '2026-01-10T00:00:00.000Z' },
      'all',
    );

    const g = await group(txRepo, rows[0].groupId as string);
    expect(g.map((t) => t.dueDate.toISOString())).toEqual(before);
    expect(new Set(g.map((t) => t.dueDate.toISOString())).size).toBe(4);
    expect(g.every((t) => t.description === 'Novo')).toBe(true);
  });
});

// --- delete ----------------------------------------------------------------------------------

describe('TransactionsService.delete (single)', () => {
  const single = {
    recurrence: 'single',
    type: 'expense',
    description: 'Item',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '10.00',
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  } as CreateTransactionInput;

  it('removes the caller-owned occurrence', async () => {
    const { service, txRepo } = setup();
    const [created] = await service.create(USER_A, single);
    await service.delete(USER_A, created.id);
    expect(txRepo.store.size).toBe(0);
  });

  it('404s and leaves the row intact when another user attempts delete', async () => {
    const { service, txRepo } = setup();
    const [created] = await service.create(USER_A, single);
    await expect(service.delete(USER_B, created.id)).rejects.toBeInstanceOf(TransactionNotFoundError);
    expect(txRepo.store.size).toBe(1);
  });
});

describe('TransactionsService.delete (group scope)', () => {
  const installment = {
    recurrence: 'installment',
    type: 'expense',
    description: 'Curso',
    dueDate: '2026-01-10T00:00:00.000Z',
    amount: '100.00',
    installmentCount: 4,
    categoryId: CAT_EXPENSE,
    accountId: ACC,
  };

  it("scope 'one' removes only the target row", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.delete(USER_A, rows[1].id, 'one');
    expect(txRepo.store.size).toBe(3);
  });

  it("scope 'future' removes the target and later rows", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.delete(USER_A, rows[1].id, 'future');
    expect(txRepo.store.size).toBe(1);
  });

  it("scope 'all' removes the whole group", async () => {
    const { service, txRepo } = setup();
    const rows = await service.create(USER_A, installment as CreateTransactionInput);
    await service.delete(USER_A, rows[2].id, 'all');
    expect(txRepo.store.size).toBe(0);
  });

  it('deleting a missing transaction 404s', async () => {
    const { service } = setup();
    await expect(service.delete(USER_A, 'ghost', 'all')).rejects.toBeInstanceOf(
      TransactionNotFoundError,
    );
  });

  it("scope 'future' on a fixed caps it with an endDate so later months never reappear", async () => {
    const { service, txRepo } = setup();
    const fixed = {
      recurrence: 'fixed',
      type: 'expense',
      description: 'Aluguel',
      dueDate: '2026-01-05T00:00:00.000Z',
      amount: '1000.00',
      categoryId: CAT_EXPENSE,
      accountId: ACC,
    } as CreateTransactionInput;
    await service.create(USER_A, fixed);

    // Materialize Jan..May by listing the range (lazy occurrences created on view).
    await service.list(USER_A, {
      dueFrom: '2026-01-01T00:00:00.000Z',
      dueTo: '2026-06-01T00:00:00.000Z',
      sort: 'dueDate',
      order: 'asc',
    });
    const may = (await service.list(USER_A, {
      dueFrom: '2026-05-01T00:00:00.000Z',
      dueTo: '2026-06-01T00:00:00.000Z',
      sort: 'dueDate',
      order: 'asc',
    }))[0]!;

    // Delete "this and future" from May → May onward gone, Jan..Apr kept.
    await service.delete(USER_A, may.id, 'future');

    // Every kept row carries the endDate = April (latest kept occurrence).
    const remaining = [...txRepo.store.values()].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
    expect(remaining.map((r) => r.dueDate.toISOString().slice(0, 7))).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
    ]);
    expect(remaining.every((r) => r.endDate?.toISOString().slice(0, 7) === '2026-04')).toBe(true);

    // Re-opening May/June must NOT re-materialize the fixed (the bug being fixed).
    const future = await service.list(USER_A, {
      dueFrom: '2026-05-01T00:00:00.000Z',
      dueTo: '2026-07-01T00:00:00.000Z',
      sort: 'dueDate',
      order: 'asc',
    });
    expect(future).toEqual([]);
  });
});

// --- forecast --------------------------------------------------------------------------------

describe('TransactionsService.getForecast', () => {
  const CAT = 'cat-expense';
  const ACC_ID = 'acc-1';

  function forecastService(seed: TransactionEntity[] = []) {
    const txRepo = makeFakeTransactionRepo(seed);
    const service = new TransactionsService(
      txRepo,
      makeFakeCategoryRepo(),
      makeFakeAccountRepo(),
      makeFakeCreditCardRepo(),
      makeFakeProjectionEstimateRepo(),
    );
    return { service, txRepo };
  }

  function installmentGroup(opts: {
    userId: string;
    groupId: string;
    description: string;
    startMonth: string;
    count: number;
    amount?: string;
  }): TransactionEntity[] {
    const [year, month] = opts.startMonth.split('-').map(Number);
    return Array.from({ length: opts.count }, (_unused, i) =>
      transactionEntity({
        id: `${opts.groupId}-${i + 1}`,
        userId: opts.userId,
        description: opts.description,
        dueDate: new Date(Date.UTC(year as number, (month as number) - 1 + i, 1)),
        amount: opts.amount ?? '100.00',
        recurrence: 'installment',
        type: 'expense',
        categoryId: CAT,
        accountId: ACC_ID,
        installmentCount: opts.count,
        installmentNumber: i + 1,
        groupId: opts.groupId,
      }),
    );
  }

  function monthDate(month: string): Date {
    const [year, mon] = month.split('-').map(Number);
    return new Date(Date.UTC(year as number, (mon as number) - 1, 1));
  }

  function fixedRow(opts: {
    userId: string;
    groupId: string;
    id: string;
    description: string;
    month: string;
    amount?: string;
    endDate?: string;
  }): TransactionEntity {
    return transactionEntity({
      id: opts.id,
      userId: opts.userId,
      description: opts.description,
      dueDate: monthDate(opts.month),
      amount: opts.amount ?? '50.00',
      recurrence: 'fixed',
      type: 'expense',
      categoryId: CAT,
      accountId: ACC_ID,
      endDate: opts.endDate ? monthDate(opts.endDate) : null,
      groupId: opts.groupId,
    });
  }

  it('(a) populates installment cells only within the group parcel range', async () => {
    const { service } = forecastService(
      installmentGroup({ userId: USER_A, groupId: 'g-car', description: 'carro', startMonth: '2026-08', count: 3 }),
    );
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 6 });
    const row = result.rows.find((r) => r.key === 'g-car');
    expect(row).toBeDefined();
    expect(row?.installmentCount).toBe(3);
    expect(row?.cells.map((c) => c.amount)).toEqual([
      '100.00',
      '100.00',
      '100.00',
      null,
      null,
      null,
    ]);
  });

  it('(b) projects fixed cells beyond the single persisted pending row', async () => {
    const { service } = forecastService([
      fixedRow({ userId: USER_A, groupId: 'g-rent', id: 't-rent', description: 'aluguel', month: '2026-08', amount: '50.00' }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 3 });
    const row = result.rows.find((r) => r.key === 'g-rent');
    expect(row?.cells.map((c) => c.amount)).toEqual(['50.00', '50.00', '50.00']);
  });

  it('(b2) projects a fixed group with effectuated past rows across every month, not only the latest', async () => {
    // Regression: a fixed expense whose earlier months were effectuated has several rows in the
    // group (paid history + the next pending one). Anchoring on the last row hid every month
    // before it, so the fixed appeared only in the projection's last month.
    const { service } = forecastService([
      fixedRow({ userId: USER_A, groupId: 'g-rent', id: 't-rent-1', description: 'aluguel', month: '2026-08', amount: '50.00' }),
      fixedRow({ userId: USER_A, groupId: 'g-rent', id: 't-rent-2', description: 'aluguel', month: '2026-09', amount: '50.00' }),
      fixedRow({ userId: USER_A, groupId: 'g-rent', id: 't-rent-3', description: 'aluguel', month: '2026-10', amount: '60.00' }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 4 });
    const row = result.rows.find((r) => r.key === 'g-rent');
    // Every month populated; the amount carries forward the most recent occurrence (60.00 from Oct).
    expect(row?.cells.map((c) => c.amount)).toEqual(['50.00', '50.00', '60.00', '60.00']);
  });

  it('(c) fixed with endDate yields null cells after termination', async () => {
    const { service } = forecastService([
      fixedRow({
        userId: USER_A,
        groupId: 'g-gym',
        id: 't-gym',
        description: 'academia',
        month: '2026-08',
        amount: '30.00',
        endDate: '2026-09',
      }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 3 });
    const row = result.rows.find((r) => r.key === 'g-gym');
    expect(row?.cells.map((c) => c.amount)).toEqual(['30.00', '30.00', null]);
  });

  it('(d) excludes income transactions', async () => {
    const { service } = forecastService([
      transactionEntity({
        id: 't-salary',
        userId: USER_A,
        description: 'salario',
        dueDate: new Date(Date.UTC(2026, 7, 1)),
        amount: '5000.00',
        recurrence: 'fixed',
        type: 'income',
        categoryId: CAT,
        accountId: ACC_ID,
        groupId: 'g-salary',
      }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 1 });
    expect(result.rows).toHaveLength(0);
  });

  it('(e) excludes single (non-recurring) transactions', async () => {
    const { service } = forecastService([
      transactionEntity({
        id: 't-single',
        userId: USER_A,
        description: 'compra unica',
        dueDate: new Date(Date.UTC(2026, 7, 1)),
        amount: '20.00',
        recurrence: 'single',
        type: 'expense',
        categoryId: CAT,
        accountId: ACC_ID,
        groupId: null,
      }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 1 });
    expect(result.rows).toHaveLength(0);
  });

  it('(f) scopes rows strictly to userId', async () => {
    const { service } = forecastService([
      fixedRow({ userId: USER_A, groupId: 'g-a', id: 't-a', description: 'a', month: '2026-08' }),
      fixedRow({ userId: USER_B, groupId: 'g-b', id: 't-b', description: 'b', month: '2026-08' }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 1 });
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.key).toBe('g-a');
  });

  it('(g) returns an empty result when the user has no installment/fixed expenses', async () => {
    const { service } = forecastService();
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 3 });
    expect(result.rows).toEqual([]);
    expect(result.totals).toEqual([
      { month: '2026-08', amount: '0.00' },
      { month: '2026-09', amount: '0.00' },
      { month: '2026-10', amount: '0.00' },
    ]);
  });

  it('(h) sums non-null cells per month in the totals row', async () => {
    const { service } = forecastService([
      ...installmentGroup({ userId: USER_A, groupId: 'g-car', description: 'carro', startMonth: '2026-08', count: 1, amount: '100.00' }),
      fixedRow({ userId: USER_A, groupId: 'g-rent', id: 't-rent', description: 'aluguel', month: '2026-08', amount: '50.00' }),
    ]);
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 2 });
    expect(result.totals).toEqual([
      { month: '2026-08', amount: '150.00' },
      { month: '2026-09', amount: '50.00' },
    ]);
  });
});

// --- projection estimates --------------------------------------------------------------------

describe('TransactionsService projection estimates', () => {
  function estimateService() {
    const projectionRepo = makeFakeProjectionEstimateRepo();
    const service = new TransactionsService(
      makeFakeTransactionRepo(),
      makeFakeCategoryRepo(),
      makeFakeAccountRepo(),
      makeFakeCreditCardRepo(),
      projectionRepo,
    );
    return { service };
  }

  it('creates, lists, updates and deletes an estimate (scoped by user)', async () => {
    const { service } = estimateService();
    const created = await service.createProjectionEstimate(USER_A, {
      description: 'Mercado (média)',
      amount: '800.00',
      type: 'expense',
    });
    expect(await service.listProjectionEstimates(USER_A)).toHaveLength(1);
    // Another user never sees it.
    expect(await service.listProjectionEstimates(USER_B)).toEqual([]);

    const updated = await service.updateProjectionEstimate(USER_A, created.id, { amount: '900.00' });
    expect(updated.amount).toBe('900.00');
    expect(updated.description).toBe('Mercado (média)');

    await service.deleteProjectionEstimate(USER_A, created.id);
    expect(await service.listProjectionEstimates(USER_A)).toEqual([]);
  });

  it("404s updating/deleting another user's (or a missing) estimate", async () => {
    const { service } = estimateService();
    const mine = await service.createProjectionEstimate(USER_A, {
      description: 'x',
      amount: '10.00',
      type: 'expense',
    });
    await expect(service.updateProjectionEstimate(USER_B, mine.id, { amount: '1.00' })).rejects.toThrow();
    await expect(service.deleteProjectionEstimate(USER_B, mine.id)).rejects.toThrow();
  });

  it('injects one estimate row per estimate into the forecast, in every month', async () => {
    const { service } = estimateService();
    await service.createProjectionEstimate(USER_A, {
      description: 'Mercado',
      amount: '800.00',
      type: 'expense',
    });
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 3 });
    const row = result.rows.find((r) => r.recurrence === 'estimate');
    expect(row?.description).toBe('Mercado');
    expect(row?.type).toBe('expense');
    expect(row?.cells.map((c) => c.amount)).toEqual(['800.00', '800.00', '800.00']);
  });

  it('nets the Total: expense estimates add, income estimates subtract', async () => {
    const { service } = estimateService();
    await service.createProjectionEstimate(USER_A, { description: 'Mercado', amount: '800.00', type: 'expense' });
    await service.createProjectionEstimate(USER_A, { description: 'Renda extra', amount: '300.00', type: 'income' });
    const result = await service.getForecast(USER_A, { from: '2026-08', months: 1 });
    expect(result.totals).toEqual([{ month: '2026-08', amount: '500.00' }]);
  });

  it('estimates never appear in the transactions listing (separate table)', async () => {
    const { service } = estimateService();
    await service.createProjectionEstimate(USER_A, { description: 'Mercado', amount: '800.00', type: 'expense' });
    const rows = await service.list(USER_A, {
      dueFrom: '2026-08-01T00:00:00.000Z',
      dueTo: '2026-09-01T00:00:00.000Z',
      sort: 'dueDate',
      order: 'asc',
    });
    expect(rows).toEqual([]);
  });
});

// --- synced import (service-to-service) ------------------------------------------------------

describe('TransactionsService synced import', () => {
  const DEFAULT_EXPENSE_CATEGORY = randomUUID();
  const CHOSEN_CATEGORY = randomUUID();
  const ACCOUNT_ID = randomUUID();

  function importSetup(withDefault = true) {
    const txRepo = makeFakeTransactionRepo();
    const categories = [categoryRow({ id: CHOSEN_CATEGORY, type: 'expense' })];
    if (withDefault) {
      categories.push(
        categoryRow({ id: DEFAULT_EXPENSE_CATEGORY, type: 'expense', name: 'Outros', isSystem: true }),
      );
    }
    const service = new TransactionsService(
      txRepo,
      makeFakeCategoryRepo(categories),
      makeFakeAccountRepo([accountRow(ACCOUNT_ID, USER_A)]),
      makeFakeCreditCardRepo(),
      makeFakeProjectionEstimateRepo(),
    );
    return { service, txRepo };
  }

  const findRow = (txRepo: FakeTransactionRepo, id: string) =>
    txRepo.findOne({ where: { id, userId: USER_A } });

  const baseInput: Omit<ImportSyncedTransactionInput, 'categoryId'> = {
    userId: USER_A,
    description: 'Supermercado',
    amount: '50.00',
    dueDate: new Date(Date.UTC(2026, 0, 10)).toISOString(),
    type: 'expense',
    accountId: ACCOUNT_ID,
    creditCardId: null,
    source: 'synced',
    externalId: randomUUID(),
    pluggyStatus: 'posted',
  };

  describe('create', () => {
    it('defaults to the type catch-all category when categoryId is omitted', async () => {
      const { service, txRepo } = importSetup();
      const result = await service.importSyncedCreate(baseInput);
      const stored = await findRow(txRepo, result.id);
      expect(stored?.categoryId).toBe(DEFAULT_EXPENSE_CATEGORY);
    });

    it('uses the given categoryId when provided', async () => {
      const { service, txRepo } = importSetup();
      const result = await service.importSyncedCreate({ ...baseInput, categoryId: CHOSEN_CATEGORY });
      const stored = await findRow(txRepo, result.id);
      expect(stored?.categoryId).toBe(CHOSEN_CATEGORY);
    });

    it('throws ReferenceNotFoundError when no default category exists for the type', async () => {
      const { service } = importSetup(false);
      await expect(service.importSyncedCreate(baseInput)).rejects.toBeInstanceOf(
        ReferenceNotFoundError,
      );
    });

    it('is idempotent by externalId, returning the existing transaction', async () => {
      const { service } = importSetup();
      const first = await service.importSyncedCreate(baseInput);
      const second = await service.importSyncedCreate(baseInput);
      expect(second.id).toBe(first.id);
    });

    it('throws SyncedImportConflictError when the same externalId is replayed with a different body', async () => {
      const { service } = importSetup();
      await service.importSyncedCreate(baseInput);
      await expect(
        service.importSyncedCreate({ ...baseInput, amount: '999.00' }),
      ).rejects.toBeInstanceOf(SyncedImportConflictError);
    });

    it('does not conflict on pluggyStatus alone, since it is not persisted', async () => {
      const { service } = importSetup();
      const first = await service.importSyncedCreate(baseInput);
      const second = await service.importSyncedCreate({ ...baseInput, pluggyStatus: 'pending' });
      expect(second.id).toBe(first.id);
    });

    it('accepts card installment metadata without throwing (US3)', async () => {
      const { service, txRepo } = importSetup();
      const result = await service.importSyncedCreate({
        ...baseInput,
        installmentNumber: 3,
        installmentCount: 12,
      });
      const stored = await findRow(txRepo, result.id);
      expect(stored?.installmentNumber).toBe(3);
      expect(stored?.installmentCount).toBe(12);
    });
  });

  describe('patch', () => {
    it('throws TransactionNotFoundError for an unknown externalId', async () => {
      const { service } = importSetup();
      await expect(service.importSyncedPatch(USER_A, randomUUID(), {})).rejects.toBeInstanceOf(
        TransactionNotFoundError,
      );
    });

    it('updates description and amount by externalId', async () => {
      const { service, txRepo } = importSetup();
      const created = await service.importSyncedCreate(baseInput);
      await service.importSyncedPatch(USER_A, baseInput.externalId, {
        description: 'Supermercado Central',
        amount: '55.00',
      });
      const stored = await findRow(txRepo, created.id);
      expect(stored?.description).toBe('Supermercado Central');
      expect(stored?.amount).toBe('55.00');
    });

    it('echoes the pending->posted transition without creating a second transaction (FR-009)', async () => {
      const { service, txRepo } = importSetup();
      const created = await service.importSyncedCreate({ ...baseInput, pluggyStatus: 'pending' });
      const result = await service.importSyncedPatch(USER_A, baseInput.externalId, {
        pluggyStatus: 'posted',
      });
      expect(result.id).toBe(created.id);
      expect(result.pluggyStatus).toBe('posted');
      expect(await findRow(txRepo, created.id)).not.toBeNull();
    });

    it('updates installmentNumber/installmentCount on the same row (US3)', async () => {
      const { service, txRepo } = importSetup();
      const created = await service.importSyncedCreate({
        ...baseInput,
        installmentNumber: 1,
        installmentCount: 12,
      });
      await service.importSyncedPatch(USER_A, baseInput.externalId, {
        installmentNumber: 2,
        installmentCount: 12,
      });
      const stored = await findRow(txRepo, created.id);
      expect(stored?.installmentNumber).toBe(2);
      expect(stored?.installmentCount).toBe(12);
    });
  });

  describe('delete', () => {
    it('throws TransactionNotFoundError for an unknown externalId', async () => {
      const { service } = importSetup();
      await expect(service.importSyncedDelete(USER_A, randomUUID())).rejects.toBeInstanceOf(
        TransactionNotFoundError,
      );
    });

    it('removes the transaction by externalId', async () => {
      const { service, txRepo } = importSetup();
      const created = await service.importSyncedCreate(baseInput);
      await service.importSyncedDelete(USER_A, baseInput.externalId);
      expect(await findRow(txRepo, created.id)).toBeNull();
    });
  });
});

// --- category suggestions (invoice import) -------------------------------------------------------

describe('TransactionsService.suggestCategories', () => {
  /** Service seeded with expense history rows for USER_A (and one for USER_B). */
  function suggestSetup(seed: TransactionEntity[]) {
    const txRepo = makeFakeTransactionRepo(seed);
    const categoryRepo = makeFakeCategoryRepo([
      categoryRow({ id: CAT_EXPENSE, type: 'expense' }),
    ]);
    const service = new TransactionsService(
      txRepo,
      categoryRepo,
      makeFakeAccountRepo(),
      makeFakeCreditCardRepo(),
      makeFakeProjectionEstimateRepo(),
    );
    return { service };
  }

  it('returns null for a description with no history', async () => {
    const { service } = suggestSetup([]);
    const result = await service.suggestCategories(USER_A, 'expense', ['Mercado']);
    expect(result).toEqual([{ description: 'Mercado', categoryId: null }]);
  });

  it('matches on the normalized description (trim/case/spaces)', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_A,
        description: 'Padaria  Do  Zé',
        categoryId: 'cat-food',
        type: 'expense',
      }),
    ]);
    const result = await service.suggestCategories(USER_A, 'expense', ['  padaria do zé ']);
    expect(result[0]?.categoryId).toBe('cat-food');
    // the original text is echoed back unchanged
    expect(result[0]?.description).toBe('  padaria do zé ');
  });

  it('matches a renamed row on its original (raw) description', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_A,
        description: 'iFood',
        originalDescription: 'PG *IFD37272 SAO PAULO',
        categoryId: 'cat-food',
        type: 'expense',
      }),
    ]);
    // The importer sends the raw merchant string; the friendly label must not shadow it.
    const result = await service.suggestCategories(USER_A, 'expense', [
      'PG *IFD37272 SAO PAULO',
    ]);
    expect(result[0]?.categoryId).toBe('cat-food');
  });

  it('uses the most recent occurrence by dueDate', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_A,
        description: 'Netflix',
        categoryId: 'cat-old',
        dueDate: new Date('2026-01-10T00:00:00.000Z'),
        type: 'expense',
      }),
      transactionEntity({
        userId: USER_A,
        description: 'Netflix',
        categoryId: 'cat-new',
        dueDate: new Date('2026-05-10T00:00:00.000Z'),
        type: 'expense',
      }),
    ]);
    const result = await service.suggestCategories(USER_A, 'expense', ['Netflix']);
    expect(result[0]?.categoryId).toBe('cat-new');
  });

  it('does not leak another user history', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_B,
        description: 'Uber',
        categoryId: 'cat-b',
        type: 'expense',
      }),
    ]);
    const result = await service.suggestCategories(USER_A, 'expense', ['Uber']);
    expect(result[0]?.categoryId).toBeNull();
  });

  it('ignores income rows (only expense history counts)', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_A,
        description: 'Salário',
        categoryId: 'cat-income',
        type: 'income',
      }),
    ]);
    const result = await service.suggestCategories(USER_A, 'expense', ['Salário']);
    expect(result[0]?.categoryId).toBeNull();
  });

  it('resolves a batch, one row per requested description in order', async () => {
    const { service } = suggestSetup([
      transactionEntity({
        userId: USER_A,
        description: 'Mercado',
        categoryId: 'cat-market',
        type: 'expense',
      }),
    ]);
    const result = await service.suggestCategories(USER_A, 'expense', ['Mercado', 'Desconhecido']);
    expect(result).toEqual([
      { description: 'Mercado', categoryId: 'cat-market' },
      { description: 'Desconhecido', categoryId: null },
    ]);
  });
});

it('suggestCategories uses the requested type history (income)', async () => {
  const txRepo = makeFakeTransactionRepo([
    transactionEntity({ userId: USER_A, description: 'Salário', categoryId: 'cat-income', type: 'income' }),
    transactionEntity({ userId: USER_A, description: 'Salário', categoryId: 'cat-exp', type: 'expense' }),
  ]);
  const service = new TransactionsService(
    txRepo,
    makeFakeCategoryRepo(),
    makeFakeAccountRepo(),
    makeFakeCreditCardRepo(),
    makeFakeProjectionEstimateRepo(),
  );
  const result = await service.suggestCategories(USER_A, 'income', ['Salário']);
  expect(result[0]?.categoryId).toBe('cat-income');
});

// --- user_edited_at (feature 011 / R8) ---------------------------------------------------------

describe('user_edited_at', () => {
  const ACC_ID = randomUUID();
  const EXPENSE_CAT = randomUUID();

  function editSetup() {
    const txRepo = makeFakeTransactionRepo();
    const categoryRepo = makeFakeCategoryRepo([
      categoryRow({ id: EXPENSE_CAT, type: 'expense' }),
      categoryRow({ id: 'other-cat', type: 'expense' }),
    ]);
    const accountRepo = makeFakeAccountRepo([accountRow(ACC_ID, USER_A)]);
    const service = new TransactionsService(
      txRepo,
      categoryRepo,
      accountRepo,
      makeFakeCreditCardRepo(),
      makeFakeProjectionEstimateRepo(),
    );
    return { service, txRepo };
  }

  async function seedSingle(service: TransactionsService) {
    const [t] = await service.create(USER_A, {
      recurrence: 'single',
      type: 'expense',
      description: 'Mercado',
      dueDate: '2026-01-10T00:00:00.000Z',
      amount: '100.00',
      categoryId: EXPENSE_CAT,
      accountId: ACC_ID,
    } as CreateTransactionInput);
    return t as NonNullable<typeof t>;
  }

  const stored = (txRepo: FakeTransactionRepo, id: string) =>
    txRepo.findOne({ where: { id, userId: USER_A } });

  it('is null for a freshly created row', async () => {
    const { service, txRepo } = editSetup();
    const t = await seedSingle(service);
    expect((await stored(txRepo, t.id))?.userEditedAt).toBeNull();
  });

  it('is set by a user update (including recategorize)', async () => {
    const { service, txRepo } = editSetup();
    const t = await seedSingle(service);
    await service.update(USER_A, t.id, { categoryId: 'other-cat' } as never);
    expect((await stored(txRepo, t.id))?.userEditedAt).toBeInstanceOf(Date);
  });

  it('is set on every row touched by a group-scope update', async () => {
    const { service, txRepo } = editSetup();
    const rows = await service.create(USER_A, {
      recurrence: 'installment',
      type: 'expense',
      description: 'Curso',
      dueDate: '2026-01-10T00:00:00.000Z',
      amount: '300.00',
      categoryId: EXPENSE_CAT,
      accountId: ACC_ID,
      installmentCount: 3,
    } as CreateTransactionInput);
    const first = rows[0] as NonNullable<(typeof rows)[0]>;
    await service.update(USER_A, first.id, { description: 'Curso X' } as never, 'all');
    for (const r of rows) expect((await stored(txRepo, r.id))?.userEditedAt).toBeInstanceOf(Date);
  });

  it('is set by effectuate and by undoEffectuate', async () => {
    const { service, txRepo } = editSetup();
    const a = await seedSingle(service);
    await service.effectuate(USER_A, a.id, {} as never);
    expect((await stored(txRepo, a.id))?.userEditedAt).toBeInstanceOf(Date);

    const b = await seedSingle(service);
    await service.effectuate(USER_A, b.id, {} as never);
    await txRepo.save({ ...(await stored(txRepo, b.id)), userEditedAt: null } as never);
    await service.undoEffectuate(USER_A, b.id);
    expect((await stored(txRepo, b.id))?.userEditedAt).toBeInstanceOf(Date);
  });

  it('is NOT set by importSyncedCreate/Patch', async () => {
    const { service, txRepo } = editSetup();
    const catDefault = randomUUID();
    const externalId = randomUUID();
    const created = await service.importSyncedCreate({
      userId: USER_A,
      description: 'Supermercado',
      amount: '50.00',
      dueDate: new Date(Date.UTC(2026, 0, 10)).toISOString(),
      type: 'expense',
      categoryId: EXPENSE_CAT,
      accountId: ACC_ID,
      creditCardId: null,
      source: 'synced',
      externalId,
      pluggyStatus: 'posted',
    } as ImportSyncedTransactionInput);
    await service.importSyncedPatch(USER_A, externalId, { amount: '60.00' });
    expect((await stored(txRepo, created.id))?.userEditedAt).toBeNull();
    expect(catDefault).toBeDefined();
  });
});

// --- importSyncedBatch (feature 011) -----------------------------------------------------------

describe('importSyncedBatch', () => {
  const ACC2 = 'acc-2';
  const CARD_B = 'card-b';
  const CAT_HIST = 'cat-hist';

  function batchSetup(
    extraCategories: ReturnType<typeof categoryRow>[] = [],
    cycle: { closingDay: number; dueDay: number } | null = null,
  ) {
    const txRepo = makeFakeTransactionRepo();
    const categoryRepo = makeFakeCategoryRepo([
      categoryRow({ id: CAT_EXPENSE, type: 'expense', name: 'Outros', isSystem: true }),
      ...extraCategories,
    ]);
    const accountRepo = makeFakeAccountRepo([accountRow(ACC, USER_A), accountRow(ACC2, USER_A)]);
    const creditCardRepo = makeFakeCreditCardRepo([
      Object.assign(cardRow(CARD, USER_A), cycle ?? {}),
      cardRow(CARD_B, USER_B),
    ]);
    linkFakeRepos(txRepo, { category: categoryRepo, account: accountRepo, card: creditCardRepo });
    const service = new TransactionsService(
      txRepo,
      categoryRepo,
      accountRepo,
      creditCardRepo,
      makeFakeProjectionEstimateRepo(),
    );
    return { service, txRepo, categoryRepo };
  }

  const run = (service: TransactionsService, part: Partial<ImportSyncedBatchInput>) =>
    service.importSyncedBatch({ userId: USER_A, creates: [], updates: [], deletes: [], ...part });

  const mk = (over: Partial<SyncedBatchCreate> = {}): SyncedBatchCreate => ({
    externalId: randomUUID(),
    description: 'PADARIA X',
    amount: '23.50',
    date: '2026-12-27',
    type: 'expense',
    accountId: ACC,
    creditCardId: null,
    installmentNumber: null,
    installmentCount: null,
    ...over,
  });
  const mkCard = (over: Partial<SyncedBatchCreate> = {}) =>
    mk({ accountId: null, creditCardId: CARD, ...over });

  const rowByExternal = (txRepo: FakeTransactionRepo, externalId: string) =>
    txRepo.findOne({ where: { externalId, userId: USER_A } });
  const day = (d: Date | null) => d?.toISOString().slice(0, 10);
  const all = (txRepo: FakeTransactionRepo) => [...txRepo.store.values()];

  describe('create', () => {
    describe('card rows of an already closed invoice', () => {
      const CYCLE = { closingDay: 25, dueDay: 5 };

      it('are created paid, effective on the invoice due date and for the transaction amount', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        const c = mkCard({ date: '2025-01-10' }); // invoice due 05/Feb/2025, closed long ago
        await run(service, { creates: [c] });
        const row = await rowByExternal(txRepo, c.externalId);
        expect(row).toMatchObject({ status: 'paid', effectiveAmount: '23.50' });
        expect(day(row?.dueDate ?? null)).toBe('2025-02-05');
        expect(day(row?.effectiveDate ?? null)).toBe('2025-02-05');
      });

      it('stay pending while the invoice is still open', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        const c = mkCard({ date: '2099-01-10' });
        await run(service, { creates: [c] });
        const row = await rowByExternal(txRepo, c.externalId);
        expect(row).toMatchObject({ status: 'pending', effectiveDate: null });
      });

      it('installments: past parcels are paid, future ones (projected) stay pending', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        const LOJA = mkCard({ description: 'LOJA', installmentNumber: 1, installmentCount: 3, date: '2025-01-10' });
        await run(service, { creates: [LOJA] });
        expect(all(txRepo).map((r) => r.status)).toEqual(['paid', 'paid', 'paid']); // 02/25, 03/25, 04/25: all closed
      });
    });

    it('account row is stored paid with effective date/amount = transaction date/amount', async () => {
      const { service, txRepo } = batchSetup();
      const c = mk();
      const { results } = await run(service, { creates: [c] });
      expect(results[0]).toMatchObject({ op: 'create', outcome: 'created', externalId: c.externalId });
      const row = await rowByExternal(txRepo, c.externalId);
      expect(row).toMatchObject({
        status: 'paid',
        amount: '23.50',
        effectiveAmount: '23.50',
        source: 'synced',
        recurrence: 'single',
        accountId: ACC,
        creditCardId: null,
        userEditedAt: null,
      });
      expect(day(row?.dueDate ?? null)).toBe('2026-12-27');
      expect(day(row?.effectiveDate ?? null)).toBe('2026-12-27');
    });

    it('card row is stored pending with purchaseDate and invoice due date from the card cycle', async () => {
      const { service, txRepo } = batchSetup();
      const c = mkCard();
      await run(service, { creates: [c] });
      const row = await rowByExternal(txRepo, c.externalId);
      expect(row).toMatchObject({ status: 'pending', creditCardId: CARD, accountId: null, effectiveDate: null });
      expect(day(row?.purchaseDate ?? null)).toBe('2026-12-27');
      expect(row?.dueDate.toISOString()).toBe(
        invoiceDueDateForPurchase(new Date('2026-12-27T00:00:00.000Z'), 1, 10).toISOString(),
      );
    });

    it('existing externalId -> duplicate_external with matchedTransactionId, nothing new', async () => {
      const { service, txRepo } = batchSetup();
      const c = mk();
      await run(service, { creates: [c] });
      const original = await rowByExternal(txRepo, c.externalId);
      const { results } = await run(service, { creates: [{ ...c, description: 'OUTRA' }] });
      expect(results[0]).toMatchObject({
        outcome: 'duplicate_external',
        transaction: null,
        matchedTransactionId: original?.id,
      });
      expect(txRepo.store.size).toBe(1);
    });

    const manualRow = (over: Record<string, unknown> = {}) =>
      transactionEntity({
        id: 'manual-1', userId: USER_A, description: 'PADARIA X', amount: '23.50',
        accountId: ACC, creditCardId: null, externalId: null, source: 'manual',
        dueDate: new Date('2026-12-27T00:00:00.000Z'), categoryId: CAT_EXPENSE,
        ...over,
      });

    it('same account/day/amount/normalized description as a MANUAL row -> duplicate_equivalent; another account is not a duplicate', async () => {
      const { service, txRepo } = batchSetup();
      txRepo.store.set('manual-1', manualRow());

      const { results } = await run(service, {
        creates: [mk({ description: '  padaria   x ' }), mk({ accountId: ACC2 })],
      });
      expect(results[0]).toMatchObject({ outcome: 'duplicate_equivalent', matchedTransactionId: 'manual-1' });
      expect(results[1]).toMatchObject({ outcome: 'created' });
      expect(txRepo.store.size).toBe(2);
    });

    it('two identical purchases with different externalIds in the same batch are both created', async () => {
      const { service, txRepo } = batchSetup();
      const a = mk({ description: 'METRO', amount: '5.00' });
      const b = mk({ description: 'METRO', amount: '5.00' });
      const { results } = await run(service, { creates: [a, b] });
      expect(results.map((r) => r.outcome)).toEqual(['created', 'created']);
      expect(txRepo.store.size).toBe(2);
    });

    it('a row that already has another external_id never makes a create equivalent', async () => {
      const { service, txRepo } = batchSetup();
      txRepo.store.set('synced-1', manualRow({ id: 'synced-1', externalId: randomUUID(), source: 'synced' }));
      const { results } = await run(service, { creates: [mk()] });
      expect(results[0]).toMatchObject({ outcome: 'created' });
      expect(txRepo.store.size).toBe(2);
    });

    it('compares amounts as exact decimal strings (0.30 vs 0.10+0.20 float trap)', async () => {
      const { service, txRepo } = batchSetup();
      txRepo.store.set('manual-1', manualRow({ amount: '0.30' }));
      const { results } = await run(service, {
        creates: [mk({ amount: '0.30' }), mk({ amount: '0.31' })],
      });
      expect(results.map((r) => r.outcome)).toEqual(['duplicate_equivalent', 'created']);
      expect(all(txRepo).map((r) => r.amount).sort()).toEqual(['0.30', '0.31']);
    });

    it('card equivalence compares purchase_date and ignores rows without purchase_date', async () => {
      const { service, txRepo } = batchSetup();
      // Legacy card row: no purchase_date, same description/amount -> must NOT count as equivalent.
      txRepo.store.set('legacy', transactionEntity({
        id: 'legacy', userId: USER_A, description: 'PADARIA X', amount: '23.50',
        accountId: null, creditCardId: CARD, purchaseDate: null,
        dueDate: new Date('2026-12-27T00:00:00.000Z'), categoryId: CAT_EXPENSE,
      }));
      // Manual card row on the purchase day -> equivalent.
      txRepo.store.set('manual-card', transactionEntity({
        id: 'manual-card', userId: USER_A, description: 'PADARIA X', amount: '23.50',
        accountId: null, creditCardId: CARD, purchaseDate: new Date('2026-12-27T00:00:00.000Z'),
        dueDate: new Date('2027-01-10T00:00:00.000Z'), categoryId: CAT_EXPENSE,
      }));
      const second = await run(service, { creates: [mkCard()] });
      expect(second.results[0]).toMatchObject({ outcome: 'duplicate_equivalent', matchedTransactionId: 'manual-card' });
      // different purchase day on the same card is not equivalent
      const third = await run(service, { creates: [mkCard({ date: '2026-12-26' })] });
      expect(third.results[0]?.outcome).toBe('created');
    });

    it('account equivalence compares the transaction date (due_date)', async () => {
      const { service } = batchSetup();
      await run(service, { creates: [mk()] });
      const { results } = await run(service, { creates: [mk({ date: '2026-12-28' })] });
      expect(results[0]?.outcome).toBe('created');
    });

    it('category comes from the most recent same-type history; other type history is ignored', async () => {
      const { service, txRepo } = batchSetup([
        categoryRow({ id: CAT_HIST, type: 'expense' }),
        categoryRow({ id: 'cat-old', type: 'expense' }),
        categoryRow({ id: CAT_INCOME, type: 'income' }),
      ]);
      txRepo.store.set('h1', transactionEntity({ id: 'h1', userId: USER_A, description: 'Padaria X', categoryId: 'cat-old', dueDate: new Date('2026-01-10T00:00:00.000Z') }));
      txRepo.store.set('h2', transactionEntity({ id: 'h2', userId: USER_A, description: 'padaria x', categoryId: CAT_HIST, dueDate: new Date('2026-06-10T00:00:00.000Z') }));
      txRepo.store.set('h3', transactionEntity({ id: 'h3', userId: USER_A, type: 'income', description: 'Loja Z', categoryId: CAT_INCOME, dueDate: new Date('2026-06-10T00:00:00.000Z') }));
      const a = mk();
      const b = mk({ description: 'LOJA Z', amount: '9.99' }); // expense with only income history
      await run(service, { creates: [a, b] });
      expect((await rowByExternal(txRepo, a.externalId))?.categoryId).toBe(CAT_HIST);
      const fallback = await rowByExternal(txRepo, b.externalId);
      expect(fallback?.categoryId).not.toBe(CAT_INCOME);
    });

    it('without history, creates/reuses the user "A classificar" category per type', async () => {
      const { service, txRepo, categoryRepo } = batchSetup();
      const e1 = mk({ description: 'AAA' });
      const e2 = mk({ description: 'BBB', amount: '1.00' });
      const i1 = mk({ description: 'CCC', type: 'income', amount: '5.00' });
      await run(service, { creates: [e1, e2, i1] });
      const r1 = await rowByExternal(txRepo, e1.externalId);
      const r2 = await rowByExternal(txRepo, e2.externalId);
      const r3 = await rowByExternal(txRepo, i1.externalId);
      expect(r1?.categoryId).toBe(r2?.categoryId);
      expect(r3?.categoryId).not.toBe(r1?.categoryId);
      const exp = await categoryRepo.findOne({ where: { id: r1?.categoryId } });
      expect(exp).toMatchObject({ ownerId: USER_A, name: 'A classificar', type: 'expense', isSystem: false });
      const inc = await categoryRepo.findOne({ where: { id: r3?.categoryId } });
      expect(inc).toMatchObject({ ownerId: USER_A, name: 'A classificar', type: 'income' });
      // a later batch reuses (does not create a third)
      await run(service, { creates: [mk({ description: 'DDD', amount: '2.00' })] });
      const rows = await categoryRepo.find({ where: { ownerId: USER_A, name: 'A classificar' } });
      expect(rows).toHaveLength(2);
    });

    it('card of another user -> ReferenceNotFoundError and nothing is written', async () => {
      const { service, txRepo, categoryRepo } = batchSetup();
      await expect(
        run(service, { creates: [mk(), mkCard({ creditCardId: CARD_B })] }),
      ).rejects.toBeInstanceOf(ReferenceNotFoundError);
      expect(txRepo.store.size).toBe(0);
      expect(await categoryRepo.find({ where: { ownerId: USER_A } })).toHaveLength(0);
    });

    it('returns a snapshot for the created row', async () => {
      const { service } = batchSetup();
      const c = mk();
      const { results } = await run(service, { creates: [c] });
      expect(results[0]?.transaction).toMatchObject({
        description: 'PADARIA X', amount: '23.50', date: '2026-12-27', type: 'expense',
        accountId: ACC, creditCardId: null, installmentNumber: null, installmentCount: null,
      });
    });
  });

  describe('update / delete', () => {
    it('update applies when not user-edited and skips when user-edited', async () => {
      const { service, txRepo } = batchSetup();
      const c = mk();
      const e = mk({ description: 'OUTRA', amount: '1.00' });
      await run(service, { creates: [c, e] });
      const edited = await rowByExternal(txRepo, e.externalId);
      txRepo.store.set(edited!.id, Object.assign(edited!, { userEditedAt: new Date() }));

      const { results } = await run(service, {
        updates: [
          { externalId: c.externalId, description: 'PADARIA X LTDA', amount: '25.00', date: '2026-12-27' },
          { externalId: e.externalId, description: 'X', amount: '2.00', date: '2026-12-27' },
          { externalId: randomUUID(), description: 'X', amount: '2.00', date: '2026-12-27' },
        ],
      });
      expect(results.map((r) => r.outcome)).toEqual(['updated', 'skipped_user_edited', 'not_found']);
      const row = await rowByExternal(txRepo, c.externalId);
      expect(row).toMatchObject({ description: 'PADARIA X LTDA', amount: '25.00', effectiveAmount: '25.00', userEditedAt: null });
      expect((await rowByExternal(txRepo, e.externalId))?.amount).toBe('1.00');
    });

    it('card update recomputes the invoice due date', async () => {
      const { service, txRepo } = batchSetup();
      const c = mkCard();
      await run(service, { creates: [c] });
      await run(service, { updates: [{ externalId: c.externalId, description: 'PADARIA X', amount: '23.50', date: '2027-01-05' }] });
      const row = await rowByExternal(txRepo, c.externalId);
      expect(day(row?.purchaseDate ?? null)).toBe('2027-01-05');
      expect(row?.dueDate.toISOString()).toBe(
        invoiceDueDateForPurchase(new Date('2027-01-05T00:00:00.000Z'), 1, 10).toISOString(),
      );
    });

    it('delete removes, skips user-edited and reports not_found', async () => {
      const { service, txRepo } = batchSetup();
      const a = mk();
      const b = mk({ description: 'B', amount: '2.00' });
      await run(service, { creates: [a, b] });
      const edited = await rowByExternal(txRepo, b.externalId);
      txRepo.store.set(edited!.id, Object.assign(edited!, { userEditedAt: new Date() }));
      const { results } = await run(service, {
        deletes: [{ externalId: a.externalId }, { externalId: b.externalId }, { externalId: randomUUID() }],
      });
      expect(results.map((r) => r.outcome)).toEqual(['removed', 'skipped_user_edited', 'not_found']);
      expect(results[0]?.transaction).toMatchObject({ description: 'PADARIA X' });
      expect(await rowByExternal(txRepo, a.externalId)).toBeNull();
      expect(await rowByExternal(txRepo, b.externalId)).not.toBeNull();
    });

    it('delete with force removes a user-edited row too (explicit cleanup), without touching others', async () => {
      const { service, txRepo } = batchSetup();
      const a = mk();
      const b = mk({ description: 'B', amount: '2.00' });
      await run(service, { creates: [a, b] });
      for (const ext of [a.externalId, b.externalId]) {
        const row = await rowByExternal(txRepo, ext);
        txRepo.store.set(row!.id, Object.assign(row!, { userEditedAt: new Date() }));
      }
      const { results } = await run(service, {
        deletes: [{ externalId: a.externalId, force: true }, { externalId: b.externalId }],
      });
      expect(results.map((r) => r.outcome)).toEqual(['removed', 'skipped_user_edited']);
      expect(await rowByExternal(txRepo, a.externalId)).toBeNull();
      expect(await rowByExternal(txRepo, b.externalId)).not.toBeNull();
    });

    it('processes deletes -> updates -> creates (D1: old pending id deleted, new posted id created)', async () => {
      const { service, txRepo } = batchSetup();
      const oldTx = mk();
      await run(service, { creates: [oldTx] });
      const fresh = mk(); // same date/amount/description, new externalId
      const { results } = await run(service, {
        creates: [fresh],
        deletes: [{ externalId: oldTx.externalId }],
      });
      expect(results.map((r) => `${r.op}:${r.outcome}`)).toEqual(['delete:removed', 'create:created']);
      expect(txRepo.store.size).toBe(1);
      expect(await rowByExternal(txRepo, fresh.externalId)).not.toBeNull();
    });
  });

  describe('installments', () => {
    const LOJA = (over: Partial<SyncedBatchCreate> = {}) =>
      mkCard({ description: 'LOJA Y', amount: '100.00', date: '2026-12-27', installmentCount: 5, ...over });

    it('create 2/5 generates 3..5 in the same group, monthly due dates and monthly purchase dates, pending', async () => {
      const { service, txRepo } = batchSetup();
      const c = LOJA({ installmentNumber: 2 });
      const { results } = await run(service, { creates: [c] });
      expect(results[0]?.outcome).toBe('created');
      expect(results[0]?.projectedInstallments?.map((p) => p.installmentNumber)).toEqual([3, 4, 5]);
      const rows = all(txRepo).sort((a, b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0));
      expect(rows.map((r) => r.installmentNumber)).toEqual([2, 3, 4, 5]);
      expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
      expect(rows[0]?.groupId).not.toBeNull();
      const base = rows[0]!.dueDate;
      rows.forEach((r, i) => {
        expect(r.dueDate.toISOString()).toBe(addMonthForTest(base, i).toISOString());
        expect(day(r.purchaseDate)).toBe(day(addMonthForTest(new Date('2026-12-27T00:00:00.000Z'), i)));
        expect(r).toMatchObject({ recurrence: 'installment', installmentCount: 5, amount: '100.00', categoryId: rows[0]!.categoryId });
      });
      expect(rows.filter((r) => r.externalId !== null)).toHaveLength(1);
      expect(rows.filter((r) => r.status === 'paid')).toHaveLength(0);
    });

    it('a following 3/5 claims the projected row (no new row) and binds the external id', async () => {
      const { service, txRepo } = batchSetup();
      await run(service, { creates: [LOJA({ installmentNumber: 2 })] });
      const before = txRepo.store.size;
      const c3 = LOJA({ installmentNumber: 3 });
      const { results } = await run(service, { creates: [c3] });
      expect(results[0]).toMatchObject({ outcome: 'claimed_installment' });
      expect(results[0]?.matchedTransactionId).toBeDefined();
      expect(txRepo.store.size).toBe(before);
      expect((await rowByExternal(txRepo, c3.externalId))?.installmentNumber).toBe(3);
    });

    it('N1: 2/5 and 3/5 with the same purchase date/amount/description in one batch each exist once', async () => {
      const { service, txRepo } = batchSetup();
      const { results } = await run(service, {
        creates: [LOJA({ installmentNumber: 2 }), LOJA({ installmentNumber: 3 })],
      });
      expect(results.map((r) => r.outcome)).toEqual(['created', 'claimed_installment']);
      const numbers = all(txRepo).map((r) => r.installmentNumber).sort();
      expect(numbers).toEqual([2, 3, 4, 5]);
    });

    it('reuses parcels created by invoice import / manually (same description, amount, total, number)', async () => {
      const { service, txRepo } = batchSetup();
      const g = 'group-fatura';
      for (const n of [3, 4, 5]) {
        txRepo.store.set(`f${n}`, transactionEntity({
          id: `f${n}`, userId: USER_A, description: 'loja  y', amount: '100.00',
          recurrence: 'installment', groupId: g, installmentNumber: n, installmentCount: 5,
          accountId: null, creditCardId: CARD, source: 'imported', categoryId: CAT_EXPENSE,
          dueDate: new Date(Date.UTC(2027, n - 1, 10)),
        }));
      }
      const c3 = LOJA({ installmentNumber: 3 });
      const { results } = await run(service, { creates: [c3] });
      expect(results[0]).toMatchObject({ outcome: 'claimed_installment', matchedTransactionId: 'f3' });
      expect(txRepo.store.size).toBe(3);
      expect(txRepo.store.get('f3')?.externalId).toBe(c3.externalId);
      expect(results[0]?.projectedInstallments ?? []).toHaveLength(0);
    });

    it('delete of the reported parcel removes later parcels without external_id and not user-edited', async () => {
      const { service, txRepo } = batchSetup();
      const c2 = LOJA({ installmentNumber: 2 });
      const c3 = LOJA({ installmentNumber: 3 });
      await run(service, { creates: [c2, c3] }); // 2 reported, 3 claimed, 4/5 projected
      const four = all(txRepo).find((r) => r.installmentNumber === 4)!;
      txRepo.store.set(four.id, Object.assign(four, { userEditedAt: new Date() }));
      const { results } = await run(service, { deletes: [{ externalId: c2.externalId }] });
      expect(results[0]?.outcome).toBe('removed');
      expect(results[0]?.removedInstallmentIds).toHaveLength(1); // only #5
      const left = all(txRepo).map((r) => r.installmentNumber).sort();
      expect(left).toEqual([3, 4]); // 3 has external id, 4 user-edited
    });

    it('updating the reported parcel value does not change the future parcels', async () => {
      const { service, txRepo } = batchSetup();
      const c2 = LOJA({ installmentNumber: 2 });
      await run(service, { creates: [c2] });
      await run(service, {
        updates: [{ externalId: c2.externalId, description: 'LOJA Y', amount: '120.00', date: '2026-12-27' }],
      });
      const rows = all(txRepo);
      expect(rows.find((r) => r.installmentNumber === 2)?.amount).toBe('120.00');
      for (const n of [3, 4, 5]) expect(rows.find((r) => r.installmentNumber === n)?.amount).toBe('100.00');
    });

    it('installment data on an account create is ignored (stored as a single row)', async () => {
      const { service, txRepo } = batchSetup();
      const c = mk({ installmentNumber: 2, installmentCount: 5 });
      const { results } = await run(service, { creates: [c] });
      expect(results[0]?.projectedInstallments ?? []).toHaveLength(0);
      expect(txRepo.store.size).toBe(1);
      expect(await rowByExternal(txRepo, c.externalId)).toMatchObject({
        recurrence: 'single', installmentNumber: null, installmentCount: null, groupId: null,
      });
    });

    describe('Neon via Pluggy: description carries the parcel, date is the bill statement date', () => {
      const NEON = { closingDay: 3, dueDay: 11 }; // user-configured closing day is off by one vs the real statement (04)
      const parcel = (n: number, date: string, billPostDate: string) =>
        mkCard({ description: `MECANICA WEBER ${n}/10`, amount: '294.11', installmentNumber: n, installmentCount: 10, date, billPostDate });
      const byNumber = (txRepo: FakeTransactionRepo) =>
        all(txRepo).sort((a, b) => (a.installmentNumber ?? 0) - (b.installmentNumber ?? 0));

      it('the invoice comes from billPostDate, not from the (misconfigured) closing day', async () => {
        const { service, txRepo } = batchSetup([], NEON);
        // statement 04/dec: with closing day 3 the date alone would wrongly send it to the 11/jan invoice
        await run(service, { creates: [parcel(5, '2026-12-04', '2026-12-04')] });
        expect(day(byNumber(txRepo)[0]!.dueDate)).toBe('2026-12-11');
      });

      it('the bill of the next month claims the projected parcel: one parcel per month, no duplicates in january', async () => {
        const { service, txRepo } = batchSetup([], NEON);
        await run(service, { creates: [parcel(4, '2026-11-06', '2026-11-06')] });
        expect(byNumber(txRepo).map((r) => [r.installmentNumber, r.description, day(r.dueDate)])).toEqual([
          [4, 'MECANICA WEBER 4/10', '2026-11-11'],
          [5, 'MECANICA WEBER 5/10', '2026-12-11'],
          [6, 'MECANICA WEBER 6/10', '2027-01-11'],
          [7, 'MECANICA WEBER 7/10', '2027-02-11'],
          [8, 'MECANICA WEBER 8/10', '2027-03-11'],
          [9, 'MECANICA WEBER 9/10', '2027-04-11'],
          [10, 'MECANICA WEBER 10/10', '2027-05-11'],
        ]);

        const c5 = parcel(5, '2026-12-04', '2026-12-04');
        const { results } = await run(service, { creates: [c5] });

        expect(results[0]?.outcome).toBe('claimed_installment');
        const rows = byNumber(txRepo);
        expect(rows).toHaveLength(7); // nothing added
        expect(new Set(rows.map((r) => r.groupId)).size).toBe(1);
        expect(rows.filter((r) => day(r.dueDate)?.startsWith('2027-01'))).toHaveLength(1); // a single parcel in january
        expect(rows.find((r) => r.externalId === c5.externalId)?.installmentNumber).toBe(5);
      });

      it('bills already issued (statement date reached) create the parcel paid; later ones stay pending', async () => {
        const { service, txRepo } = batchSetup([], NEON);
        await run(service, { creates: [parcel(4, '2026-11-06', '2026-11-06')] });
        const rows = byNumber(txRepo);
        expect(rows[0]).toMatchObject({ installmentNumber: 4, status: 'paid' }); // statement 06/nov is in the past
        expect(rows.slice(1).every((r) => r.status === 'pending' || day(r.dueDate)! <= '2026-12-29')).toBe(true);
      });
    });

    describe('installment due date (Pluggy reports each parcel as a monthly charge dated in its own month)', () => {
      const CYCLE = { closingDay: 25, dueDay: 5 };
      const due = (txRepo: FakeTransactionRepo, n: number) =>
        day(all(txRepo).find((r) => r.installmentNumber === n)?.dueDate ?? null);
      const purchase = (txRepo: FakeTransactionRepo, n: number) =>
        day(all(txRepo).find((r) => r.installmentNumber === n)?.purchaseDate ?? null);

      it('the reported parcel lands in the invoice of its own date (no month shift); the rest follow monthly', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        // parcel 2/5 charged on 10/jan -> closes 25/jan -> invoice due 05/feb (NOT 05/mar)
        await run(service, { creates: [LOJA({ installmentNumber: 2, date: '2026-01-10' })] });
        expect([2, 3, 4, 5].map((n) => due(txRepo, n))).toEqual([
          '2026-02-05', '2026-03-05', '2026-04-05', '2026-05-05',
        ]);
        expect([2, 3, 4, 5].map((n) => purchase(txRepo, n))).toEqual([
          '2026-01-10', '2026-02-10', '2026-03-10', '2026-04-10',
        ]);
      });

      it('real case: Inter parcel 14/18 charged 28/nov (closing 29) is due 07/dec, 15/18 follows 07/jan', async () => {
        const { service, txRepo } = batchSetup([], { closingDay: 29, dueDay: 7 });
        await run(service, { creates: [LOJA({ installmentNumber: 14, installmentCount: 18, date: '2026-11-28' })] });
        expect([14, 15, 16, 18].map((n) => due(txRepo, n))).toEqual([
          '2026-12-07', '2027-01-07', '2027-02-07', '2027-04-07',
        ]);
      });

      it('a closing day after the due day still places the parcel in the invoice of its date', async () => {
        const { service, txRepo } = batchSetup([], { closingDay: 5, dueDay: 15 });
        await run(service, { creates: [LOJA({ installmentNumber: 1, date: '2026-01-03' })] });
        expect([1, 2, 3, 4, 5].map((n) => due(txRepo, n))).toEqual([
          '2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15',
        ]);
      });

      it('clamps end-of-month due days (due day 31)', async () => {
        const { service, txRepo } = batchSetup([], { closingDay: 20, dueDay: 31 });
        await run(service, { creates: [LOJA({ installmentNumber: 2, date: '2026-01-10' })] });
        // invoice of 10/jan is due 31/jan; each next parcel +1 month, clamped
        expect([2, 3, 4, 5].map((n) => due(txRepo, n))).toEqual([
          '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30',
        ]);
      });

      it('the next month\'s report claims the projected parcel, keeping its due date, and no parcel is duplicated', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        await run(service, { creates: [LOJA({ installmentNumber: 2, date: '2026-01-10' })] });
        const c3 = LOJA({ installmentNumber: 3, date: '2026-02-10' });
        const { results } = await run(service, { creates: [c3] });
        expect(results[0]?.outcome).toBe('claimed_installment');
        expect(all(txRepo)).toHaveLength(4);
        expect(due(txRepo, 3)).toBe('2026-03-05');
        expect((await rowByExternal(txRepo, c3.externalId))?.installmentNumber).toBe(3);
      });

      it('updating the description of a 3/5 parcel keeps its due date and purchase date', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        const c3 = LOJA({ installmentNumber: 3, date: '2026-01-10' });
        await run(service, { creates: [c3] });
        await run(service, {
          updates: [{ externalId: c3.externalId, description: 'LOJA Y LTDA', amount: '100.00', date: '2026-01-10' }],
        });
        const row = await rowByExternal(txRepo, c3.externalId);
        expect(row?.description).toBe('LOJA Y LTDA');
        expect(day(row?.dueDate ?? null)).toBe('2026-02-05');
        expect(day(row?.purchaseDate ?? null)).toBe('2026-01-10');
      });

      it('an update that changes the date of an installment parcel does not recompute its due date', async () => {
        const { service, txRepo } = batchSetup([], CYCLE);
        const c3 = LOJA({ installmentNumber: 3, date: '2026-01-10' });
        await run(service, { creates: [c3] });
        await run(service, {
          updates: [{ externalId: c3.externalId, description: 'LOJA Y', amount: '100.00', date: '2026-02-11' }],
        });
        const row = await rowByExternal(txRepo, c3.externalId);
        expect(day(row?.dueDate ?? null)).toBe('2026-02-05');
        expect(day(row?.purchaseDate ?? null)).toBe('2026-01-10');
      });
    });
  });
});

function addMonthForTest(date: Date, n: number): Date {
  const out = new Date(date.getTime());
  out.setUTCMonth(out.getUTCMonth() + n);
  return out;
}
