import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { PluggySyncService } from './pluggy-sync.service';
import { CredentialsCipher } from './credentials-cipher';
import { CLAIM_TTL_MS } from './pluggy-sync.constants';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { pluggyImportRunEntryActionSchema } from '@finance/contracts';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemPayloadEntity } from './entities/pluggy-import-run-item-payload.entity';
import { PluggyRunNotFoundError } from './errors';
import { PluggyRunPayloadService } from './pluggy-run-payload.service';
import { createMigratedDataSource, IT_DATABASE_URL } from './__testing__/integration-db';

/**
 * Integration tests against a real Postgres with the REAL migrations (no synchronize).
 * Gated by TEST_DATABASE_URL; the database name must end in _it/_test (the suite drops the schema).
 */
const maybe = IT_DATABASE_URL ? describe : describe.skip;

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const cipher = new CredentialsCipher(Buffer.alloc(32, 7).toString('base64'));

maybe('pluggy-sync (integration, real Postgres + migrations)', () => {
  let ds: DataSource;
  let service: PluggySyncService;
  const repo = {
    config: () => ds.getRepository(PluggySyncConfigEntity),
    item: () => ds.getRepository(PluggySyncItemEntity),
    link: () => ds.getRepository(PluggySyncAccountLinkEntity),
    imported: () => ds.getRepository(PluggyImportedTransactionEntity),
    run: () => ds.getRepository(PluggyImportRunEntity),
    runItem: () => ds.getRepository(PluggyImportRunItemEntity),
    entry: () => ds.getRepository(PluggyImportRunEntryEntity),
  };

  beforeAll(async () => {
    ds = await createMigratedDataSource(IT_DATABASE_URL as string);
    const none = null as never;
    service = new PluggySyncService(
      repo.config(),
      repo.item(),
      repo.run(),
      cipher,
      none,
      repo.link(),
      repo.runItem(),
      repo.entry(),
      none,
      none,
      none,
      none,
      ds,
      none,
    );
  });

  afterAll(async () => {
    if (ds?.isInitialized) await ds.destroy();
  });

  beforeEach(async () => {
    await ds.query(
      'TRUNCATE banking.pluggy_import_run_entry, banking.pluggy_import_run_item, banking.pluggy_import_run, banking.pluggy_imported_transaction, banking.pluggy_sync_account_link, banking.pluggy_sync_item, banking.pluggy_sync_config CASCADE',
    );
  });

  // -- builders ---------------------------------------------------------------
  async function mkConfig(userId = USER_A, over: Partial<PluggySyncConfigEntity> = {}) {
    const secret = cipher.encrypt('s3cret');
    return repo.config().save(
      repo.config().create({
        id: randomUUID(),
        userId,
        clientId: 'client',
        clientSecretCiphertext: secret.ciphertext,
        clientSecretIv: secret.iv,
        clientSecretTag: secret.tag,
        keyVersion: secret.keyVersion,
        intervalHours: 24,
        refreshOnSchedule: false,
        enabled: true,
        status: 'active',
        statusReason: null,
        nextRunAt: new Date(),
        runningRunId: null,
        runningSince: null,
        lastRunAt: null,
        ...over,
      }),
    );
  }
  async function mkItem(config: PluggySyncConfigEntity, over: Partial<PluggySyncItemEntity> = {}) {
    return repo.item().save(
      repo.item().create({
        id: randomUUID(),
        userId: config.userId,
        configId: config.id,
        pluggyItemId: randomUUID(),
        institutionName: 'Banco',
        status: 'active',
        statusReason: null,
        lastSuccessAt: null,
        removedAt: null,
        ...over,
      }),
    );
  }
  async function mkLink(item: PluggySyncItemEntity, over: Partial<PluggySyncAccountLinkEntity> = {}) {
    const targetKind = over.targetKind ?? 'account';
    return repo.link().save(
      repo.link().create({
        id: randomUUID(),
        userId: item.userId,
        itemId: item.id,
        pluggyAccountId: randomUUID(),
        pluggyAccountType: targetKind === 'credit_card' ? 'CREDIT' : 'BANK',
        name: 'Conta',
        maskedNumber: '…1234',
        currencyCode: 'BRL',
        targetKind,
        apiAccountId: targetKind === 'account' ? randomUUID() : null,
        apiCreditCardId: targetKind === 'credit_card' ? randomUUID() : null,
        ...over,
      }),
    );
  }
  async function mkRun(userId: string, startedAt: Date, over: Partial<PluggyImportRunEntity> = {}) {
    return repo.run().save(
      repo.run().create({
        id: randomUUID(),
        userId,
        trigger: 'manual',
        status: 'running',
        startedAt,
        finishedAt: null,
        importedCount: 0,
        updatedCount: 0,
        removedCount: 0,
        duplicateCount: 0,
        errorCount: 0,
        errorCode: null,
        errorMessage: null,
        ...over,
      }),
    );
  }
  async function mkRunItem(run: PluggyImportRunEntity, item: PluggySyncItemEntity) {
    return repo.runItem().save(
      repo.runItem().create({
        id: randomUUID(),
        runId: run.id,
        itemId: item.id,
        userId: run.userId,
        status: 'success',
        refreshRequested: false,
        refreshOutcome: null,
        windowFrom: '2026-01-01',
        windowTo: '2026-01-31',
        importedCount: 0,
        updatedCount: 0,
        removedCount: 0,
        duplicateCount: 0,
        errorCount: 0,
        errorCode: null,
        errorMessage: null,
      }),
    );
  }
  async function mkEntry(runItem: PluggyImportRunItemEntity, over: Partial<PluggyImportRunEntryEntity> = {}) {
    return repo.entry().save(
      repo.entry().create({
        id: randomUUID(),
        runId: runItem.runId,
        runItemId: runItem.id,
        userId: runItem.userId,
        action: 'created',
        pluggyTransactionId: randomUUID(),
        transactionsMsId: randomUUID(),
        description: 'Mercado',
        amount: '10.00',
        transactionDate: '2026-01-10',
        type: 'expense',
        categoryId: null,
        accountId: null,
        creditCardId: null,
        reason: null,
        installmentNumber: null,
        installmentCount: null,
        ...over,
      }),
    );
  }
  async function mkImported(link: PluggySyncAccountLinkEntity, over: Partial<PluggyImportedTransactionEntity> = {}) {
    return repo.imported().save(
      repo.imported().create({
        id: randomUUID(),
        userId: link.userId,
        linkId: link.id,
        pluggyTransactionId: randomUUID(),
        transactionsMsId: randomUUID(),
        transactionDate: '2026-01-10',
        fingerprint: 'a'.repeat(64),
        description: 'x',
        amount: '1.00',
        type: 'expense',
        state: 'active',
        ...over,
      }),
    );
  }
  async function expectDbError(p: Promise<unknown>, code: string) {
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(QueryFailedError);
    expect((err as { driverError?: { code?: string } }).driverError?.code).toBe(code);
  }
  const UNIQUE = '23505';
  const CHECK = '23514';
  const FK = '23503';

  // -- 1. claim ---------------------------------------------------------------
  describe('claimConfig', () => {
    it('10 parallel claims: exactly one wins', async () => {
      const config = await mkConfig();
      const results = await Promise.all(
        Array.from({ length: 10 }, () => service.claimConfig(config, 'scheduled')),
      );
      const winners = results.filter((r) => r !== null);
      expect(winners).toHaveLength(1);
      const stored = await repo.config().findOneByOrFail({ id: config.id });
      expect(stored.runningRunId).toBe(winners[0]!.runId);
      expect(stored.runningSince).toBeInstanceOf(Date);
      const runs = await repo.run().find({ where: { userId: USER_A } });
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ id: winners[0]!.runId, status: 'running', trigger: 'scheduled' });
    });

    it('a live claim cannot be taken over', async () => {
      const config = await mkConfig();
      const first = await service.claimConfig(config, 'manual');
      expect(first).not.toBeNull();
      const fresh = await repo.config().findOneByOrFail({ id: config.id });
      expect(await service.claimConfig(fresh, 'manual')).toBeNull();
    });

    it('a claim older than 30 min is taken over and the old run is closed as failed/interrupted', async () => {
      const staleStart = new Date(Date.now() - CLAIM_TTL_MS - 60_000);
      const oldRun = await mkRun(USER_A, staleStart);
      const config = await mkConfig(USER_A, { runningRunId: oldRun.id, runningSince: staleStart });
      const claim = await service.claimConfig(config, 'scheduled');
      expect(claim).not.toBeNull();
      const closed = await repo.run().findOneByOrFail({ id: oldRun.id });
      expect(closed.status).toBe('failed');
      expect(closed.errorCode).toBe('interrupted');
      expect(closed.finishedAt).toBeInstanceOf(Date);
      const stored = await repo.config().findOneByOrFail({ id: config.id });
      expect(stored.runningRunId).toBe(claim!.runId);
    });

    it('parallel takeovers of a stale claim: exactly one wins', async () => {
      const staleStart = new Date(Date.now() - CLAIM_TTL_MS - 60_000);
      const oldRun = await mkRun(USER_A, staleStart);
      const config = await mkConfig(USER_A, { runningRunId: oldRun.id, runningSince: staleStart });
      const results = await Promise.all(Array.from({ length: 10 }, () => service.claimConfig(config, 'scheduled')));
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it('a claim younger than 30 min is not stale', async () => {
      const since = new Date(Date.now() - CLAIM_TTL_MS + 5 * 60_000);
      const run = await mkRun(USER_A, since);
      const config = await mkConfig(USER_A, { runningRunId: run.id, runningSince: since });
      expect(await service.claimConfig(config, 'scheduled')).toBeNull();
    });

    it('release only clears when running_run_id matches, and schedules next_run_at', async () => {
      const config = await mkConfig(USER_A, { intervalHours: 6 });
      const claim = (await service.claimConfig(config, 'manual'))!;

      await service.releaseConfig(config.id, randomUUID(), claim.startedAt); // wrong run id
      let stored = await repo.config().findOneByOrFail({ id: config.id });
      expect(stored.runningRunId).toBe(claim.runId);

      await service.releaseConfig(config.id, claim.runId, claim.startedAt);
      stored = await repo.config().findOneByOrFail({ id: config.id });
      expect(stored.runningRunId).toBeNull();
      expect(stored.runningSince).toBeNull();
      expect(stored.lastRunAt!.getTime()).toBe(claim.startedAt.getTime());
      expect(stored.nextRunAt.getTime()).toBe(claim.startedAt.getTime() + 6 * 3_600_000);
    });

    it('findDueConfigs returns only enabled configs whose next_run_at has passed', async () => {
      await mkConfig(USER_A, { nextRunAt: new Date(Date.now() - 1000) });
      await mkConfig(USER_B, { nextRunAt: new Date(Date.now() + 3_600_000) });
      const due = await service.findDueConfigs(new Date());
      expect(due.map((c) => c.userId)).toEqual([USER_A]);
    });
  });

  // -- 2. round-trips ---------------------------------------------------------
  describe('entity round-trips', () => {
    it('config: bytea cipher output comes back identical and decrypts; smallint/timestamptz preserved', async () => {
      const secret = cipher.encrypt('my-client-secret');
      const when = new Date('2026-03-04T05:06:07.123Z');
      const config = await mkConfig(USER_A, {
        clientSecretCiphertext: secret.ciphertext,
        clientSecretIv: secret.iv,
        clientSecretTag: secret.tag,
        keyVersion: 1,
        intervalHours: 12,
        nextRunAt: when,
        lastRunAt: when,
      });
      const stored = await repo.config().findOneByOrFail({ id: config.id });
      expect(Buffer.isBuffer(stored.clientSecretCiphertext)).toBe(true);
      expect(stored.clientSecretCiphertext.equals(secret.ciphertext)).toBe(true);
      expect(stored.clientSecretIv.equals(secret.iv)).toBe(true);
      expect(stored.clientSecretTag.equals(secret.tag)).toBe(true);
      expect(stored.keyVersion).toBe(1);
      expect(stored.intervalHours).toBe(12);
      expect(stored.nextRunAt.getTime()).toBe(when.getTime());
      expect(stored.lastRunAt!.getTime()).toBe(when.getTime());
      expect(
        cipher.decrypt({
          ciphertext: stored.clientSecretCiphertext,
          iv: stored.clientSecretIv,
          tag: stored.clientSecretTag,
          keyVersion: stored.keyVersion,
        }),
      ).toBe('my-client-secret');
    });

    it('imported transaction: numeric(18,2) exact strings, date as string, char(64)', async () => {
      const link = await mkLink(await mkItem(await mkConfig()));
      for (const amount of ['0.10', '1234567890123456.78', '0.00']) {
        const row = await mkImported(link, { amount, transactionDate: '2026-02-28' });
        const stored = await repo.imported().findOneByOrFail({ id: row.id });
        expect(stored.amount).toBe(amount);
        expect(stored.transactionDate).toBe('2026-02-28');
        expect(stored.fingerprint).toBe('a'.repeat(64));
      }
      const nullAmount = await mkImported(link, { amount: null, description: null, type: null });
      const stored = await repo.imported().findOneByOrFail({ id: nullAmount.id });
      expect(stored.amount).toBeNull();
      expect(stored.type).toBeNull();
    });

    it('run entry: numeric(18,2), date, nullable fields and installments', async () => {
      const config = await mkConfig();
      const item = await mkItem(config);
      const run = await mkRun(USER_A, new Date());
      const ri = await mkRunItem(run, item);
      const entry = await mkEntry(ri, {
        amount: '1234567890123456.78',
        transactionDate: '2026-12-31',
        pluggyTransactionId: null,
        reason: 'projected_installment',
        installmentNumber: 2,
        installmentCount: 12,
      });
      const stored = await repo.entry().findOneByOrFail({ id: entry.id });
      expect(stored.amount).toBe('1234567890123456.78');
      expect(stored.transactionDate).toBe('2026-12-31');
      expect(stored.pluggyTransactionId).toBeNull();
      expect(stored.installmentNumber).toBe(2);
      expect(stored.installmentCount).toBe(12);
      const small = await mkEntry(ri, { amount: '0.10' });
      expect((await repo.entry().findOneByOrFail({ id: small.id })).amount).toBe('0.10');
    });

    it('run / run item: timestamptz, date window, counts', async () => {
      const item = await mkItem(await mkConfig());
      const started = new Date('2026-05-06T07:08:09.456Z');
      const run = await mkRun(USER_A, started, { finishedAt: started, importedCount: 5 });
      const ri = await mkRunItem(run, item);
      const storedRun = await repo.run().findOneByOrFail({ id: run.id });
      expect(storedRun.startedAt.getTime()).toBe(started.getTime());
      expect(storedRun.importedCount).toBe(5);
      const storedRi = await repo.runItem().findOneByOrFail({ id: ri.id });
      expect(storedRi.windowFrom).toBe('2026-01-01');
      expect(storedRi.windowTo).toBe('2026-01-31');
    });
  });

  // -- 3. constraints ---------------------------------------------------------
  describe('constraints', () => {
    it('UNIQUE (user_id) on pluggy_sync_config', async () => {
      await mkConfig(USER_A);
      await expectDbError(mkConfig(USER_A), UNIQUE);
      await mkConfig(USER_B); // other user is fine
    });

    it('config CHECKs: interval_hours and status', async () => {
      await expectDbError(mkConfig(USER_A, { intervalHours: 5 }), CHECK);
      await expectDbError(mkConfig(USER_B, { status: 'bogus' as never }), CHECK);
      for (const h of [1, 6, 12, 24]) {
        await mkConfig(randomUUID(), { intervalHours: h });
      }
      await mkConfig(randomUUID(), { status: 'needs_attention', statusReason: 'invalid_credentials' });
    });

    it('item: partial UNIQUE (user, pluggy_item) ignores removed items; CHECK status', async () => {
      const config = await mkConfig();
      const pluggyItemId = randomUUID();
      await mkItem(config, { pluggyItemId });
      await expectDbError(mkItem(config, { pluggyItemId }), UNIQUE);
      await mkItem(config, { pluggyItemId: randomUUID(), status: 'needs_attention' });
      // a removed duplicate is allowed, and so is re-adding after removal
      await mkItem(config, { pluggyItemId, status: 'removed', removedAt: new Date() });
      await expectDbError(mkItem(config, { status: 'bogus' as never }), CHECK);
    });

    it('link: one app account/card per user, but free again if the old link is ignored', async () => {
      const config = await mkConfig();
      const item = await mkItem(config);
      const apiAccountId = randomUUID();
      const first = await mkLink(item, { apiAccountId });
      await expectDbError(mkLink(item, { apiAccountId }), UNIQUE);

      // same app account for ANOTHER user is fine
      const itemB = await mkItem(await mkConfig(USER_B));
      await mkLink(itemB, { apiAccountId });

      // old link turned into 'ignored' (api_account_id null) frees the app account
      await repo.link().update({ id: first.id }, { targetKind: 'ignored', apiAccountId: null });
      await mkLink(item, { apiAccountId });

      const apiCreditCardId = randomUUID();
      await mkLink(item, { targetKind: 'credit_card', apiCreditCardId });
      await expectDbError(mkLink(item, { targetKind: 'credit_card', apiCreditCardId }), UNIQUE);
    });

    it('link: UNIQUE (user, pluggy_account); many ignored links (null api ids) coexist', async () => {
      const item = await mkItem(await mkConfig());
      const pluggyAccountId = randomUUID();
      await mkLink(item, { pluggyAccountId, targetKind: 'ignored' });
      await expectDbError(mkLink(item, { pluggyAccountId, targetKind: 'ignored' }), UNIQUE);
      await mkLink(item, { targetKind: 'ignored' });
      await mkLink(item, { targetKind: 'ignored' });
    });

    it('link CHECKs: target_kind/account_type coherence', async () => {
      const item = await mkItem(await mkConfig());
      await expectDbError(mkLink(item, { targetKind: 'bogus' as never }), CHECK);
      await expectDbError(
        mkLink(item, { targetKind: 'account', pluggyAccountType: 'CREDIT' }),
        CHECK,
      );
      await expectDbError(mkLink(item, { targetKind: 'account', apiAccountId: null }), CHECK);
      await expectDbError(
        mkLink(item, { targetKind: 'credit_card', apiAccountId: randomUUID() }),
        CHECK,
      );
      await expectDbError(
        mkLink(item, { targetKind: 'ignored', apiAccountId: randomUUID() }),
        CHECK,
      );
      await expectDbError(mkLink(item, { pluggyAccountType: 'OTHER' as never }), CHECK);
      // ignored accepts either BANK or CREDIT
      await mkLink(item, { targetKind: 'ignored', pluggyAccountType: 'CREDIT' });
      await mkLink(item, { targetKind: 'ignored', pluggyAccountType: 'BANK' });
    });

    it('imported: UNIQUE (user, pluggy_transaction); accepts every state the code emits; rejects others', async () => {
      const link = await mkLink(await mkItem(await mkConfig()));
      const pluggyTransactionId = randomUUID();
      await mkImported(link, { pluggyTransactionId });
      await expectDbError(mkImported(link, { pluggyTransactionId }), UNIQUE);
      for (const state of ['active', 'removed', 'diverged', 'deleted_by_user'] as const) {
        await mkImported(link, { state });
      }
      await expectDbError(mkImported(link, { state: 'bogus' as never }), CHECK);
      // same pluggy tx id for another user is fine
      const linkB = await mkLink(await mkItem(await mkConfig(USER_B)));
      await mkImported(linkB, { pluggyTransactionId });
    });

    it('run CHECKs: trigger and status', async () => {
      for (const status of ['running', 'success', 'partial', 'failed'] as const) {
        await mkRun(USER_A, new Date(), { status });
      }
      for (const trigger of ['scheduled', 'manual'] as const) {
        await mkRun(USER_A, new Date(), { trigger });
      }
      await expectDbError(mkRun(USER_A, new Date(), { status: 'bogus' as never }), CHECK);
      await expectDbError(mkRun(USER_A, new Date(), { trigger: 'cron' as never }), CHECK);
    });

    it('run item CHECK: status', async () => {
      const item = await mkItem(await mkConfig());
      const run = await mkRun(USER_A, new Date());
      for (const status of ['success', 'failed', 'skipped'] as const) {
        await repo.runItem().save({ ...(await mkRunItem(run, item)), id: randomUUID(), status });
      }
      await expectDbError(
        repo.runItem().save({ ...(await mkRunItem(run, item)), id: randomUUID(), status: 'bogus' as never }),
        CHECK,
      );
    });

    it('entry CHECKs: every action the code emits, free-form reasons; rejects invalid action/type', async () => {
      const item = await mkItem(await mkConfig());
      const run = await mkRun(USER_A, new Date());
      const ri = await mkRunItem(run, item);
      // Derived from the contract so a new action cannot be added without its CHECK migration.
      for (const action of pluggyImportRunEntryActionSchema.options) {
        await mkEntry(ri, { action, reason: action === 'skipped_user_edited' ? 'user_edited_in_app' : null });
      }
      await mkEntry(ri, { action: 'ignored', reason: 'invoice_payment', type: 'income' });
      await mkEntry(ri, { reason: 'projected_installment' });
      await mkEntry(ri, { reason: 'x'.repeat(64) });
      await mkEntry(ri, { type: 'income' });
      await expectDbError(mkEntry(ri, { action: 'bogus' as never }), CHECK);
      await expectDbError(mkEntry(ri, { type: 'transfer' as never }), CHECK);
    });

    it('FKs: config with items, item with links/run items, run with run items cannot be orphaned', async () => {
      const config = await mkConfig();
      const item = await mkItem(config);
      const link = await mkLink(item);
      await mkImported(link);
      const run = await mkRun(USER_A, new Date());
      await mkRunItem(run, item);

      await expectDbError(repo.config().delete({ id: config.id }), FK);
      await expectDbError(repo.item().delete({ id: item.id }), FK);
      await expectDbError(repo.link().delete({ id: link.id }), FK);
      // inserts with dangling parents are rejected
      await expectDbError(mkItem({ ...config, id: randomUUID() } as PluggySyncConfigEntity), FK);
      await expectDbError(mkLink({ ...item, id: randomUUID() } as PluggySyncItemEntity), FK);
    });

    it('FKs: deleting a run cascades to its run items and entries', async () => {
      const item = await mkItem(await mkConfig());
      const run = await mkRun(USER_A, new Date());
      const ri = await mkRunItem(run, item);
      await mkEntry(ri);
      await repo.run().delete({ id: run.id });
      expect(await repo.runItem().count()).toBe(0);
      expect(await repo.entry().count()).toBe(0);
    });

    it('raw payload: jsonb round-trips arbitrary Pluggy JSON, is read per user, and cascades with the run', async () => {
      const item = await mkItem(await mkConfig());
      const run = await mkRun(USER_A, new Date());
      const ri = await mkRunItem(run, item);
      const raw = { id: 'x', amount: -10.5, nested: { list: [1, 'a', null, { deep: true }] }, text: 'çãõ "q" \\n' };
      await ds.getRepository(PluggyImportRunItemPayloadEntity).save({
        id: ri.id, runId: run.id, userId: USER_A,
        accounts: [{ pluggyAccountId: 'acc', type: 'BANK', name: 'Conta', windowFrom: '2026-09-27', windowTo: '2026-12-29', error: null, transactions: [raw] }],
      });
      const reader = new PluggyRunPayloadService(ds.getRepository(PluggyImportRunItemPayloadEntity));

      const dto = await reader.get(USER_A, run.id, ri.id);
      expect(dto.accounts[0]!.transactions).toEqual([raw]);
      await expect(reader.get(USER_B, run.id, ri.id)).rejects.toBeInstanceOf(PluggyRunNotFoundError);

      await repo.run().delete({ id: run.id });
      expect(await ds.getRepository(PluggyImportRunItemPayloadEntity).count()).toBe(0);
    });

    it('deleting children first allows deleting the config', async () => {
      const config = await mkConfig();
      const item = await mkItem(config);
      await repo.item().delete({ id: item.id });
      await repo.config().delete({ id: config.id });
      expect(await repo.config().count()).toBe(0);
    });
  });

  // -- 4. isolation -----------------------------------------------------------
  describe('user isolation', () => {
    it('service queries never return another user\'s rows', async () => {
      const cfgA = await mkConfig(USER_A);
      const cfgB = await mkConfig(USER_B);
      const itemA = await mkItem(cfgA, { institutionName: 'A-Bank' });
      const itemB = await mkItem(cfgB, { institutionName: 'B-Bank' });
      const runA = await mkRun(USER_A, new Date(), { status: 'success' });
      const runB = await mkRun(USER_B, new Date(), { status: 'success' });
      const riA = await mkRunItem(runA, itemA);
      const riB = await mkRunItem(runB, itemB);
      await mkEntry(riA, { description: 'A-entry' });
      await mkEntry(riB, { description: 'B-entry' });

      const cfgDto = await service.getConfig(USER_A);
      expect(cfgDto.clientSecretSet).toBe(true);
      expect(JSON.stringify(cfgDto)).not.toContain('s3cret');
      const runsA = await service.listRuns(USER_A, { page: 1, pageSize: 20 } as never);
      expect(runsA.items.map((r) => r.id)).toEqual([runA.id]);
      expect(runsA.totalItems).toBe(1);

      // A cannot read B's run, detail or entries
      await expect(service.getRun(USER_A, runB.id)).rejects.toThrow();
      await expect(service.listRunEntries(USER_A, runB.id, { page: 1, pageSize: 20 } as never)).rejects.toThrow();

      const detailA = await service.getRun(USER_A, runA.id);
      expect(JSON.stringify(detailA)).not.toContain('B-Bank');
      const entriesA = await service.listRunEntries(USER_A, runA.id, { page: 1, pageSize: 20 } as never);
      expect(entriesA.items.map((e) => e.description)).toEqual(['A-entry']);

      expect(await repo.item().find({ where: { userId: USER_A } })).toHaveLength(1);
      expect(await repo.item().find({ where: { userId: USER_B } })).toHaveLength(1);
    });
  });

  // -- 5. pagination / order --------------------------------------------------
  describe('run history', () => {
    it('orders runs by started_at DESC and paginates with a correct total', async () => {
      const base = Date.UTC(2026, 0, 1);
      const ids: string[] = [];
      for (let i = 0; i < 7; i++) {
        ids.push((await mkRun(USER_A, new Date(base + i * 3_600_000), { status: 'success' })).id);
      }
      await mkRun(USER_B, new Date(base + 99 * 3_600_000));
      const expected = [...ids].reverse();

      const p1 = await service.listRuns(USER_A, { page: 1, pageSize: 3 } as never);
      const p2 = await service.listRuns(USER_A, { page: 2, pageSize: 3 } as never);
      const p3 = await service.listRuns(USER_A, { page: 3, pageSize: 3 } as never);
      expect(p1.items.map((r) => r.id)).toEqual(expected.slice(0, 3));
      expect(p2.items.map((r) => r.id)).toEqual(expected.slice(3, 6));
      expect(p3.items.map((r) => r.id)).toEqual(expected.slice(6));
      expect(p1.totalItems).toBe(7);
      expect(p1.totalPages).toBe(3);
    });

    it('entries filter by action and order by date DESC', async () => {
      const item = await mkItem(await mkConfig());
      const run = await mkRun(USER_A, new Date(), { status: 'success' });
      const ri = await mkRunItem(run, item);
      await mkEntry(ri, { transactionDate: '2026-01-01', action: 'created' });
      await mkEntry(ri, { transactionDate: '2026-01-03', action: 'created' });
      await mkEntry(ri, { transactionDate: '2026-01-02', action: 'duplicate' });
      const all = await service.listRunEntries(USER_A, run.id, { page: 1, pageSize: 10 } as never);
      expect(all.items.map((e) => e.date)).toEqual(['2026-01-03', '2026-01-02', '2026-01-01']);
      const created = await service.listRunEntries(USER_A, run.id, { page: 1, pageSize: 10, action: 'created' } as never);
      expect(created.totalItems).toBe(2);
    });
  });
});
