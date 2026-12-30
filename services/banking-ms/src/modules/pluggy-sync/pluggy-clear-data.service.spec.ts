import { Logger } from '@nestjs/common';
import { TransactionsApiError } from '../bank-connections/errors';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggyClearDataService } from './pluggy-clear-data.service';
import { FakeTransactionsImporter, asRepo, makeRepo } from './__testing__/fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

type Imp = PluggyImportedTransactionEntity & Record<string, unknown>;
type Cfg = PluggySyncConfigEntity & Record<string, unknown>;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup() {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  const configs = makeRepo<Cfg>();
  const imported = makeRepo<Imp>();
  const importer = new FakeTransactionsImporter();
  const service = new PluggyClearDataService(asRepo(configs) as never, asRepo(imported) as never, importer);
  return {
    configs,
    imported,
    importer,
    service,
    async seedConfig(userId = USER_A, o: Partial<Cfg> = {}) {
      await configs.save({ id: `cfg-${userId}`, userId, runningRunId: null, runningSince: null, ...o } as never);
    },
    async seedTracked(n: number, userId = USER_A, state: Imp['state'] = 'active') {
      await imported.save({
        id: `imp-${n}`, userId, linkId: 'link-1', pluggyTransactionId: uuid(n), transactionsMsId: `tx-${n}`,
        transactionDate: '2026-12-01', fingerprint: 'f', state,
      } as never);
    },
  };
}

afterEach(() => jest.restoreAllMocks());

describe('PluggyClearDataService', () => {
  it('deletes every live tracked transaction with force, forgets the tracking and releases the claim', async () => {
    const ctx = setup();
    await ctx.seedConfig();
    await ctx.seedTracked(1);
    await ctx.seedTracked(2, USER_A, 'diverged');
    await ctx.seedTracked(3, USER_A, 'deleted_by_user');
    await ctx.seedTracked(4, USER_A, 'removed');

    const result = await ctx.service.clear(USER_A);

    expect(result).toEqual({ removedCount: 2, alreadyGoneCount: 0 });
    expect(ctx.importer.batches).toHaveLength(1);
    const input = ctx.importer.batches[0]!.input;
    expect(input.userId).toBe(USER_A);
    expect(input.creates).toEqual([]);
    expect(input.updates).toEqual([]);
    expect(input.deletes).toEqual([
      { externalId: uuid(1), force: true },
      { externalId: uuid(2), force: true },
    ]);
    expect(ctx.imported.store.size).toBe(0);
    expect(ctx.configs.store.get(`cfg-${USER_A}`)).toMatchObject({ runningRunId: null, runningSince: null });
  });

  it("never touches another user's tracking or transactions", async () => {
    const ctx = setup();
    await ctx.seedConfig(USER_A);
    await ctx.seedConfig(USER_B);
    await ctx.seedTracked(1, USER_A);
    await ctx.seedTracked(2, USER_B);

    await ctx.service.clear(USER_A);

    expect(ctx.importer.batches.flatMap((b) => b.input.deletes.map((d) => d.externalId))).toEqual([uuid(1)]);
    expect([...ctx.imported.store.values()].map((r) => r.userId)).toEqual([USER_B]);
  });

  it('counts transactions that no longer exist in the app as already gone', async () => {
    const ctx = setup();
    await ctx.seedConfig();
    await ctx.seedTracked(1);
    ctx.importer.batchHandler = (input) => ({
      results: input.deletes.map((d) => ({ op: 'delete' as const, externalId: d.externalId, outcome: 'not_found' as const, transaction: null })),
    });

    expect(await ctx.service.clear(USER_A)).toEqual({ removedCount: 0, alreadyGoneCount: 1 });
    expect(ctx.imported.store.size).toBe(0);
  });

  it('is a no-op without configuration or without tracked transactions', async () => {
    const ctx = setup();
    expect(await ctx.service.clear(USER_A)).toEqual({ removedCount: 0, alreadyGoneCount: 0 });
    await ctx.seedConfig();
    expect(await ctx.service.clear(USER_A)).toEqual({ removedCount: 0, alreadyGoneCount: 0 });
    expect(ctx.importer.batches).toHaveLength(0);
  });

  it('refuses with 409 while an import holds a live claim, deleting nothing', async () => {
    const ctx = setup();
    await ctx.seedConfig(USER_A, { runningRunId: 'run-1', runningSince: new Date() });
    await ctx.seedTracked(1);

    await expect(ctx.service.clear(USER_A)).rejects.toMatchObject({
      status: 409,
      response: { code: 'pluggy_run_in_progress' },
    });
    expect(ctx.importer.batches).toHaveLength(0);
    expect(ctx.imported.store.size).toBe(1);
    expect(ctx.configs.store.get(`cfg-${USER_A}`)).toMatchObject({ runningRunId: 'run-1' });
  });

  it('keeps the tracking of what was not deleted when the API call fails, and releases the claim', async () => {
    const ctx = setup();
    await ctx.seedConfig();
    await ctx.seedTracked(1);
    ctx.importer.batchHandler = () => {
      throw new TransactionsApiError('boom', 500, '{}');
    };

    await expect(ctx.service.clear(USER_A)).rejects.toBeInstanceOf(TransactionsApiError);

    expect(ctx.imported.store.size).toBe(1);
    expect(ctx.configs.store.get(`cfg-${USER_A}`)).toMatchObject({ runningRunId: null });
  });

  it('splits large cleanups into chunks of 500', async () => {
    const ctx = setup();
    await ctx.seedConfig();
    for (let n = 1; n <= 1001; n += 1) await ctx.seedTracked(n);

    const result = await ctx.service.clear(USER_A);

    expect(result.removedCount).toBe(1001);
    expect(ctx.importer.batches.map((b) => b.input.deletes.length)).toEqual([500, 500, 1]);
    expect(new Set(ctx.importer.batches.map((b) => b.idempotencyKey)).size).toBe(3);
    expect(ctx.imported.store.size).toBe(0);
  });
});
