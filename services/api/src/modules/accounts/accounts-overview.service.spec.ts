import { FindOperator, type Repository } from 'typeorm';
import { accountsOverviewQuerySchema } from '@finance/contracts';
import { AccountsService } from './accounts.service';
import { AccountEntity } from './entities/account.entity';
import { TransactionEntity } from '../transactions/entities/transaction.entity';
import { toCents } from '../transactions/recurrence';
import { transactionEntity } from '../transactions/__testing__/in-memory-repositories';

/**
 * Unit specs for `AccountsService.getOverview` (GET /accounts/overview).
 *
 * `position` (T040): cash actually moved = sum of signed amounts (income +, expense -) of the account's
 * PAID transactions with effectiveDate <= asOf (amount = effectiveAmount ?? amount). There is no opening
 * balance on accounts. Pending items are reported apart (pending*ThisMonth) and never enter `position`.
 */

const USER_A = 'user-a';
const USER_B = 'user-b';
const ACC_1 = 'acc-1';
const ACC_2 = 'acc-2';
const ACC_B = 'acc-b';
const AS_OF = '2026-11-15T12:00:00.000Z';

function accountEntity(id: string, userId: string, name: string, createdAt: string): AccountEntity {
  return Object.assign(new AccountEntity(), {
    id,
    userId,
    name,
    bankId: 'itau',
    icon: 'bank',
    color: 'primary',
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  });
}

