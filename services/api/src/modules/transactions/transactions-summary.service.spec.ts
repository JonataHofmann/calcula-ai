import { BadRequestException } from '@nestjs/common';
import { summaryQuerySchema, type SummaryQuery } from '@finance/contracts';
import { TransactionsService } from './transactions.service';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import {
  accountRow,
  cardRow,
  categoryRow,
  makeFakeAccountRepo,
  makeFakeCategoryRepo,
  makeFakeCreditCardRepo,
  makeFakeProjectionEstimateRepo,
  makeFakeTransactionRepo,
  transactionEntity,
  USER_A,
  USER_B,
} from './__testing__/in-memory-repositories';
import type { TransactionEntity } from './entities/transaction.entity';

/**
 * Unit specs for `TransactionsService.getSummary` (GET /transactions/summary): window by due date,
 * grouping, shares, limit/truncated and per-user scoping, over user-scoped in-memory fakes.
 */

const CAT_FOOD = '00000000-0000-4000-8000-0000000000f1';
const CAT_FUEL = '00000000-0000-4000-8000-0000000000f2';
const CAT_SALARY = '00000000-0000-4000-8000-0000000000f3';
const ACC_1 = '00000000-0000-4000-8000-0000000000a1';
const ACC_2 = '00000000-0000-4000-8000-0000000000a2';
const CARD = '00000000-0000-4000-8000-0000000000c1';

function setup(rows: TransactionEntity[]) {
  const txRepo = makeFakeTransactionRepo(rows);
  const service = new TransactionsService(
    txRepo,
    makeFakeCategoryRepo([
      categoryRow({ id: CAT_FOOD, type: 'expense', name: 'Mercado' }),
      categoryRow({ id: CAT_FUEL, type: 'expense', name: 'Combustível' }),
      categoryRow({ id: CAT_SALARY, type: 'income', name: 'Salário' }),
    ]),
    makeFakeAccountRepo([
      Object.assign(accountRow(ACC_1, USER_A), { name: 'Itaú' }),
      Object.assign(accountRow(ACC_2, USER_A), { name: 'Nubank' }),
      Object.assign(accountRow('acc-b', USER_B), { name: 'Conta do B' }),
    ]),
    makeFakeCreditCardRepo([Object.assign(cardRow(CARD, USER_A), { name: 'Visa' })]),
    makeFakeProjectionEstimateRepo(),
  );
  return { service, txRepo };
}

const q = (over: Record<string, unknown> = {}): SummaryQuery =>
  summaryQuerySchema.parse({ from: '2026-10', to: '2026-12', ...over });

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const tx = (over: Partial<TransactionEntity>) => transactionEntity(over);

/** Fixture: Oct–Dec 2026 + out-of-window rows + another user's rows. */
function fixture(): TransactionEntity[] {
  return [
    tx({ dueDate: d('2026-10-05'), amount: '100.00', categoryId: CAT_FOOD, accountId: ACC_1 }),
    tx({ dueDate: d('2026-11-05'), amount: '200.50', categoryId: CAT_FOOD, accountId: ACC_1 }),
    tx({ dueDate: d('2026-11-20'), amount: '50.25', categoryId: CAT_FUEL, accountId: ACC_2 }),
    tx({
      dueDate: d('2026-12-31'),
      amount: '300.00',
      categoryId: CAT_FUEL,
      accountId: null,
      creditCardId: CARD,
    }),
    tx({
      dueDate: d('2026-11-01'),
      amount: '1000.00',
      type: 'income',
      categoryId: CAT_SALARY,
      accountId: ACC_1,
    }),
    // outside the window
    tx({ dueDate: d('2026-09-30'), amount: '999.00', categoryId: CAT_FOOD }),
    tx({ dueDate: d('2027-01-01'), amount: '999.00', categoryId: CAT_FOOD }),
    // other user
    tx({ userId: USER_B, dueDate: d('2026-11-05'), amount: '777.00', categoryId: CAT_FOOD, accountId: 'acc-b' }),
  ];
}

