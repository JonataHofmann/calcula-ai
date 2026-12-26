import { DataSource, type Repository } from 'typeorm';
import { CardsService } from './cards.service';
import { CreditCardEntity } from './entities/credit-card.entity';
import { TransactionEntity } from '../transactions/entities/transaction.entity';

/**
 * Integration test of `CardsService.getOverview` against a real Postgres (numeric sums, timestamptz
 * `Between` window, user scoping). Gated behind TEST_DATABASE_URL like the other *.int.spec.ts files.
 */
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';
const CARD_A = '33333333-3333-3333-3333-333333333333';
const CARD_B = '44444444-4444-4444-4444-444444444444';
const CATEGORY = '55555555-5555-5555-5555-555555555555';
const NOW = new Date('2026-11-15T12:00:00.000Z');
const at = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const stamp = at(2026, 1, 1);

maybe('CardsService.getOverview (integration)', () => {
  let dataSource: DataSource;
  let service: CardsService;
  let txRepo: Repository<TransactionEntity>;
  let n = 0;

  async function seed(over: Partial<TransactionEntity>): Promise<void> {
    n += 1;
    await txRepo.insert(
      Object.assign(new TransactionEntity(), {
        id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
        userId: USER_A,
        description: `tx ${n}`,
        originalDescription: null,
        purchaseDate: null,
        dueDate: at(2026, 11, 10),
        amount: '100.00',
        effectiveAmount: null,
        recurrence: 'single',
        effectiveDate: null,
        type: 'expense',
        notes: null,
        status: 'pending',
        endDate: null,
        installmentCount: null,
        installmentNumber: null,
        groupId: null,
        categoryId: CATEGORY,
        accountId: null,
        creditCardId: CARD_A,
        source: 'manual',
        externalId: null,
        createdAt: stamp,
        updatedAt: stamp,
        ...over,
      }),
    );
  }

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url,
      entities: [CreditCardEntity, TransactionEntity],
      synchronize: true,
      dropSchema: true,
    });
    await dataSource.initialize();
    txRepo = dataSource.getRepository(TransactionEntity);
    service = new CardsService(dataSource.getRepository(CreditCardEntity), txRepo);
    const card = (id: string, userId: string, name: string) =>
      Object.assign(new CreditCardEntity(), {
        id,
        userId,
        name,
        lastDigits: '1234',
        dueDay: 10,
        closingDay: 3,
        limit: '5000.00',
        brandId: 'visa',
        createdAt: stamp,
        updatedAt: stamp,
      });
    await dataSource
      .getRepository(CreditCardEntity)
      .save([card(CARD_A, USER_A, 'Nubank'), card(CARD_B, USER_B, 'Do B')]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await txRepo.clear();
  });

  it('computes invoice, limit and installments for the caller only', async () => {
    await seed({ amount: '300.00' });
    await seed({ amount: '100.00', status: 'paid', effectiveDate: at(2026, 11, 10) });
    await seed({
      amount: '200.00',
      recurrence: 'installment',
      installmentNumber: 1,
      installmentCount: 2,
    });
    await seed({
      amount: '200.00',
      recurrence: 'installment',
      installmentNumber: 2,
      installmentCount: 2,
      dueDate: at(2026, 12, 10),
    });
    await seed({ userId: USER_B, creditCardId: CARD_B, amount: '999.00' });

    const res = await service.getOverview(USER_A, {}, NOW);
    expect(res.cards).toHaveLength(1);
    const [c] = res.cards;
    expect(c?.id).toBe(CARD_A);
    expect(c?.openInvoice).toMatchObject({
      month: '2026-11',
      total: '600.00',
      dueDate: '2026-11-10T00:00:00.000Z',
      closingDate: '2026-11-03T00:00:00.000Z',
    });
    expect(c?.limitUsed).toBe('700.00');
    expect(c?.limitAvailable).toBe('4300.00');
    expect(c?.upcomingInstallments.monthTotal).toBe('200.00');
    expect(c?.upcomingInstallments.nextMonthsTotal[0]).toEqual({ month: '2026-12', total: '200.00' });

    const b = await service.getOverview(USER_B, {}, NOW);
    expect(b.cards.map((x) => x.id)).toEqual([CARD_B]);
    expect(b.cards[0]?.limitUsed).toBe('999.00');
  });
});