function makeAccountRepo(seed: AccountEntity[]): Repository<AccountEntity> {
  return {
    async find(opts: { where: { userId: string } }) {
      return seed
        .filter((a) => a.userId === opts.where.userId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },
  } as unknown as Repository<AccountEntity>;
}

/** Honours plain equality and `Between` — the only operators the overview queries use. */
function makeTxRepo(seed: TransactionEntity[]): Repository<TransactionEntity> {
  return {
    async find(opts: { where: Record<string, unknown> }) {
      return seed.filter((row) =>
        Object.entries(opts.where).every(([key, cond]) => {
          const value = (row as unknown as Record<string, unknown>)[key];
          if (cond instanceof FindOperator) {
            const [from, to] = cond.value as [Date, Date];
            return (
              cond.type === 'between' &&
              (value as Date).getTime() >= from.getTime() &&
              (value as Date).getTime() <= to.getTime()
            );
          }
          return value === cond;
        }),
      );
    },
  } as unknown as Repository<TransactionEntity>;
}

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const row = (over: Partial<TransactionEntity>) =>
  transactionEntity({ accountId: ACC_1, creditCardId: null, ...over });
const paid = (over: Partial<TransactionEntity>) =>
  row({ status: 'paid', effectiveDate: over.dueDate ?? d('2026-11-01'), ...over });

function setup(txs: TransactionEntity[]) {
  return new AccountsService(
    makeAccountRepo([
      accountEntity(ACC_1, USER_A, 'Itaú', '2026-01-01T00:00:00.000Z'),
      accountEntity(ACC_2, USER_A, 'Nubank', '2026-02-01T00:00:00.000Z'),
      accountEntity(ACC_B, USER_B, 'Do B', '2026-01-01T00:00:00.000Z'),
    ]),
    makeTxRepo(txs),
  );
}

const q = (asOf?: string) => accountsOverviewQuerySchema.parse(asOf ? { asOf } : {});

describe('AccountsService.getOverview', () => {
  it('returns only the caller accounts, oldest first, with bank and name', async () => {
    const res = await setup([]).getOverview(USER_A, q(AS_OF));
    expect(res.accounts.map((a) => [a.id, a.name, a.bankId])).toEqual([
      [ACC_1, 'Itaú', 'itau'],
      [ACC_2, 'Nubank', 'itau'],
    ]);
  });

  it('position = paid income - paid expense up to asOf (no opening balance)', async () => {
    const res = await setup([
      paid({ type: 'income', amount: '5000.00', dueDate: d('2026-11-05') }),
      paid({ type: 'expense', amount: '1200.50', dueDate: d('2026-11-10') }),
      paid({ type: 'expense', amount: '300.00', dueDate: d('2026-09-10') }),
      paid({ type: 'expense', amount: '50.00', dueDate: d('2026-11-01'), accountId: ACC_2 }),
    ]).getOverview(USER_A, q(AS_OF));
    expect(res.accounts[0]?.position).toBe('3499.50');
    expect(res.accounts[1]?.position).toBe('-50.00');
  });

  it('uses effectiveAmount when paid for a different value, and effectiveDate for the cutoff', async () => {
    const res = await setup([
      paid({ type: 'expense', amount: '100.00', effectiveAmount: '90.00', dueDate: d('2026-11-05') }),
      // due before asOf but effectuated after it: not yet moved
      paid({ type: 'expense', amount: '40.00', dueDate: d('2026-11-01'), effectiveDate: d('2026-11-20') }),
    ]).getOverview(USER_A, q(AS_OF));
    expect(res.accounts[0]?.position).toBe('-90.00');
  });

  it('pending items never enter position; pending of the asOf month are summed by type', async () => {
    const res = await setup([
      row({ type: 'income', amount: '800.00', dueDate: d('2026-11-28') }),
      row({ type: 'expense', amount: '120.10', dueDate: d('2026-11-02') }),
      row({ type: 'expense', amount: '30.00', dueDate: d('2026-11-30') }),
      row({ type: 'expense', amount: '999.00', dueDate: d('2026-10-30') }), // other month
      row({ type: 'expense', amount: '999.00', dueDate: d('2026-12-01') }), // other month
    ]).getOverview(USER_A, q(AS_OF));
    expect(res.accounts[0]).toMatchObject({
      position: '0.00',
      pendingIncomeThisMonth: '800.00',
      pendingExpenseThisMonth: '150.10',
    });
  });

  it('ignores card lines (no accountId)', async () => {
    const res = await setup([
      paid({ amount: '70.00', accountId: null, creditCardId: 'card-1', dueDate: d('2026-11-05') }),
    ]).getOverview(USER_A, q(AS_OF));
    expect(res.accounts.every((a) => a.position === '0.00')).toBe(true);
  });

  it('is isolated per user', async () => {
    const txs = [
      paid({ type: 'income', amount: '10.00', dueDate: d('2026-11-05') }),
      paid({ userId: USER_B, accountId: ACC_B, type: 'income', amount: '777.00', dueDate: d('2026-11-05') }),
    ];
    const a = await setup(txs).getOverview(USER_A, q(AS_OF));
    expect(a.accounts.map((x) => x.id)).toEqual([ACC_1, ACC_2]);
    expect(JSON.stringify(a)).not.toContain('777.00');
    const b = await setup(txs).getOverview(USER_B, q(AS_OF));
    expect(b.accounts).toHaveLength(1);
    expect(b.accounts[0]?.position).toBe('777.00');
  });

  it('defaults asOf to now', async () => {
    const res = await setup([
      paid({ type: 'income', amount: '10.00', dueDate: d('2020-01-01') }),
    ]).getOverview(USER_A, q());
    expect(res.accounts[0]?.position).toBe('10.00');
  });

  /**
   * Equivalence with the rule in apps/web/features/dashboard/dashboard-view.tsx (`yearBalanceCents`):
   * sum(income) - sum(expense) of `amount` in cents. For settled rows the overview position must equal it.
   */
  it('matches the dashboard balance rule on settled rows', async () => {
    const rows = [
      paid({ type: 'income', amount: '2500.75', dueDate: d('2026-03-05') }),
      paid({ type: 'income', amount: '100.00', dueDate: d('2026-08-05') }),
      paid({ type: 'expense', amount: '999.99', dueDate: d('2026-05-05') }),
      paid({ type: 'expense', amount: '0.01', dueDate: d('2026-11-05') }),
    ];
    const dashboardCents = rows.reduce(
      (sum, t) => sum + (t.type === 'income' ? toCents(t.amount) : -toCents(t.amount)),
      0,
    );
    const res = await setup(rows).getOverview(USER_A, q(AS_OF));
    expect(toCents(res.accounts[0]?.position ?? '0')).toBe(dashboardCents);
  });
});
