import { createHash, randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ItemAlreadyUpdatingError, TransactionsApiError } from '../bank-connections/errors';
import type { PluggyTransaction } from '../bank-connections/pluggy-client.port';
import { CredentialsCipher } from './credentials-cipher';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import { PluggyImportRunner } from './pluggy-import-runner';
import { PluggySyncService } from './pluggy-sync.service';
import {
  FakeDataSource,
  FakePluggyClientFactory,
  FakeTransactionsImporter,
  asRepo,
  makeRepo,
  snapshotOf,
} from './__testing__/fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const PLUGGY_ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PLUGGY_ITEM_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';
const BANK_ACC = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CARD_ACC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BANK_ACC_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc';
const DAY_MS = 24 * 60 * 60 * 1000;
const RUN = 'run-1';

type Cfg = PluggySyncConfigEntity & Record<string, unknown>;
type Itm = PluggySyncItemEntity & Record<string, unknown>;
type Lnk = PluggySyncAccountLinkEntity & Record<string, unknown>;
type Imp = PluggyImportedTransactionEntity & Record<string, unknown>;
type Run = PluggyImportRunEntity & Record<string, unknown>;
type RunItm = PluggyImportRunItemEntity & Record<string, unknown>;
type Ent = PluggyImportRunEntryEntity & Record<string, unknown>;

function fingerprint(description: string, amount: string, date: string, n: number | null = null, t: number | null = null) {
  return createHash('sha256').update(`${description}|${amount}|${date}|${n ?? ''}/${t ?? ''}`).digest('hex');
}

const emptyRepo = () => asRepo(makeRepo<{ id: string } & Record<string, unknown>>()) as never;

function tx(id: string, o: Partial<PluggyTransaction> & { accountId?: string } = {}): PluggyTransaction {
  return {
    id,
    accountId: o.accountId ?? BANK_ACC,
    description: o.description ?? `DESC ${id}`,
    amount: o.amount ?? 10,
    date: o.date ?? new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z',
    type: o.type ?? 'DEBIT',
    status: 'POSTED',
    creditCardMetadata: o.creditCardMetadata ?? null,
    category: o.category ?? null,
  };
}

function setup(opts: { trigger?: 'scheduled' | 'manual'; refreshOnSchedule?: boolean } = {}) {
  const configs = makeRepo<Cfg>();
  const items = makeRepo<Itm>();
  const links = makeRepo<Lnk>();
  const imported = makeRepo<Imp>();
  const runs = makeRepo<Run>();
  const runItems = makeRepo<RunItm>();
  const entries = makeRepo<Ent>();
  const payloads = makeRepo<{ id: string } & Record<string, unknown>>();
  const factory = new FakePluggyClientFactory();
  const importer = new FakeTransactionsImporter();
  const cipher = new CredentialsCipher(randomBytes(32).toString('base64'));
  const runner = new PluggyImportRunner(
    asRepo(configs), asRepo(items), asRepo(links), asRepo(imported), asRepo(runs), asRepo(runItems), asRepo(entries),
    cipher, factory, importer, asRepo(payloads),
  );
  const enc = cipher.encrypt('good-secret');
  const trigger = opts.trigger ?? 'scheduled';

  const ctx = {
    runner, configs, items, links, imported, runs, runItems, entries, payloads, factory, importer, cipher, trigger,
    async seedConfig(status: 'active' | 'needs_attention' = 'active') {
      await configs.save({
        id: 'cfg-1', userId: USER_A, clientId: 'client-1', clientSecretCiphertext: enc.ciphertext, clientSecretIv: enc.iv,
        clientSecretTag: enc.tag, keyVersion: enc.keyVersion, intervalHours: 24, refreshOnSchedule: opts.refreshOnSchedule ?? false,
        enabled: true, status, statusReason: status === 'active' ? null : 'invalid_credentials',
        nextRunAt: new Date(), runningRunId: RUN, runningSince: new Date(), lastRunAt: null,
      } as never);
      await runs.save({
        id: RUN, userId: USER_A, trigger, status: 'running', startedAt: new Date(), finishedAt: null,
        importedCount: 0, updatedCount: 0, removedCount: 0, duplicateCount: 0, errorCount: 0, errorCode: null, errorMessage: null,
      } as never);
    },
    async seedItem(id = 'item-1', pluggyItemId = PLUGGY_ITEM, extra: Partial<Itm> = {}) {
      factory.world.addItem(pluggyItemId, `Banco ${id}`);
      await items.save({
        id, userId: USER_A, configId: 'cfg-1', pluggyItemId, institutionName: `Banco ${id}`, status: 'active',
        statusReason: null, lastSuccessAt: null, createdAt: new Date(), ...extra,
      } as never);
    },
    async seedLink(id: string, itemId: string, pluggyAccountId: string, kind: 'BANK' | 'CREDIT', extra: Partial<Lnk> = {}) {
      await links.save({
        id, userId: USER_A, itemId, pluggyAccountId, pluggyAccountType: kind, name: id, maskedNumber: null,
        currencyCode: 'BRL', targetKind: kind === 'BANK' ? 'account' : 'credit_card',
        apiAccountId: kind === 'BANK' ? 'app-acc' : null, apiCreditCardId: kind === 'CREDIT' ? 'app-card' : null, ...extra,
      } as never);
    },
    async seedStandard() {
      await ctx.seedConfig();
      await ctx.seedItem();
      await ctx.seedLink('link-bank', 'item-1', BANK_ACC, 'BANK');
      await ctx.seedLink('link-card', 'item-1', CARD_ACC, 'CREDIT');
    },
    async seedTracked(pluggyTransactionId: string, o: Partial<Imp> = {}) {
      await imported.save({
        id: `imp-${pluggyTransactionId}`, userId: USER_A, linkId: 'link-bank', pluggyTransactionId,
        transactionsMsId: `tx-${pluggyTransactionId}`, transactionDate: new Date().toISOString().slice(0, 10),
        fingerprint: 'old', state: 'active', ...o,
      } as never);
    },
    run: () => runner.run(RUN, 'cfg-1', trigger),
    entriesList: () => [...entries.store.values()],
    batchOf: (n = 0) => importer.batches[n]!.input,
  };
  return ctx;
}

