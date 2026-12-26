import { DataSource, type Repository } from 'typeorm';
import { AccountsService } from './accounts.service';
import { AccountEntity } from './entities/account.entity';
import { TransactionEntity } from '../transactions/entities/transaction.entity';

/**
 * Integration test of `AccountsService.getOverview` against a real Postgres (numeric sums,
 * timestamptz month window, user scoping). Gated behind TEST_DATABASE_URL like the other int specs.
 */
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';
const ACC_A = '33333333-3333-3333-3333-333333333333';
const ACC_B = '44444444-4444-4444-4444-444444444444';
const CATEGORY = '55555555-5555-5555-5555-555555555555';
const AS_OF = '2026-11-15T12:00:00.000Z';
const at = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const stamp = at(2026, 1, 1);

maybe('AccountsService.getOverview (integration)', () => {
  let dataSource: DataSource;
  let service: AccountsService;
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
        dueDate: at(2026, 11, 5),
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
        accountId: ACC_A,
        creditCardId: null,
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
      entities: [AccountEntity, TransactionEntity],
      synchronize: true,
      dropSchema: true,
    });
    await dataSource.initialize();
    txRepo = dataSource.getRepository(TransactionEntity);
    service = new AccountsService(dataSource.getRepository(AccountEntity), txRepo);
    const account = (id: string, userId: string, name: string) =>
      Object.assign(new AccountEntity(), {
        id,
        userId,
        name,
        bankId: 'itau',
        icon: 'bank',
        color: 'primary',
        createdAt: stamp,
        updatedAt: stamp,
      });
    await dataSource
      .getRepository(AccountEntity)
      .save([account(ACC_A, USER_A, 'Itaú'), account(ACC_B, USER_B, 'Do B')]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await txRepo.clear();
  });

  it('computes position and pending of the month for the caller only', async () => {
    await seed({ type: 'income', amount: '5000.00', status: 'paid', effectiveDate: at(2026, 11, 5) });
    await seed({ amount: '1200.50', status: 'paid', effectiveDate: at(2026, 11, 10) });
    await seed({ amount: '300.00', status: 'paid', effectiveDate: at(2026, 11, 20) }); // after asOf
    await seed({ amount: '120.10', dueDate: at(2026, 11, 28) }); // pending this month
    await seed({ type: 'income', amount: '800.00', dueDate: at(2026, 11, 29) });
    await seed({ amount: '999.00', dueDate: at(2026, 12, 1) }); // other month
    await seed({ userId: USER_B, accountId: ACC_B, type: 'income', amount: '777.00', status: 'paid', effectiveDate: at(2026, 11, 5) });

    const a = await service.getOverview(USER_A, { asOf: AS_OF });
    expect(a.accounts).toHaveLength(1);
    expect(a.accounts[0]).toMatchObject({
      id: ACC_A,
      position: '3799.50',
      pendingIncomeThisMonth: '800.00',
      pendingExpenseThisMonth: '120.10',
    });

    const b = await service.getOverview(USER_B, { asOf: AS_OF });
    expect(b.accounts.map((x) => x.id)).toEqual([ACC_B]);
    expect(b.accounts[0]?.position).toBe('777.00');
  });
});
