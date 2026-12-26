import { DataSource, type Repository } from 'typeorm';
import { summaryQuerySchema } from '@finance/contracts';
import { TransactionsService } from './transactions.service';
import { TransactionEntity } from './entities/transaction.entity';
import { ProjectionEstimateEntity } from './entities/projection-estimate.entity';
import { CategoryEntity } from '../categories/entities/category.entity';
import { AccountEntity } from '../accounts/entities/account.entity';
import { CreditCardEntity } from '../cards/entities/credit-card.entity';
import { toCents } from './recurrence';

/**
 * Integration test of `TransactionsService.getSummary` against a real Postgres (numeric/timestamptz
 * mappings and the SQL window/filters). Two users: the summary must never include the other user's
 * rows and its totals must equal the monthly listing of the same period. Gated behind
 * TEST_DATABASE_URL like the other *.int.spec.ts files.
 */
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '55555555-5555-5555-5555-555555555555';
const CAT_FOOD = '22222222-2222-2222-2222-222222222222';
const CAT_SALARY = '44444444-4444-4444-4444-444444444444';
const ACC_A = '33333333-3333-3333-3333-333333333333';
const ACC_B = '88888888-8888-8888-8888-888888888888';

const at = (y: number, m: number, day: number) => new Date(Date.UTC(y, m - 1, day));
const stamp = at(2026, 1, 1);

maybe('TransactionsService.getSummary (integration)', () => {
  let dataSource: DataSource;
  let service: TransactionsService;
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
        categoryId: CAT_FOOD,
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
      entities: [
        TransactionEntity,
        ProjectionEstimateEntity,
        CategoryEntity,
        AccountEntity,
        CreditCardEntity,
      ],
      synchronize: true,
      dropSchema: true,
    });
    await dataSource.initialize();
    txRepo = dataSource.getRepository(TransactionEntity);
    service = new TransactionsService(
      txRepo,
      dataSource.getRepository(CategoryEntity),
      dataSource.getRepository(AccountEntity),
      dataSource.getRepository(CreditCardEntity),
      dataSource.getRepository(ProjectionEstimateEntity),
    );
    const category = (id: string, type: 'expense' | 'income', name: string) =>
      Object.assign(new CategoryEntity(), {
        id,
        ownerId: null,
        parentId: null,
        name,
        type,
        icon: 'tag',
        color: 'primary',
        isSystem: true,
        createdAt: stamp,
        updatedAt: stamp,
      });
    await dataSource
      .getRepository(CategoryEntity)
      .save([category(CAT_FOOD, 'expense', 'Mercado'), category(CAT_SALARY, 'income', 'Salário')]);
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
      .save([account(ACC_A, USER_A, 'Itaú'), account(ACC_B, USER_B, 'Conta do B')]);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await txRepo.clear();
  });

  it('never includes rows from another user and keeps the window by due date', async () => {
    await seed({ dueDate: at(2026, 10, 5), amount: '100.00' });
    await seed({ dueDate: at(2026, 12, 31), amount: '50.50' });
    await seed({ dueDate: at(2026, 9, 30), amount: '999.00' }); // before window
    await seed({ dueDate: at(2027, 1, 1), amount: '999.00' }); // after window
    await seed({ userId: USER_B, accountId: ACC_B, dueDate: at(2026, 11, 5), amount: '777.00' });

    const q = summaryQuerySchema.parse({ from: '2026-10', to: '2026-12' });
    const a = await service.getSummary(USER_A, q);
    expect(a.totals.expense).toBe('150.50');
    expect(a.groups).toEqual([
      { key: CAT_FOOD, label: 'Mercado', total: '150.50', share: '100.0', count: 2 },
    ]);

    const b = await service.getSummary(USER_B, q);
    expect(b.totals.expense).toBe('777.00');
  });

  it('totals equal the monthly listing of the same period', async () => {
    await seed({ dueDate: at(2026, 11, 2), amount: '10.10' });
    await seed({ dueDate: at(2026, 11, 20), amount: '20.20', status: 'paid', effectiveDate: at(2026, 11, 20) });
    await seed({
      dueDate: at(2026, 11, 3),
      amount: '5000.00',
      type: 'income',
      categoryId: CAT_SALARY,
    });

    const summary = await service.getSummary(
      USER_A,
      summaryQuerySchema.parse({ from: '2026-11', to: '2026-11' }),
    );
    const listed = await service.list(USER_A, {
      dueFrom: at(2026, 11, 1).toISOString(),
      dueTo: new Date(at(2026, 12, 1).getTime() - 1).toISOString(),
      sort: 'dueDate',
      order: 'asc',
    });
    const cents = (type: string) =>
      listed.filter((t) => t.type === type).reduce((s, t) => s + toCents(t.amount), 0);
    expect(toCents(summary.totals.expense)).toBe(cents('expense'));
    expect(toCents(summary.totals.income)).toBe(cents('income'));
    expect(summary.totals.net).toBe('4969.70');
  });
});