describe('PluggyImportRunner', () => {
  describe('window, links and conversion', () => {
    it('first run reads from now - 93 days; later runs from last_success_at - 3 days', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      const before = Date.now();

      await ctx.run();

      const call = ctx.factory.world.listCalls.find((c) => c.accountId === BANK_ACC)!;
      expect(call.from.toISOString().slice(0, 10)).toBe(new Date(before - 93 * DAY_MS).toISOString().slice(0, 10));
      expect(call.to!.toISOString().slice(0, 10)).toBe(new Date(before).toISOString().slice(0, 10));
      const runItem = [...ctx.runItems.store.values()][0]!;
      expect(runItem.windowFrom).toBe(new Date(before - 93 * DAY_MS).toISOString().slice(0, 10));

      const ctx2 = setup();
      await ctx2.seedStandard();
      const last = new Date('2026-12-20T12:00:00Z');
      await ctx2.items.save({ ...ctx2.items.store.get('item-1')!, lastSuccessAt: last });
      await ctx2.seedTracked('known', { transactionDate: '2026-12-21' });
      await ctx2.run();
      expect(ctx2.factory.world.listCalls[0]!.from.toISOString().slice(0, 10)).toBe('2026-12-17');
    });

    it('does not fetch ignored links', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem();
      await ctx.seedLink('link-bank', 'item-1', BANK_ACC, 'BANK');
      await ctx.seedLink('link-ign', 'item-1', CARD_ACC, 'CREDIT', { targetKind: 'ignored', apiCreditCardId: null });

      await ctx.run();

      expect(ctx.factory.world.listCalls.map((c) => c.accountId)).toEqual([BANK_ACC]);
    });

    it('non-BRL links become unsupported_currency error entries and nothing is sent for them', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem();
      await ctx.seedLink('link-bank', 'item-1', BANK_ACC, 'BANK', { currencyCode: 'USD' });
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { amount: 12.5 })]);

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
      const [entry] = ctx.entriesList();
      expect(entry).toMatchObject({ action: 'error', reason: 'unsupported_currency', pluggyTransactionId: 't1', amount: '12.50' });
      expect(ctx.runs.store.get(RUN)!.errorCount).toBe(1);
    });

    it('maps direction and amounts as exact decimal strings (bank DEBIT/CREDIT, card +/-)', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [
        tx('b1', { type: 'DEBIT', amount: -19.99 }),
        tx('b2', { type: 'CREDIT', amount: 1234.5 }),
      ]);
      ctx.factory.world.transactions.set(CARD_ACC, [
        tx('c1', { accountId: CARD_ACC, amount: 50.1 }),
        tx('c2', { accountId: CARD_ACC, amount: -20 }),
      ]);

      await ctx.run();

      const creates = ctx.batchOf().creates;
      const by = (id: string) => creates.find((c) => c.externalId === id)!;
      expect(by('b1')).toMatchObject({ type: 'expense', amount: '19.99', accountId: 'app-acc', creditCardId: null });
      expect(by('b2')).toMatchObject({ type: 'income', amount: '1234.50' });
      expect(by('c1')).toMatchObject({ type: 'expense', amount: '50.10', creditCardId: 'app-card', accountId: null });
      expect(by('c2')).toMatchObject({ type: 'income', amount: '20.00' });
      expect(by('b1').date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    describe('bill statement date', () => {
      it('forwards creditCardMetadata.billPostDate of card lines (creates and updates), never for bank accounts', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        ctx.factory.world.transactions.set(CARD_ACC, [
          tx('c1', { accountId: CARD_ACC, amount: 294.11, creditCardMetadata: { installmentNumber: 5, totalInstallments: 10, billPostDate: '2026-12-04' } }),
          tx('c2', { accountId: CARD_ACC, amount: 10 }),
        ]);
        ctx.factory.world.transactions.set(BANK_ACC, [
          { ...tx('b1'), creditCardMetadata: { installmentNumber: null, totalInstallments: null, billPostDate: '2026-12-04' } },
        ]);

        await ctx.run();

        const by = (id: string) => ctx.batchOf().creates.find((c) => c.externalId === id)!;
        expect(by('c1').billPostDate).toBe('2026-12-04');
        expect(by('c2').billPostDate).toBeNull();
        expect(by('b1').billPostDate).toBeNull();
      });
    });

    describe('raw Pluggy payload in the log', () => {
      it('stores, per item, exactly what Pluggy returned for every linked account (incl. ignored lines)', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        const raw = { id: 'b1', description: 'PADARIA', amount: 10, type: 'DEBIT', category: 'Bakery', extra: { any: 'field' } };
        ctx.factory.world.transactions.set(BANK_ACC, [{ ...tx('b1'), raw } as never]);
        ctx.factory.world.transactions.set(CARD_ACC, [
          tx('pay', { accountId: CARD_ACC, amount: -9, type: 'CREDIT', description: 'PAGAMENTO DE FATURA' }),
        ]);

        await ctx.run();

        const [payload] = [...ctx.payloads.store.values()];
        expect(payload).toMatchObject({ runId: RUN, userId: USER_A });
        const accounts = payload!.accounts as Array<{ pluggyAccountId: string; error: string | null; transactions: unknown[] }>;
        expect(accounts.map((a) => a.pluggyAccountId).sort()).toEqual([BANK_ACC, CARD_ACC].sort());
        expect(accounts.find((a) => a.pluggyAccountId === BANK_ACC)!.transactions).toEqual([raw]);
        expect(accounts.find((a) => a.pluggyAccountId === CARD_ACC)!.transactions).toHaveLength(1); // the ignored payment too
        expect(accounts.every((a) => a.error === null)).toBe(true);
        expect([...ctx.runItems.store.values()][0]!.id).toBe(payload!.id);
      });

      it('keeps the payload and the technical reason even when reading Pluggy failed', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        ctx.factory.world.failListFor.add(BANK_ACC);

        await ctx.run();

        const [payload] = [...ctx.payloads.store.values()];
        const failed = (payload!.accounts as Array<{ pluggyAccountId: string; error: string | null; transactions: unknown[] }>).find(
          (a) => a.pluggyAccountId === BANK_ACC,
        )!;
        expect(failed.error).toContain('Pluggy request failed with status 500');
        expect(failed.transactions).toEqual([]);
      });

      it('drops payloads older than 14 days of the same user only', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        const old = new Date(Date.now() - 15 * DAY_MS);
        await ctx.payloads.save({ id: 'old-mine', runId: 'r0', userId: USER_A, accounts: [], createdAt: old } as never);
        await ctx.payloads.save({ id: 'old-other', runId: 'r0', userId: 'user-b', accounts: [], createdAt: old } as never);
        await ctx.payloads.save({ id: 'recent', runId: 'r0', userId: USER_A, accounts: [], createdAt: new Date() } as never);

        await ctx.run();

        expect([...ctx.payloads.store.keys()].sort()).toEqual(expect.arrayContaining(['old-other', 'recent']));
        expect(ctx.payloads.store.has('old-mine')).toBe(false);
      });
    });

    describe('invoice payments on credit cards', () => {
      it('are ignored (logged, never created as income) while refunds are still imported', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        ctx.factory.world.transactions.set(CARD_ACC, [
          tx('pay1', { accountId: CARD_ACC, amount: -500, type: 'CREDIT', description: 'PAGAMENTO DE FATURA' }),
          tx('pay2', { accountId: CARD_ACC, amount: -80, type: 'CREDIT', description: 'XPTO', category: 'Credit card payment' }),
          tx('ref1', { accountId: CARD_ACC, amount: -20, type: 'CREDIT', description: 'ESTORNO COMPRA LOJA X' }),
          tx('buy1', { accountId: CARD_ACC, amount: 50, description: 'PAGAMENTO FACIL MERCADO' }),
        ]);

        await ctx.run();

        expect(ctx.batchOf().creates.map((c) => c.externalId).sort()).toEqual(['buy1', 'ref1']);
        const ignored = ctx.entriesList().filter((e) => e.action === 'ignored');
        expect(ignored.map((e) => [e.pluggyTransactionId, e.reason, e.type]).sort()).toEqual([
          ['pay1', 'invoice_payment', 'income'],
          ['pay2', 'invoice_payment', 'income'],
        ]);
        expect(ctx.imported.store.has('imp-pay1')).toBe(false);
      });

      it('removes a payment that an earlier version imported as income', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        ctx.factory.world.transactions.set(CARD_ACC, [
          tx('pay1', { accountId: CARD_ACC, amount: -500, type: 'CREDIT', description: 'PAGAMENTO DE FATURA' }),
        ]);
        await ctx.seedTracked('pay1', { linkId: 'link-card' });

        await ctx.run();

        expect(ctx.batchOf().deletes).toEqual([{ externalId: 'pay1' }]);
        expect(ctx.imported.store.get('imp-pay1')!.state).toBe('removed');
      });

      it('a bank account line with a similar description is untouched (rule is card-only)', async () => {
        const ctx = setup();
        await ctx.seedStandard();
        ctx.factory.world.transactions.set(BANK_ACC, [
          tx('b1', { type: 'CREDIT', amount: 100, description: 'Pagamento recebido' }),
        ]);

        await ctx.run();

        expect(ctx.batchOf().creates.map((c) => c.externalId)).toEqual(['b1']);
        expect(ctx.entriesList().filter((e) => e.action === 'ignored')).toHaveLength(0);
      });
    });

    it('forwards card installments and sends one batch per item with Idempotency-Key pluggy-sync:<run>:<item>', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(CARD_ACC, [
        tx('c1', { accountId: CARD_ACC, amount: 100, creditCardMetadata: { installmentNumber: 2, totalInstallments: 5 } }),
      ]);

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(1);
      expect(ctx.importer.batches[0]!.idempotencyKey).toBe(`pluggy-sync:${RUN}:item-1`);
      expect(ctx.batchOf().userId).toBe(USER_A);
      expect(ctx.batchOf().creates[0]).toMatchObject({ installmentNumber: 2, installmentCount: 5 });
    });
  });

  describe('diff against imported transactions', () => {
    it('new id -> create; different fingerprint -> update; known + absent in window -> delete', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      const date = new Date().toISOString().slice(0, 10);
      ctx.factory.world.transactions.set(BANK_ACC, [
        tx('new', { amount: 5 }),
        tx('same', { description: 'SAME', amount: 7 }),
        tx('changed', { description: 'CHANGED NOW', amount: 9 }),
      ]);
      await ctx.seedTracked('same', { fingerprint: fingerprint('SAME', '7.00', date) });
      await ctx.seedTracked('changed', { fingerprint: 'stale' });
      await ctx.seedTracked('gone', { fingerprint: 'x' });

      await ctx.run();

      const batch = ctx.batchOf();
      expect(batch.creates.map((c) => c.externalId)).toEqual(['new']);
      expect(batch.updates.map((u) => u.externalId)).toEqual(['changed']);
      expect(batch.updates[0]).toMatchObject({ description: 'CHANGED NOW', amount: '9.00' });
      expect(batch.deletes).toEqual([{ externalId: 'gone' }]);
    });

    it('does not delete tracked transactions older than the window', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('old', { transactionDate: '2020-01-01' });

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
    });

    it('does not infer removals when pagination failed (item fails, no batch)', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('gone');
      ctx.factory.world.failListFor.add(BANK_ACC);

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
      expect([...ctx.runItems.store.values()][0]).toMatchObject({ status: 'failed', errorCode: 'pluggy_unavailable' });
      expect(ctx.imported.store.get('imp-gone')!.state).toBe('active');
      expect(ctx.runs.store.get(RUN)!.status).toBe('failed');
    });

    it('keeps a technical, secret-free detail of why reading Pluggy failed', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.failListFor.add(BANK_ACC);

      await ctx.run();

      const item = [...ctx.runItems.store.values()][0]!;
      expect(item.errorDetail).toContain(BANK_ACC);
      expect(item.errorDetail).toContain('Pluggy request failed with status 500');
      expect(ctx.runs.store.get(RUN)!.errorDetail).toBe(item.errorDetail);
      expect(item.errorDetail).not.toMatch(/secret/i);
    });

    it('records tracking for created transactions and logs one created entry each', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { description: 'PADARIA', amount: 23.5 })]);

      await ctx.run();

      const tracked = [...ctx.imported.store.values()][0]!;
      expect(tracked).toMatchObject({ userId: USER_A, linkId: 'link-bank', pluggyTransactionId: 't1', transactionsMsId: 'tx-t1', state: 'active' });
      expect(tracked.fingerprint).toBe(fingerprint('PADARIA', '23.50', tracked.transactionDate as string));
      expect(ctx.entriesList()).toEqual([
        expect.objectContaining({ action: 'created', description: 'PADARIA', amount: '23.50', type: 'expense', accountId: 'app-acc', categoryId: 'cat-1', transactionsMsId: 'tx-t1' }),
      ]);
    });

    it('skipped_user_edited on update marks the tracking diverged and logs it', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { amount: 9 })]);
      await ctx.seedTracked('t1', { fingerprint: 'stale' });
      ctx.importer.batchHandler = (input) => ({
        results: input.updates.map((u) => ({ op: 'update' as const, externalId: u.externalId, outcome: 'skipped_user_edited' as const, transaction: null })),
      });

      await ctx.run();

      expect(ctx.imported.store.get('imp-t1')!.state).toBe('diverged');
      expect(ctx.entriesList()[0]).toMatchObject({ action: 'skipped_user_edited', reason: 'skipped_user_edited' });
    });

    it('applied removal marks tracking removed', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('gone');

      await ctx.run();

      expect(ctx.imported.store.get('imp-gone')!.state).toBe('removed');
      expect(ctx.entriesList()[0]).toMatchObject({ action: 'removed' });
      expect(ctx.runs.store.get(RUN)!.removedCount).toBe(1);
    });

    it('reconciles duplicate_external / claimed_installment without local tracking (not counted as imported)', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('dup', { description: 'DUP', amount: 3 })]);
      ctx.factory.world.transactions.set(CARD_ACC, [
        tx('inst', { accountId: CARD_ACC, amount: 10, creditCardMetadata: { installmentNumber: 1, totalInstallments: 3 } }),
      ]);
      ctx.importer.batchHandler = (input) => ({
        results: [
          { op: 'create', externalId: 'dup', outcome: 'duplicate_external', transaction: null, matchedTransactionId: 'existing-1' },
          { op: 'create', externalId: 'inst', outcome: 'claimed_installment', matchedTransactionId: 'existing-2', transaction: snapshotOf('existing-2', input.creates.find((c) => c.externalId === 'inst')!) },
        ],
      });

      await ctx.run();

      const trackedDup = [...ctx.imported.store.values()].find((r) => r.pluggyTransactionId === 'dup')!;
      expect(trackedDup).toMatchObject({ transactionsMsId: 'existing-1', state: 'active', linkId: 'link-bank' });
      expect([...ctx.imported.store.values()].find((r) => r.pluggyTransactionId === 'inst')).toMatchObject({ transactionsMsId: 'existing-2' });
      const actions = ctx.entriesList().map((e) => [e.action, e.reason]);
      expect(actions).toEqual(expect.arrayContaining([['duplicate', 'reconciled'], ['duplicate', 'reconciled']]));
      const run = ctx.runs.store.get(RUN)!;
      expect(run.importedCount).toBe(0);
      expect(run.duplicateCount).toBe(2);
    });

    it('duplicate_equivalent is logged as duplicate and not tracked', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('eq', { description: 'EQ', amount: 3 })]);
      ctx.importer.batchHandler = () => ({
        results: [{ op: 'create', externalId: 'eq', outcome: 'duplicate_equivalent', transaction: null, matchedTransactionId: 'manual-1' }],
      });

      await ctx.run();

      expect(ctx.imported.store.size).toBe(0);
      expect(ctx.entriesList()[0]).toMatchObject({ action: 'duplicate', reason: 'duplicate_equivalent', description: 'EQ' });
    });

    it('projected installments become created entries without a Pluggy transaction id', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(CARD_ACC, [
        tx('c1', { accountId: CARD_ACC, amount: 100, creditCardMetadata: { installmentNumber: 2, totalInstallments: 4 } }),
      ]);
      ctx.importer.batchHandler = (input) => {
        const c = input.creates[0]!;
        const base = snapshotOf('c1', c);
        return {
          results: [{
            op: 'create', externalId: 'c1', outcome: 'created', transaction: base,
            projectedInstallments: [
              { ...base, id: 'proj-3', installmentNumber: 3 },
              { ...base, id: 'proj-4', installmentNumber: 4 },
            ],
          }],
        };
      };

      await ctx.run();

      const projected = ctx.entriesList().filter((e) => e.reason === 'projected_installment');
      expect(projected).toHaveLength(2);
      expect(projected.every((e) => e.action === 'created' && e.pluggyTransactionId === null)).toBe(true);
      expect(ctx.runs.store.get(RUN)!.importedCount).toBe(3);
      expect(ctx.imported.store.size).toBe(1);
    });
  });

  describe('items and run outcome', () => {
    it('keeps processing an item in needs_attention (reads available data)', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem('item-1', PLUGGY_ITEM, { status: 'needs_attention', statusReason: 'login_error' });
      await ctx.seedLink('link-bank', 'item-1', BANK_ACC, 'BANK');
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(1);
    });

    it('a batch 404 for a card/account turns the link ignored and fails the item', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(CARD_ACC, [tx('c1', { accountId: CARD_ACC })]);
      ctx.importer.batchHandler = () => {
        throw new TransactionsApiError('failed with status 404', 404, JSON.stringify({ code: 'NOT_FOUND', message: 'card not found: app-card' }));
      };

      await ctx.run();

      expect(ctx.links.store.get('link-card')).toMatchObject({ targetKind: 'ignored', apiCreditCardId: null });
      expect(ctx.links.store.get('link-bank')!.targetKind).toBe('account');
      expect([...ctx.runItems.store.values()][0]).toMatchObject({ status: 'failed', errorCode: 'reference_not_found' });
    });

    it('an error in one item does not stop the next; run becomes partial and only the good item advances last_success_at', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem('item-1', PLUGGY_ITEM, { createdAt: new Date(1) });
      await ctx.seedItem('item-2', PLUGGY_ITEM_2, { createdAt: new Date(2) });
      await ctx.seedLink('link-1', 'item-1', BANK_ACC, 'BANK', { apiAccountId: 'app-acc' });
      await ctx.seedLink('link-2', 'item-2', BANK_ACC_2, 'BANK', { apiAccountId: 'app-acc-2' });
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);
      ctx.factory.world.transactions.set(BANK_ACC_2, [tx('t2', { accountId: BANK_ACC_2 })]);
      let calls = 0;
      ctx.importer.batchHandler = (input) => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return { results: input.creates.map((c) => ({ op: 'create' as const, externalId: c.externalId, outcome: 'created' as const, transaction: snapshotOf(c.externalId, c) })) };
      };

      await ctx.run();

      const run = ctx.runs.store.get(RUN)!;
      expect(run.status).toBe('partial');
      expect(run.finishedAt).toBeInstanceOf(Date);
      expect(ctx.items.store.get('item-1')!.lastSuccessAt).toBeNull();
      expect(ctx.items.store.get('item-2')!.lastSuccessAt).toBeInstanceOf(Date);
      const statuses = [...ctx.runItems.store.values()].map((r) => [r.itemId, r.status]).sort();
      expect(statuses).toEqual([['item-1', 'failed'], ['item-2', 'success']]);
      expect([...ctx.runItems.store.values()].find((r) => r.status === 'failed')!.errorCode).toBe('import_failed');
    });

    it('run counts equal the entries (SC-005) and per-item counts are stored', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('a'), tx('b'), tx('c')]);
      await ctx.seedTracked('x');

      await ctx.run();

      const run = ctx.runs.store.get(RUN)!;
      const entries = ctx.entriesList();
      expect(run.importedCount).toBe(entries.filter((e) => e.action === 'created').length);
      expect(run.importedCount).toBe(3);
      expect(run.removedCount).toBe(1);
      expect(run.status).toBe('success');
      expect([...ctx.runItems.store.values()][0]).toMatchObject({ importedCount: 3, removedCount: 1, status: 'success' });
    });

    it('a run with nothing to do still succeeds and advances last_success_at', async () => {
      const ctx = setup();
      await ctx.seedStandard();

      await ctx.run();

      expect(ctx.runs.store.get(RUN)).toMatchObject({ status: 'success', importedCount: 0 });
      expect(ctx.items.store.get('item-1')!.lastSuccessAt).toBeInstanceOf(Date);
    });

    it('refused credentials: config needs_attention/invalid_credentials and run failed; next accepted run restores active', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.validSecret = 'different';

      await ctx.run();

      expect(ctx.configs.store.get('cfg-1')).toMatchObject({ status: 'needs_attention', statusReason: 'invalid_credentials' });
      expect(ctx.runs.store.get(RUN)).toMatchObject({ status: 'failed', errorCode: 'invalid_credentials' });
      expect(ctx.runs.store.get(RUN)!.finishedAt).toBeInstanceOf(Date);
      expect(ctx.importer.batches).toHaveLength(0);

      ctx.factory.validSecret = 'good-secret';
      await ctx.runs.save({ ...ctx.runs.store.get(RUN)!, status: 'running', errorCode: null, finishedAt: null });
      await ctx.run();

      expect(ctx.configs.store.get('cfg-1')).toMatchObject({ status: 'active', statusReason: null });
      expect(ctx.runs.store.get(RUN)!.status).toBe('success');
    });
  });

  describe('refresh (R5)', () => {
    const FIVE_MIN = 5 * 60 * 1000;
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    /** Runs while advancing the fake clock so polling sleeps resolve. */
    async function runAdvancing(ctx: ReturnType<typeof setup>, ms = 60_000) {
      const promise = ctx.run();
      await jest.advanceTimersByTimeAsync(ms);
      await promise;
    }

    async function ready(opts: { trigger?: 'scheduled' | 'manual'; refreshOnSchedule?: boolean }) {
      const ctx = setup(opts);
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);
      return ctx;
    }

    it('manual always refreshes; scheduled only with refresh_on_schedule', async () => {
      const manual = await ready({ trigger: 'manual' });
      manual.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATED']);
      await runAdvancing(manual);
      expect(manual.factory.world.refreshCalls).toEqual([PLUGGY_ITEM]);
      expect([...manual.runItems.store.values()][0]).toMatchObject({ refreshRequested: true, refreshOutcome: 'updated' });

      const scheduledOff = await ready({ trigger: 'scheduled', refreshOnSchedule: false });
      await scheduledOff.run();
      expect(scheduledOff.factory.world.refreshCalls).toEqual([]);
      expect([...scheduledOff.runItems.store.values()][0]!.refreshRequested).toBe(false);

      const scheduledOn = await ready({ trigger: 'scheduled', refreshOnSchedule: true });
      scheduledOn.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATED']);
      await runAdvancing(scheduledOn);
      expect(scheduledOn.factory.world.refreshCalls).toEqual([PLUGGY_ITEM]);
    });

    it('LOGIN_ERROR / WAITING_USER_INPUT mark the item needs_attention but data is still read', async () => {
      const ctx = await ready({ trigger: 'manual' });
      ctx.factory.world.statusSequence.set(PLUGGY_ITEM, ['LOGIN_ERROR']);

      await runAdvancing(ctx);

      expect(ctx.items.store.get('item-1')).toMatchObject({ status: 'needs_attention', statusReason: 'login_error' });
      expect(ctx.importer.batches).toHaveLength(1);
      expect([...ctx.runItems.store.values()][0]).toMatchObject({ refreshOutcome: 'login_error', status: 'success' });

      const waiting = await ready({ trigger: 'manual' });
      waiting.factory.world.statusSequence.set(PLUGGY_ITEM, ['WAITING_USER_INPUT']);
      await runAdvancing(waiting);
      expect(waiting.items.store.get('item-1')).toMatchObject({ status: 'needs_attention', statusReason: 'waiting_user_input' });
    });

    it('an UPDATED item recovers from needs_attention', async () => {
      const ctx = await ready({ trigger: 'manual' });
      await ctx.items.save({ ...ctx.items.store.get('item-1')!, status: 'needs_attention', statusReason: 'login_error' });
      ctx.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATED']);

      await runAdvancing(ctx);

      expect(ctx.items.store.get('item-1')).toMatchObject({ status: 'active', statusReason: null });
    });

    it('times out after 5 minutes (polling every 10 s), records timeout and still reads data', async () => {
      const ctx = await ready({ trigger: 'manual' });
      ctx.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATING']);

      const promise = ctx.run();
      await jest.advanceTimersByTimeAsync(FIVE_MIN + 15_000);
      await promise;

      expect([...ctx.runItems.store.values()][0]).toMatchObject({ refreshOutcome: 'timeout', status: 'success' });
      expect(ctx.importer.batches).toHaveLength(1);
    });

    it('ItemAlreadyUpdatingError only waits for the running update', async () => {
      const ctx = await ready({ trigger: 'manual' });
      ctx.factory.world.refreshError = new ItemAlreadyUpdatingError(PLUGGY_ITEM);
      ctx.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATING', 'UPDATING', 'UPDATED']);

      const promise = ctx.run();
      await jest.advanceTimersByTimeAsync(40_000);
      await promise;

      expect([...ctx.runItems.store.values()][0]).toMatchObject({ refreshOutcome: 'updated', status: 'success' });
      expect(ctx.importer.batches).toHaveLength(1);
    });
  });

  describe('review fixes', () => {
    it('poisonous transactions: trims, truncates to 120, replaces empty description; zero / 3+ decimals never reach the batch', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [
        tx('long', { description: 'x'.repeat(200) }),
        tx('blank', { description: '   ' }),
        tx('padded', { description: '  PADARIA  ' }),
        tx('zero', { amount: 0 }),
        tx('frac', { amount: 10.005 }),
        tx('nan', { amount: Number.NaN }),
      ]);

      await ctx.run();

      const creates = ctx.batchOf().creates;
      expect(creates.map((c) => c.externalId).sort()).toEqual(['blank', 'long', 'padded']);
      expect(creates.find((c) => c.externalId === 'long')!.description).toBe('x'.repeat(120));
      expect(creates.find((c) => c.externalId === 'blank')!.description).toBe('—');
      expect(creates.find((c) => c.externalId === 'padded')!.description).toBe('PADARIA');
      const errors = ctx.entriesList().filter((e) => e.action === 'error');
      expect(errors.map((e) => [e.pluggyTransactionId, e.reason]).sort()).toEqual([
        ['frac', 'invalid_amount'], ['nan', 'invalid_amount'], ['zero', 'invalid_amount'],
      ]);
      expect(ctx.runs.store.get(RUN)!.status).toBe('partial');
      expect(ctx.items.store.get('item-1')!.lastSuccessAt).toBeInstanceOf(Date);
    });

    it('an invalid transaction that is already tracked is not inferred as removed', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('zero');
      ctx.factory.world.transactions.set(BANK_ACC, [tx('zero', { amount: 0 })]);

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
    });

    it.each([['UPDATING'], ['LOGIN_ERROR'], ['WAITING_USER_INPUT']] as const)(
      'does not emit removals when the observed item status is %s',
      async (status) => {
        const ctx = setup();
        await ctx.seedStandard();
        await ctx.seedTracked('gone');
        ctx.factory.world.items.set(PLUGGY_ITEM, { ...ctx.factory.world.items.get(PLUGGY_ITEM)!, status });

        await ctx.run();

        expect(ctx.importer.batches).toHaveLength(0);
        expect(ctx.imported.store.get('imp-gone')!.state).toBe('active');
      },
    );

    it('does not emit removals when the status could not be read', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('gone');
      ctx.factory.world.items.delete(PLUGGY_ITEM); // getItem -> 404

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
    });

    it('emits removals when the observed status is OUTDATED', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      await ctx.seedTracked('gone');
      ctx.factory.world.items.set(PLUGGY_ITEM, { ...ctx.factory.world.items.get(PLUGGY_ITEM)!, status: 'OUTDATED' });

      await ctx.run();

      expect(ctx.batchOf().deletes).toEqual([{ externalId: 'gone' }]);
    });

    it('heartbeat: refreshes running_since before each item', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem('item-1', PLUGGY_ITEM, { createdAt: new Date(1) });
      await ctx.seedItem('item-2', PLUGGY_ITEM_2, { createdAt: new Date(2) });
      const old = new Date(Date.now() - 25 * 60 * 1000);
      await ctx.configs.update({ id: 'cfg-1' }, { runningSince: old } as never);

      await ctx.run();

      expect((ctx.configs.store.get('cfg-1')!.runningSince as Date).getTime()).toBeGreaterThan(old.getTime() + 60_000);
    });

    it('a run whose claim was taken over does not overwrite the interrupted run nor keep importing', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);
      await ctx.configs.update({ id: 'cfg-1' }, { runningRunId: 'other-run' } as never);
      await ctx.runs.save({ ...ctx.runs.store.get(RUN)!, status: 'failed', errorCode: 'interrupted' });

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(0);
      expect(ctx.runs.store.get(RUN)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
    });

    it('a rejected create (outcome error) makes the item failed, the run partial and keeps last_success_at', async () => {
      const ctx = setup();
      await ctx.seedConfig();
      await ctx.seedItem('item-1', PLUGGY_ITEM, { createdAt: new Date(1) });
      await ctx.seedItem('item-2', PLUGGY_ITEM_2, { createdAt: new Date(2) });
      await ctx.seedLink('link-1', 'item-1', BANK_ACC, 'BANK');
      await ctx.seedLink('link-2', 'item-2', BANK_ACC_2, 'BANK', { apiAccountId: 'app-acc-2' });
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);
      ctx.factory.world.transactions.set(BANK_ACC_2, [tx('t2', { accountId: BANK_ACC_2 })]);
      ctx.importer.batchHandler = (input) => ({
        results: input.creates.map((c) =>
          c.externalId === 't1'
            ? { op: 'create' as const, externalId: c.externalId, outcome: 'error' as never, transaction: null }
            : { op: 'create' as const, externalId: c.externalId, outcome: 'created' as const, transaction: snapshotOf(c.externalId, c) },
        ),
      });

      await ctx.run();

      expect(ctx.items.store.get('item-1')!.lastSuccessAt).toBeNull();
      expect(ctx.items.store.get('item-2')!.lastSuccessAt).toBeInstanceOf(Date);
      expect(ctx.runs.store.get(RUN)!.status).toBe('partial');
      expect([...ctx.runItems.store.values()].find((r) => r.itemId === 'item-1')).toMatchObject({ status: 'failed', errorCount: 1 });
    });

    it('window is per link: a link without tracking reads 90+3 days even when the item has last_success_at', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      const before = Date.now();
      await ctx.items.save({ ...ctx.items.store.get('item-1')!, lastSuccessAt: new Date(before - 2 * DAY_MS) });
      await ctx.seedTracked('known', { transactionDate: new Date(before).toISOString().slice(0, 10) });

      await ctx.run();

      const from = (id: string) => ctx.factory.world.listCalls.find((c) => c.accountId === id)!.from.toISOString().slice(0, 10);
      expect(from(BANK_ACC)).toBe(new Date(before - 5 * DAY_MS).toISOString().slice(0, 10));
      expect(from(CARD_ACC)).toBe(new Date(before - 93 * DAY_MS).toISOString().slice(0, 10));
    });

    it('a transaction deleted by the user is never recreated on later runs', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { amount: 9 })]);
      await ctx.seedTracked('t1', { fingerprint: 'stale' });
      ctx.importer.batchHandler = (input) => ({
        results: input.updates.map((u) => ({ op: 'update' as const, externalId: u.externalId, outcome: 'not_found' as const, transaction: null })),
      });

      await ctx.run();

      expect(ctx.imported.store.get('imp-t1')!.state).toBe('deleted_by_user');
      ctx.importer.batchHandler = (input) => ({ results: input.creates.map((c) => ({ op: 'create' as const, externalId: c.externalId, outcome: 'created' as const, transaction: snapshotOf(c.externalId, c) })) });
      await ctx.runs.save({ ...ctx.runs.store.get(RUN)!, status: 'running', finishedAt: null });

      await ctx.run();

      expect(ctx.importer.batches).toHaveLength(1); // only the first run talked to the api
    });

    it('scheduled run without refresh records the observed LOGIN_ERROR in refreshOutcome and the item log', async () => {
      const ctx = setup({ trigger: 'scheduled', refreshOnSchedule: false });
      await ctx.seedStandard();
      ctx.factory.world.items.set(PLUGGY_ITEM, { ...ctx.factory.world.items.get(PLUGGY_ITEM)!, status: 'LOGIN_ERROR' });

      await ctx.run();

      expect(ctx.items.store.get('item-1')).toMatchObject({ status: 'needs_attention', statusReason: 'login_error' });
      const runItem = [...ctx.runItems.store.values()][0]!;
      expect(runItem).toMatchObject({ refreshRequested: false, refreshOutcome: 'login_error', errorCode: 'login_error' });
      expect(runItem.errorMessage).toEqual(expect.any(String));
    });

    it('removed entries use the tracked data when the api returns no snapshot', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { description: 'PADARIA', amount: 23.5 })]);
      await ctx.run();
      const date = ctx.imported.store.get('imp-t1') ?? [...ctx.imported.store.values()][0]!;
      expect(date).toMatchObject({ description: 'PADARIA', amount: '23.50' });

      ctx.factory.world.transactions.set(BANK_ACC, []);
      ctx.importer.batchHandler = (input) => ({
        results: input.deletes.map((d) => ({ op: 'delete' as const, externalId: d.externalId, outcome: 'removed' as const, transaction: null })),
      });
      await ctx.runs.save({ ...ctx.runs.store.get(RUN)!, status: 'running', finishedAt: null });
      await ctx.items.save({ ...ctx.items.store.get('item-1')!, lastSuccessAt: new Date(Date.now() - DAY_MS) });

      await ctx.run();

      const removed = ctx.entriesList().find((e) => e.action === 'removed')!;
      expect(removed).toMatchObject({ description: 'PADARIA', amount: '23.50', type: 'expense' });
    });

    it('when the api confirmed the batch but local tracking fails, the item log says so', async () => {
      const ctx = setup();
      await ctx.seedStandard();
      ctx.factory.world.transactions.set(BANK_ACC, [tx('t1')]);
      jest.spyOn(ctx.imported, 'save').mockRejectedValueOnce(new Error('db down'));

      await ctx.run();

      const runItem = [...ctx.runItems.store.values()][0]!;
      expect(runItem.status).toBe('failed');
      expect(runItem.errorMessage).toContain('confirmad');
      expect(runItem.errorMessage).not.toContain('Não foi possível gravar');
      expect(ctx.items.store.get('item-1')!.lastSuccessAt).toBeNull();
    });
  });

  describe('logging hygiene (T064)', () => {
    it('never logs the client secret, apiKey, descriptions or amounts during upsertConfig + run', async () => {
      const captured: string[] = [];
      const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
          captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
        }),
      );
      try {
        const ctx = setup({ trigger: 'manual' });
        const configs = ctx.configs;
        const service = new PluggySyncService(
          asRepo(configs), asRepo(ctx.items), asRepo(ctx.runs), ctx.cipher, ctx.factory,
          asRepo(ctx.links), asRepo(ctx.runItems), asRepo(ctx.entries),
          emptyRepo(), emptyRepo(), emptyRepo(),
          ctx.importer, new FakeDataSource([]) as never, ctx.runner,
        );
        await service.upsertConfig(USER_A, {
          clientId: 'client-xyz', clientSecret: 'good-secret', intervalHours: 24, refreshOnSchedule: false, enabled: true,
        });
        const cfgId = [...configs.store.values()][0]!.id;
        await configs.update({ id: cfgId }, { runningRunId: RUN, runningSince: new Date() } as never);
        await ctx.seedItem();
        await ctx.seedLink('link-bank', 'item-1', BANK_ACC, 'BANK');
        await ctx.runs.save({ id: RUN, userId: USER_A, trigger: 'manual', status: 'running', startedAt: new Date() } as never);
        ctx.factory.world.transactions.set(BANK_ACC, [tx('t1', { description: 'SEGREDO-DESCRICAO', amount: 987.65 })]);
        ctx.factory.world.statusSequence.set(PLUGGY_ITEM, ['UPDATED']);
        ctx.importer.batchHandler = () => {
          throw new Error('batch failed');
        };

        await ctx.runner.run(RUN, cfgId, 'manual');
      } finally {
        spies.forEach((s) => s.mockRestore());
      }

      const logs = captured.join('\n');
      expect(logs).not.toContain('good-secret');
      expect(logs).not.toContain('SEGREDO-DESCRICAO');
      expect(logs).not.toContain('987.65');
      expect(logs.toLowerCase()).not.toContain('apikey');
    });
  });
});