describe('TransactionsService.getSummary', () => {
  it('computes totals over the due-date window (inclusive months) for the user only', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q());
    expect(res.period).toEqual({ from: '2026-10', to: '2026-12' });
    expect(res.totals).toEqual({ income: '1000.00', expense: '650.75', net: '349.25' });
  });

  it('groups by category (default), ordered by total desc, with share of the expense total', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q());
    expect(res.groupBy).toBe('category');
    expect(res.groups).toEqual([
      { key: CAT_FUEL, label: 'Combustível', total: '350.25', share: '53.8', count: 2 },
      { key: CAT_FOOD, label: 'Mercado', total: '300.50', share: '46.2', count: 2 },
    ]);
    expect(res.truncated).toBe(false);
  });

  it('type=income summarises income rows; share is over the income total', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q({ type: 'income' }));
    expect(res.groups).toEqual([
      { key: CAT_SALARY, label: 'Salário', total: '1000.00', share: '100.0', count: 1 },
    ]);
  });

  it('groups by month chronologically', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q({ groupBy: 'month' }));
    expect(res.groups.map((g) => [g.key, g.total, g.count])).toEqual([
      ['2026-10', '100.00', 1],
      ['2026-11', '250.75', 2],
      ['2026-12', '300.00', 1],
    ]);
  });

  it('groups by account (card rows have no account and are left out of groups, not of totals)', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q({ groupBy: 'account' }));
    expect(res.groups.map((g) => [g.label, g.total])).toEqual([
      ['Itaú', '300.50'],
      ['Nubank', '50.25'],
    ]);
    expect(res.totals.expense).toBe('650.75');
  });

  it('groups by card', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q({ groupBy: 'card' }));
    expect(res.groups).toEqual([
      { key: CARD, label: 'Visa', total: '300.00', share: '46.1', count: 1 },
    ]);
  });

  it('applies categoryId / accountId / creditCardId filters', async () => {
    const { service } = setup(fixture());
    const byCat = await service.getSummary(USER_A, q({ categoryId: CAT_FOOD }));
    expect(byCat.totals.expense).toBe('300.50');
    const byAcc = await service.getSummary(USER_A, q({ accountId: ACC_2 }));
    expect(byAcc.totals.expense).toBe('50.25');
    const byCard = await service.getSummary(USER_A, q({ creditCardId: CARD }));
    expect(byCard.totals.expense).toBe('300.00');
  });

  it('limit cuts groups after ordering and flags truncated', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_A, q({ limit: 1 }));
    expect(res.groups).toHaveLength(1);
    expect(res.groups[0]?.key).toBe(CAT_FUEL);
    expect(res.truncated).toBe(true);
  });

  it('returns zeros and share 0.0 when nothing matches', async () => {
    const { service } = setup([]);
    const res = await service.getSummary(USER_A, q());
    expect(res.totals).toEqual({ income: '0.00', expense: '0.00', net: '0.00' });
    expect(res.groups).toEqual([]);
    expect(res.truncated).toBe(false);
  });

  it('never includes rows from another user', async () => {
    const { service } = setup(fixture());
    const res = await service.getSummary(USER_B, q());
    expect(res.totals.expense).toBe('777.00');
    expect(res.groups).toHaveLength(1);
  });

  it('totals match the monthly listing (same rows) for the same window', async () => {
    const { service } = setup(fixture());
    const listed = await service.list(USER_A, {
      dueFrom: '2026-10-01T00:00:00.000Z',
      dueTo: '2026-12-31T23:59:59.999Z',
      sort: 'dueDate',
      order: 'asc',
    });
    const sum = (type: string) =>
      listed.filter((t) => t.type === type).reduce((s, t) => s + Math.round(Number(t.amount) * 100), 0);
    const res = await service.getSummary(USER_A, q());
    expect(res.totals.expense).toBe((sum('expense') / 100).toFixed(2));
    expect(res.totals.income).toBe((sum('income') / 100).toFixed(2));
  });
});

describe('summaryQuerySchema via ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(summaryQuerySchema);

  it('rejects a range longer than 24 months with 400', () => {
    expect(() => pipe.transform({ from: '2024-01', to: '2026-02' })).toThrow(BadRequestException);
  });

  it('accepts exactly 24 months and applies defaults', () => {
    const parsed = pipe.transform({ from: '2025-01', to: '2026-12' });
    expect(parsed.groupBy).toBe('category');
    expect(parsed.limit).toBe(20);
  });

  it('rejects limit above 50', () => {
    expect(() => pipe.transform({ from: '2026-01', to: '2026-02', limit: '51' })).toThrow(
      BadRequestException,
    );
  });
});
