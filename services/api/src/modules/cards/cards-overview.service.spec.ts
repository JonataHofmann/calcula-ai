import { FindOperator, type Repository } from 'typeorm';
import { cardsOverviewQuerySchema } from '@finance/contracts';
import { CardsService } from './cards.service';
import { CreditCardEntity } from './entities/credit-card.entity';
import { TransactionEntity } from '../transactions/entities/transaction.entity';
import { transactionEntity } from '../transactions/__testing__/in-memory-repositories';

/**
 * Unit specs for `CardsService.getOverview` (GET /cards/overview): open invoice by billing cycle,
 * limit used/available, installments of the month and next months, per-user isolation.
 */

const USER_A = 'user-a';
const USER_B = 'user-b';
const CARD_1 = 'card-1'; // closing 3 / due 10
const CARD_2 = 'card-2'; // closing 25 / due 5
const CARD_B = 'card-b';
const NOW = new Date('2026-11-15T12:00:00.000Z');

function cardEntity(over: Partial<CreditCardEntity>): CreditCardEntity {
  return Object.assign(new CreditCardEntity(), {
    id: CARD_1,
    userId: USER_A,
    name: 'Nubank',
    lastDigits: '1234',
    dueDay: 10,
    closingDay: 3,
    limit: '5000.00',
    brandId: 'visa',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...over,
  });
}

function makeCardRepo(seed: CreditCardEntity[]): Repository<CreditCardEntity> {
  return {
    async find(opts: { where: { userId: string } }) {
      return seed
        .filter((c) => c.userId === opts.where.userId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    },
  } as unknown as Repository<CreditCardEntity>;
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
  transactionEntity({ accountId: null, creditCardId: CARD_1, categoryId: 'cat-1', ...over });

function fixture(): TransactionEntity[] {
  return [
    // invoice of 2026-11 (due 10/Nov): pending 300 + paid 100 - refund 50 + installment 200
    row({ dueDate: d('2026-11-10'), amount: '300.00' }),
    row({ dueDate: d('2026-11-10'), amount: '100.00', status: 'paid', effectiveDate: d('2026-11-10') }),
    row({ dueDate: d('2026-11-10'), amount: '50.00', type: 'income' }),
    row({ dueDate: d('2026-11-10'), amount: '200.00', recurrence: 'installment', installmentNumber: 1, installmentCount: 4 }),
    // future installments
    row({ dueDate: d('2026-12-10'), amount: '200.00', recurrence: 'installment', installmentNumber: 2, installmentCount: 4 }),
    row({ dueDate: d('2027-01-10'), amount: '200.00', recurrence: 'installment', installmentNumber: 3, installmentCount: 4 }),
    row({ dueDate: d('2027-06-10'), amount: '200.00', recurrence: 'installment', installmentNumber: 4, installmentCount: 4 }),
    // overdue pending (uses limit, not in the invoice); older paid does not use limit
    row({ dueDate: d('2026-09-10'), amount: '400.00' }),
    row({ dueDate: d('2026-10-10'), amount: '900.00', status: 'paid', effectiveDate: d('2026-10-10') }),
    // account row (not a card line) and another user's card line
    transactionEntity({ dueDate: d('2026-11-10'), amount: '123.00', accountId: 'acc-1', creditCardId: null }),
    transactionEntity({ userId: USER_B, accountId: null, creditCardId: CARD_B, dueDate: d('2026-11-10'), amount: '999.00' }),
  ];
}

function setup(txs = fixture()) {
  const service = new CardsService(
    makeCardRepo([
      cardEntity({ id: CARD_1 }),
      cardEntity({
        id: CARD_2,
        name: 'Itaú',
        lastDigits: '9999',
        closingDay: 25,
        dueDay: 5,
        limit: '1000.00',
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      }),
      cardEntity({ id: CARD_B, userId: USER_B, name: 'Do B' }),
    ]),
    makeTxRepo(txs),
  );
  return service;
}

const q = (over: Record<string, unknown> = {}) => cardsOverviewQuerySchema.parse(over);

describe('CardsService.getOverview', () => {
  it('returns only the caller cards, oldest first', async () => {
    const res = await setup().getOverview(USER_A, q(), NOW);
    expect(res.cards.map((c) => c.id)).toEqual([CARD_1, CARD_2]);
    expect(JSON.stringify(res)).not.toContain('Do B');
  });

  it('open invoice uses the billing cycle: month, closing and due dates', async () => {
    const res = await setup().getOverview(USER_A, q({ month: '2026-11' }), NOW);
    const [c1, c2] = res.cards;
    expect(c1?.openInvoice).toMatchObject({
      month: '2026-11',
      closingDate: '2026-11-03T00:00:00.000Z',
      dueDate: '2026-11-10T00:00:00.000Z',
    });
    expect(c2?.openInvoice).toMatchObject({
      month: '2026-11',
      closingDate: '2026-10-25T00:00:00.000Z',
      dueDate: '2026-11-05T00:00:00.000Z',
    });
  });

  it('defaults the month to the current one', async () => {
    const res = await setup().getOverview(USER_A, q(), NOW);
    expect(res.cards[0]?.openInvoice.month).toBe('2026-11');
  });

  it('invoice total is the whole invoice (paid and pending, refunds subtract)', async () => {
    const res = await setup().getOverview(USER_A, q({ month: '2026-11' }), NOW);
    expect(res.cards[0]?.openInvoice.total).toBe('550.00');
    expect(res.cards[1]?.openInvoice.total).toBe('0.00');
  });

  it('limit used is the pending card commitments of every month; available = limit - used', async () => {
    const res = await setup().getOverview(USER_A, q({ month: '2026-11' }), NOW);
    const c1 = res.cards[0];
    expect(c1?.limit).toBe('5000.00');
    expect(c1?.limitUsed).toBe('1450.00');
    expect(c1?.limitAvailable).toBe('3550.00');
    expect(res.cards[1]).toMatchObject({ limitUsed: '0.00', limitAvailable: '1000.00' });
  });

  it('available can go negative when the limit is exceeded', async () => {
    const service = new CardsService(
      makeCardRepo([cardEntity({ limit: '100.00' })]),
      makeTxRepo([row({ dueDate: d('2026-11-10'), amount: '250.00' })]),
    );
    const res = await service.getOverview(USER_A, q({ month: '2026-11' }), NOW);
    expect(res.cards[0]).toMatchObject({ limitUsed: '250.00', limitAvailable: '-150.00' });
  });

  it('installments: month total plus the next 6 months (zeros included)', async () => {
    const res = await setup().getOverview(USER_A, q({ month: '2026-11' }), NOW);
    expect(res.cards[0]?.upcomingInstallments).toEqual({
      monthTotal: '200.00',
      nextMonthsTotal: [
        { month: '2026-12', total: '200.00' },
        { month: '2027-01', total: '200.00' },
        { month: '2027-02', total: '0.00' },
        { month: '2027-03', total: '0.00' },
        { month: '2027-04', total: '0.00' },
        { month: '2027-05', total: '0.00' },
      ],
    });
  });

  it('is isolated per user', async () => {
    const res = await setup().getOverview(USER_B, q({ month: '2026-11' }), NOW);
    expect(res.cards).toHaveLength(1);
    expect(res.cards[0]).toMatchObject({ id: CARD_B, limitUsed: '999.00' });
  });

  it('returns an empty list for a user without cards', async () => {
    const res = await setup().getOverview('nobody', q(), NOW);
    expect(res.cards).toEqual([]);
  });
});
