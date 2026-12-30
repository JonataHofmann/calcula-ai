import { randomBytes } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { PLUGGY_SYNC_ERROR_CODES } from '@finance/contracts';
import { CredentialsCipher } from './credentials-cipher';
import { PluggySyncService } from './pluggy-sync.service';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import { LinkedAccountEntity } from '../bank-connections/entities/linked-account.entity';
import { LinkedCreditCardEntity } from '../bank-connections/entities/linked-credit-card.entity';
import { BankConnectionEntity } from '../bank-connections/entities/bank-connection.entity';
import type { PluggyAccount } from '../bank-connections/pluggy-client.port';
import {
  FakeDataSource,
  FakePluggyClientFactory,
  FakeTransactionsImporter,
  asRepo,
  makeRepo,
} from './__testing__/fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function setup() {
  const configs = makeRepo<PluggySyncConfigEntity & Record<string, unknown>>();
  const items = makeRepo<PluggySyncItemEntity & Record<string, unknown>>();
  const runs = makeRepo<PluggyImportRunEntity & Record<string, unknown>>();
  const links = makeRepo<PluggySyncAccountLinkEntity & Record<string, unknown>>();
  const runItems = makeRepo<PluggyImportRunItemEntity & Record<string, unknown>>();
  const entries = makeRepo<PluggyImportRunEntryEntity & Record<string, unknown>>();
  const legacyAccounts = makeRepo<LinkedAccountEntity & Record<string, unknown>>();
  const legacyCards = makeRepo<LinkedCreditCardEntity & Record<string, unknown>>();
  const connections = makeRepo<BankConnectionEntity & Record<string, unknown>>();
  const factory = new FakePluggyClientFactory();
  const importer = new FakeTransactionsImporter();
  const runner = { run: jest.fn(async () => undefined) };
  const dataSource = new FakeDataSource([
    [PluggySyncItemEntity, items],
    [PluggySyncAccountLinkEntity, links],
  ]);
  const cipher = new CredentialsCipher(randomBytes(32).toString('base64'));
  const service = new PluggySyncService(
    asRepo(configs),
    asRepo(items),
    asRepo(runs),
    cipher,
    factory,
    asRepo(links),
    asRepo(runItems),
    asRepo(entries),
    asRepo(legacyAccounts),
    asRepo(legacyCards),
    asRepo(connections),
    importer,
    dataSource as never,
    runner as never,
  );
  return {
    service, configs, items, runs, links, runItems, entries, legacyAccounts, legacyCards, connections,
    factory, cipher, importer, runner, dataSource,
  };
}

const base = {
  clientId: 'client-abcd1234',
  clientSecret: 'good-secret',
  intervalHours: 24 as const,
  refreshOnSchedule: false,
  enabled: true,
};

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('PluggySyncService', () => {
  describe('config', () => {
    it('rejects creating a config without a secret', async () => {
      const { service, configs } = setup();
      const { clientSecret: _omit, ...withoutSecret } = base;

      const error = await catchError(service.upsertConfig(USER_A, withoutSecret));

      expect((error as Error).name).toMatch(/ValidationError$/);
      expect(configs.store.size).toBe(0);
    });

    it('rejects invalid credentials with 422 pluggy_invalid_credentials and stores nothing', async () => {
      const { service, configs } = setup();

      const error = await catchError(service.upsertConfig(USER_A, { ...base, clientSecret: 'wrong' }));

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(422);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: PLUGGY_SYNC_ERROR_CODES.invalidCredentials,
      });
      expect(configs.store.size).toBe(0);
    });

    it('creates a config validating credentials, encrypting the secret and returning no secret', async () => {
      const { service, configs, factory, cipher } = setup();

      const dto = await service.upsertConfig(USER_A, base);

      expect(factory.clients[0]!.authCalls).toBe(1);
      const stored = [...configs.store.values()][0]!;
      expect(stored.userId).toBe(USER_A);
      expect(stored.clientSecretCiphertext.toString('utf8')).not.toContain('good-secret');
      expect(cipher.decrypt({
        ciphertext: stored.clientSecretCiphertext,
        iv: stored.clientSecretIv,
        tag: stored.clientSecretTag,
        keyVersion: stored.keyVersion,
      })).toBe('good-secret');
      expect(dto).toMatchObject({
        clientIdHint: '1234',
        clientSecretSet: true,
        intervalHours: 24,
        status: 'active',
        statusReason: null,
        running: false,
      });
      const serialized = JSON.stringify(dto);
      expect(serialized).not.toContain('good-secret');
      expect(serialized).not.toContain('Ciphertext');
      expect(serialized).not.toContain('ciphertext');
    });

    it('updating only the interval keeps the stored secret and does not call /auth', async () => {
      const { service, configs, factory } = setup();
      await service.upsertConfig(USER_A, base);
      const before = [...configs.store.values()][0]!;
      const authCalls = factory.clients.reduce((n, c) => n + c.authCalls, 0);

      const { clientSecret: _omit, ...withoutSecret } = base;
      const dto = await service.upsertConfig(USER_A, { ...withoutSecret, intervalHours: 6 });

      expect(factory.clients.reduce((n, c) => n + c.authCalls, 0)).toBe(authCalls);
      const after = [...configs.store.values()][0]!;
      expect(after.clientSecretCiphertext.equals(before.clientSecretCiphertext)).toBe(true);
      expect(dto.intervalHours).toBe(6);
    });

    it('recomputes next_run_at when the interval changes', async () => {
      const { service, configs } = setup();
      await service.upsertConfig(USER_A, base);
      const row = [...configs.store.values()][0]!;
      const last = new Date(Date.now() - 60 * 60 * 1000);
      row.lastRunAt = last;
      await configs.save(row);

      const { clientSecret: _omit, ...withoutSecret } = base;
      await service.upsertConfig(USER_A, { ...withoutSecret, intervalHours: 12 });

      const after = [...configs.store.values()][0]!;
      expect(after.nextRunAt.getTime()).toBe(last.getTime() + 12 * 60 * 60 * 1000);
    });

    it('changing the secret revalidates, invalidates the client cache and restores status to active', async () => {
      const { service, configs, factory } = setup();
      await service.upsertConfig(USER_A, base);
      const row = [...configs.store.values()][0]!;
      row.status = 'needs_attention';
      row.statusReason = 'invalid_credentials';
      await configs.save(row);
      factory.validSecret = 'new-good';

      const dto = await service.upsertConfig(USER_A, { ...base, clientSecret: 'new-good' });

      expect(factory.invalidated).toContain(row.id);
      expect(factory.created.at(-1)).toMatchObject({ clientSecret: 'new-good' });
      expect(dto.status).toBe('active');
      expect(dto.statusReason).toBeNull();
    });

    it('a rejected new secret leaves the previous config untouched', async () => {
      const { service, configs } = setup();
      await service.upsertConfig(USER_A, base);
      const before = [...configs.store.values()][0]!;

      const error = await catchError(service.upsertConfig(USER_A, { ...base, clientSecret: 'bad' }));

      expect((error as HttpException).getStatus()).toBe(422);
      const after = [...configs.store.values()][0]!;
      expect(after.clientSecretCiphertext.equals(before.clientSecretCiphertext)).toBe(true);
    });

    it('disabling preserves data and enabling again schedules a run now', async () => {
      const { service, configs } = setup();
      await service.upsertConfig(USER_A, base);
      const { clientSecret: _omit, ...withoutSecret } = base;

      const off = await service.upsertConfig(USER_A, { ...withoutSecret, enabled: false });
      expect(off.enabled).toBe(false);
      expect(off.clientSecretSet).toBe(true);

      const row = [...configs.store.values()][0]!;
      row.nextRunAt = new Date(Date.now() + 10 * 60 * 60 * 1000);
      await configs.save(row);
      const before = Date.now();
      await service.upsertConfig(USER_A, { ...withoutSecret, enabled: true });
      const after = [...configs.store.values()][0]!;
      expect(after.nextRunAt.getTime()).toBeLessThanOrEqual(Date.now());
      expect(after.nextRunAt.getTime()).toBeGreaterThanOrEqual(before - 1);
    });

    it('isolates users: B cannot read or change the config of A', async () => {
      const { service } = setup();
      await service.upsertConfig(USER_A, base);

      const error = await catchError(service.getConfig(USER_B));
      expect((error as Error).name).toBe('PluggySyncConfigNotFoundError');

      const { clientSecret: _omit, ...withoutSecret } = base;
      const updateError = await catchError(service.upsertConfig(USER_B, withoutSecret));
      expect((updateError as Error).name).toMatch(/ValidationError$/);
    });
  });

  describe('status', () => {
    it('reports not configured', async () => {
      const { service } = setup();
      expect(await service.getStatus(USER_A)).toEqual({ configured: false, needsAttention: false, reasons: [] });
    });

    it('is healthy for a fresh config', async () => {
      const { service } = setup();
      await service.upsertConfig(USER_A, base);
      expect(await service.getStatus(USER_A)).toEqual({ configured: true, needsAttention: false, reasons: [] });
    });

    it('collects config, item and last-run reasons for this user only', async () => {
      const { service, configs, items, runs } = setup();
      await service.upsertConfig(USER_A, base);
      const cfg = [...configs.store.values()][0]!;
      cfg.status = 'needs_attention';
      cfg.statusReason = 'invalid_credentials';
      await configs.save(cfg);
      await items.save({
        id: 'i1', userId: USER_A, configId: cfg.id, pluggyItemId: 'p1', institutionName: 'Itaú',
        status: 'needs_attention', statusReason: 'login_error',
      } as never);
      await items.save({
        id: 'i2', userId: USER_B, configId: 'other', pluggyItemId: 'p2', institutionName: 'Nubank',
        status: 'needs_attention', statusReason: 'login_error',
      } as never);
      await runs.save({
        id: 'r1', userId: USER_A, trigger: 'scheduled', status: 'failed', startedAt: new Date(),
        errorCode: 'pluggy_unavailable', errorMessage: 'Pluggy fora do ar',
      } as never);

      const status = await service.getStatus(USER_A);

      expect(status.configured).toBe(true);
      expect(status.needsAttention).toBe(true);
      expect(status.reasons.map((r) => r.kind).sort()).toEqual(['config', 'item', 'last_run']);
      expect(JSON.stringify(status)).not.toContain('Nubank');
      expect(status.reasons.find((r) => r.kind === 'last_run')).toMatchObject({
        runId: 'r1',
        code: 'pluggy_unavailable',
      });
    });

    it('does not flag a successful last run', async () => {
      const { service, runs } = setup();
      await service.upsertConfig(USER_A, base);
      await runs.save({ id: 'r1', userId: USER_A, trigger: 'manual', status: 'success', startedAt: new Date() } as never);
      expect((await service.getStatus(USER_A)).needsAttention).toBe(false);
    });
  });

  describe('items', () => {
    const ITEM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const ITEM_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';
    const BANK_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const CARD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const BANK2_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc';
    const bankAccount: PluggyAccount = {
      id: BANK_ID, itemId: ITEM, type: 'BANK', name: 'Conta Corrente', number: '0001-1234',
      balance: 1520.33, currencyCode: 'BRL', creditData: null,
    };
    const cardAccount: PluggyAccount = {
      id: CARD_ID, itemId: ITEM, type: 'CREDIT', name: 'Itaú Visa', number: '4111111111119876',
      balance: 100, currencyCode: 'BRL',
      creditData: {
        brand: 'VISA', creditLimit: 8000, availableCreditLimit: 7000,
        balanceCloseDate: '2026-12-25T00:00:00.000Z', balanceDueDate: '2027-01-05T00:00:00.000Z',
      },
    };
    const investment = { ...bankAccount, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', type: 'INVESTMENT' } as unknown as PluggyAccount;

    async function configured() {
      const ctx = setup();
      await ctx.service.upsertConfig(USER_A, base);
      ctx.factory.world.addItem(ITEM, 'Itaú');
      ctx.factory.world.accounts.set(ITEM, [bankAccount, cardAccount, investment]);
      return ctx;
    }

    const linkBank = (accountId = 'app-acc-1') => ({
      pluggyAccountId: BANK_ID,
      target: { kind: 'existing_account' as const, accountId },
    });
    const linkCard = (creditCardId = 'app-card-1') => ({
      pluggyAccountId: CARD_ID,
      target: { kind: 'existing_card' as const, creditCardId },
    });

    it('preview lists only BANK/CREDIT accounts and derives closingDay/dueDay with decimal strings', async () => {
      const { service } = await configured();

      const preview = await service.previewItem(USER_A, ITEM);

      expect(preview).toMatchObject({ pluggyItemId: ITEM, institutionName: 'Itaú', itemStatus: 'UPDATED' });
      expect(preview.accounts.map((a) => a.type)).toEqual(['BANK', 'CREDIT']);
      expect(preview.accounts[0]).toMatchObject({ balance: '1520.33', maskedNumber: '…1234', currencyCode: 'BRL' });
      expect(preview.accounts[1]!.creditData).toEqual({
        brand: 'VISA', creditLimit: '8000.00', closingDay: 25, dueDay: 5,
      });
    });

    it('preview requires an enabled configuration', async () => {
      const { service } = setup();
      const error = await catchError(service.previewItem(USER_A, ITEM));
      expect((error as HttpException).getStatus()).toBe(422);
      expect((error as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.notConfigured });
    });

    it('preview of an unknown Pluggy item is 404 pluggy_item_not_found', async () => {
      const { service } = await configured();
      const error = await catchError(service.previewItem(USER_A, ITEM_2));
      expect((error as HttpException).getStatus()).toBe(404);
      expect((error as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.itemNotFound });
    });

    it('an item already registered (not removed) is 409; after removal it can be registered again', async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k1');

      const previewError = await catchError(service.previewItem(USER_A, ITEM));
      expect((previewError as HttpException).getStatus()).toBe(409);
      expect((previewError as HttpException).getResponse()).toMatchObject({
        code: PLUGGY_SYNC_ERROR_CODES.itemAlreadyRegistered,
      });
      const createError = await catchError(
        service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('x'), linkCard('y')] }, 'k2'),
      );
      expect((createError as HttpException).getResponse()).toMatchObject({
        code: PLUGGY_SYNC_ERROR_CODES.itemAlreadyRegistered,
      });

      await service.removeItem(USER_A, created.id);
      const again = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k3');
      expect(again.id).not.toBe(created.id);
      expect(again.links).toHaveLength(2);
    });

    it('rejects BANK->card and CREDIT->account links with 422 pluggy_link_type_mismatch', async () => {
      const { service } = await configured();
      const bankToCard = await catchError(
        service.createItem(USER_A, 'tok', {
          pluggyItemId: ITEM,
          links: [{ pluggyAccountId: BANK_ID, target: { kind: 'existing_card', creditCardId: 'c' } }, linkCard()],
        }, 'k'),
      );
      const creditToAccount = await catchError(
        service.createItem(USER_A, 'tok', {
          pluggyItemId: ITEM,
          links: [linkBank(), { pluggyAccountId: CARD_ID, target: { kind: 'existing_account', accountId: 'a' } }],
        }, 'k'),
      );
      for (const error of [bankToCard, creditToAccount]) {
        expect((error as HttpException).getStatus()).toBe(422);
        expect((error as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.linkTypeMismatch });
      }
    });

    it('requires every account of the item in links', async () => {
      const { service, items } = await configured();
      const error = await catchError(service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank()] }, 'k'));
      expect((error as Error).name).toMatch(/ValidationError$/);
      expect(items.store.size).toBe(0);
    });

    it('rejects an app account already linked by another Pluggy item with 409 pluggy_link_conflict', async () => {
      const { service, factory } = await configured();
      await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('app-acc-1'), linkCard('app-card-1')] }, 'k1');
      factory.world.addItem(ITEM_2, 'Nubank');
      factory.world.accounts.set(ITEM_2, [{ ...bankAccount, id: BANK2_ID, itemId: ITEM_2 }]);

      const error = await catchError(
        service.createItem(USER_A, 'tok', {
          pluggyItemId: ITEM_2,
          links: [{ pluggyAccountId: BANK2_ID, target: { kind: 'existing_account', accountId: 'app-acc-1' } }],
        }, 'k2'),
      );

      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.linkConflict });
    });

    it('rejects an app account/card linked by an active feature-006 connection, but not a disconnected one', async () => {
      const { service, legacyAccounts, legacyCards, connections } = await configured();
      await connections.save({ id: 'conn-active', userId: USER_A, status: 'active' } as never);
      await connections.save({ id: 'conn-off', userId: USER_A, status: 'disconnected' } as never);
      await legacyAccounts.save({ id: 'la1', userId: USER_A, bankConnectionId: 'conn-active', apiAccountId: 'app-acc-1' } as never);
      await legacyCards.save({ id: 'lc1', userId: USER_A, bankConnectionId: 'conn-off', apiCreditCardId: 'app-card-1' } as never);

      const accountConflict = await catchError(
        service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('app-acc-1'), linkCard()] }, 'k1'),
      );
      expect((accountConflict as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.linkConflict });

      // card linked only by a disconnected 006 connection is free
      const ok = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('app-acc-2'), linkCard('app-card-1')] }, 'k2');
      expect(ok.links).toHaveLength(2);
    });

    it('an account/card of another user is 404 (assertOwned) and nothing is persisted', async () => {
      const { service, importer, items, links } = await configured();
      importer.foreignAccounts.add('alien-acc');

      const error = await catchError(service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('alien-acc'), linkCard()] }, 'k'));

      expect((error as Error).name).toBe('LinkTargetNotFoundError');
      expect(items.store.size).toBe(0);
      expect(links.store.size).toBe(0);
    });

    it('new_account/new_card create the synced resources (catalog slugs) and persist the links in one transaction', async () => {
      const { service, importer, dataSource, links } = await configured();

      const dto = await service.createItem(USER_A, 'tok', {
        pluggyItemId: ITEM,
        links: [
          { pluggyAccountId: BANK_ID, target: { kind: 'new_account', name: 'Itaú CC', bankId: 'itau', icon: 'wallet', color: 'blue' } as never },
          { pluggyAccountId: CARD_ID, target: { kind: 'new_card', name: 'Itaú Visa', lastDigits: '9876', brandId: 'visa', limit: '8000.00', closingDay: 25, dueDay: 5 } },
        ],
      }, 'k');

      expect(importer.createdAccounts).toEqual([
        { userId: USER_A, pluggyAccountId: BANK_ID, name: 'Itaú CC', bankId: 'itau', icon: 'wallet', color: 'blue' },
      ]);
      expect(importer.createdCards).toEqual([
        { userId: USER_A, pluggyAccountId: CARD_ID, name: 'Itaú Visa', lastDigits: '9876', brandId: 'visa', limit: '8000.00', closingDay: 25, dueDay: 5 },
      ]);
      expect(dto.links.find((l) => l.type === 'BANK')).toMatchObject({ targetKind: 'account', accountId: 'api-account-1', creditCardId: null });
      expect(dto.links.find((l) => l.type === 'CREDIT')).toMatchObject({ targetKind: 'credit_card', creditCardId: 'api-card-1', accountId: null });
      expect(dataSource.transactions).toBe(1);
      expect([...links.store.values()].every((l) => l.userId === USER_A)).toBe(true);
    });

    it('ignore links are stored as ignored', async () => {
      const { service } = await configured();
      const dto = await service.createItem(USER_A, 'tok', {
        pluggyItemId: ITEM,
        links: [linkBank(), { pluggyAccountId: CARD_ID, target: { kind: 'ignore' } }],
      }, 'k');
      expect(dto.links.find((l) => l.type === 'CREDIT')).toMatchObject({ targetKind: 'ignored', accountId: null, creditCardId: null });
    });

    it('the same Idempotency-Key returns the same result without creating anything twice', async () => {
      const { service, importer, items } = await configured();
      const input = {
        pluggyItemId: ITEM,
        links: [linkBank(), { pluggyAccountId: CARD_ID, target: { kind: 'new_card' as const, name: 'V', lastDigits: '9876', brandId: 'visa', limit: '1.00', closingDay: 1, dueDay: 2 } }],
      };

      const first = await service.createItem(USER_A, 'tok', input as never, 'same-key');
      const second = await service.createItem(USER_A, 'tok', input as never, 'same-key');

      expect(second).toEqual(first);
      expect(items.store.size).toBe(1);
      expect(importer.createdCards).toHaveLength(1);
    });

    it('replaceLinks remaps the links of the item', async () => {
      const { service, links } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('app-acc-1'), linkCard('app-card-1')] }, 'k');

      const dto = await service.replaceLinks(USER_A, 'tok', created.id, [
        linkBank('app-acc-9'),
        { pluggyAccountId: CARD_ID, target: { kind: 'ignore' } },
      ]);

      expect(dto.links.find((l) => l.type === 'BANK')!.accountId).toBe('app-acc-9');
      expect(dto.links.find((l) => l.type === 'CREDIT')!.targetKind).toBe('ignored');
      expect(links.store.size).toBe(2);
    });

    it('replaceLinks lets an item keep its own app account (no self-conflict)', async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank('app-acc-1'), linkCard('app-card-1')] }, 'k');
      const dto = await service.replaceLinks(USER_A, 'tok', created.id, [linkBank('app-acc-1'), linkCard('app-card-1')]);
      expect(dto.links).toHaveLength(2);
    });

    it('lists only the user\'s non-removed items; remove keeps imported transactions and logs', async () => {
      const { service, entries, links, items } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k');
      await entries.save({ id: 'e1', runId: 'r1', userId: USER_A } as never);
      expect(await service.listItems(USER_A)).toHaveLength(1);
      expect(await service.listItems(USER_B)).toEqual([]);

      await service.removeItem(USER_A, created.id);

      expect(await service.listItems(USER_A)).toEqual([]);
      const stored = items.store.get(created.id)!;
      expect(stored.status).toBe('removed');
      expect(stored.removedAt).toBeInstanceOf(Date);
      expect(entries.store.size).toBe(1);
      // links survive for history but no longer hold the app accounts
      expect(links.store.size).toBe(2);
      expect([...links.store.values()].every((l) => l.apiAccountId === null && l.apiCreditCardId === null)).toBe(true);
    });

    it('stores the optional user name on creation and lists it next to the institution', async () => {
      const { service } = await configured();
      const named = await service.createItem(
        USER_A, 'tok', { pluggyItemId: ITEM, name: 'Nubank pessoal', links: [linkBank(), linkCard()] }, 'k-name',
      );
      expect(named).toMatchObject({ name: 'Nubank pessoal', institutionName: 'Itaú' });
      expect((await service.listItems(USER_A))[0]).toMatchObject({ name: 'Nubank pessoal' });
    });

    it('has no name when none is given', async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k-noname');
      expect(created.name).toBeNull();
    });

    it('renames and clears the name locally, keeping links and status', async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k-ren');

      const renamed = await service.renameItem(USER_A, created.id, 'Itaú da casa');
      expect(renamed).toMatchObject({ name: 'Itaú da casa', status: 'active' });
      expect(renamed.links).toHaveLength(2);
      expect((await service.listItems(USER_A))[0]!.name).toBe('Itaú da casa');

      expect((await service.renameItem(USER_A, created.id, null)).name).toBeNull();
    });

    it("cannot rename another user's item (404)", async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k-iso');

      const error = await catchError(service.renameItem(USER_B, created.id, 'invadido'));

      expect((error as HttpException).getStatus()).toBe(404);
      expect((await service.listItems(USER_A))[0]!.name).toBeNull();
    });

    it('isolates users when editing links and removing', async () => {
      const { service } = await configured();
      const created = await service.createItem(USER_A, 'tok', { pluggyItemId: ITEM, links: [linkBank(), linkCard()] }, 'k');

      const edit = await catchError(service.replaceLinks(USER_B, 'tok', created.id, [linkBank('z'), linkCard('w')]));
      const remove = await catchError(service.removeItem(USER_B, created.id));

      for (const error of [edit, remove]) {
        expect((error as HttpException).getStatus()).toBe(404);
      }
      expect(await service.listItems(USER_A)).toHaveLength(1);
    });
  });

  describe('runs', () => {
    const MIN = 60 * 1000;

    async function configured() {
      const ctx = setup();
      await ctx.service.upsertConfig(USER_A, base);
      const config = [...ctx.configs.store.values()][0]!;
      return { ...ctx, config };
    }
    const flush = async () => {
      for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
    };

    it('startManualRun claims the config, creates a running manual run and dispatches the runner without awaiting it', async () => {
      const { service, configs, runs, runner, config } = await configured();
      let finish!: () => void;
      runner.run.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));

      const { runId } = await service.startManualRun(USER_A);

      expect(runs.store.get(runId)).toMatchObject({ userId: USER_A, trigger: 'manual', status: 'running' });
      expect(configs.store.get(config.id)!.runningRunId).toBe(runId);
      expect(runner.run).toHaveBeenCalledWith(runId, config.id, 'manual');

      finish();
      await flush();
      const released = configs.store.get(config.id)!;
      expect(released.runningRunId).toBeNull();
      expect(released.lastRunAt).toBeInstanceOf(Date);
      expect(released.nextRunAt.getTime()).toBe(released.lastRunAt!.getTime() + 24 * 60 * MIN);
    });

    it('a second startManualRun while one is running is 409 pluggy_run_in_progress', async () => {
      const { service, runner } = await configured();
      runner.run.mockImplementation(() => new Promise<void>(() => undefined));
      await service.startManualRun(USER_A);

      const error = await catchError(service.startManualRun(USER_A));

      expect((error as HttpException).getStatus()).toBe(409);
      expect((error as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.runInProgress });
    });

    it('concurrent claims on the same config grant exactly one', async () => {
      const { service, config } = await configured();
      const results = await Promise.all([service.claimConfig(config, 'manual'), service.claimConfig(config, 'manual')]);
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it('not configured or disabled is 422 pluggy_not_configured', async () => {
      const { service, configs, config } = await configured();
      const none = await catchError(service.startManualRun(USER_B));
      expect((none as HttpException).getStatus()).toBe(422);
      expect((none as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.notConfigured });

      await configs.save({ ...config, enabled: false });
      const off = await catchError(service.startManualRun(USER_A));
      expect((off as HttpException).getResponse()).toMatchObject({ code: PLUGGY_SYNC_ERROR_CODES.notConfigured });
    });

    it('user B cannot trigger or disturb the run of A', async () => {
      const { service, configs, config, runner } = await configured();
      await catchError(service.startManualRun(USER_B));
      expect(runner.run).not.toHaveBeenCalled();
      expect(configs.store.get(config.id)!.runningRunId).toBeNull();
    });

    it('an expired claim (> 30 min) can be resumed and the previous running run is closed as interrupted', async () => {
      const { service, configs, runs, config } = await configured();
      await runs.save({ id: 'old', userId: USER_A, trigger: 'scheduled', status: 'running', startedAt: new Date(Date.now() - 40 * MIN) } as never);
      await configs.save({ ...config, runningRunId: 'old', runningSince: new Date(Date.now() - 31 * MIN) });

      const { runId } = await service.startManualRun(USER_A);

      expect(runId).not.toBe('old');
      expect(runs.store.get('old')).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
      expect(runs.store.get('old')!.finishedAt).toBeInstanceOf(Date);
    });

    it('a fresh claim (< 30 min) is not resumable', async () => {
      const { service, configs, config } = await configured();
      await configs.save({ ...config, runningRunId: 'busy', runningSince: new Date(Date.now() - 29 * MIN) });
      const error = await catchError(service.startManualRun(USER_A));
      expect((error as HttpException).getStatus()).toBe(409);
    });

    it('records a runner crash in the run log and still releases the claim', async () => {
      const { service, configs, runs, runner, config } = await configured();
      runner.run.mockRejectedValue(new Error('boom clientSecret=abc'));

      const { runId } = await service.startManualRun(USER_A);
      await flush();

      expect(runs.store.get(runId)).toMatchObject({ status: 'failed', errorCode: 'internal_error' });
      expect(runs.store.get(runId)!.errorMessage).not.toContain('abc');
      expect(configs.store.get(config.id)!.runningRunId).toBeNull();
    });

    it('claim does not leak when creating the run row fails', async () => {
      const { service, configs, runs, config } = await configured();
      jest.spyOn(runs, 'save').mockRejectedValueOnce(new Error('insert failed'));

      await expect(service.startManualRun(USER_A)).rejects.toThrow('insert failed');

      expect(configs.store.get(config.id)!.runningRunId).toBeNull();
      expect(configs.store.get(config.id)!.runningSince).toBeNull();
    });

    it('a crash derives the run counters from the entries already written (SC-005)', async () => {
      const { service, runs, entries, runner } = await configured();
      runner.run.mockImplementation(async () => {
        const runId = [...runs.store.keys()][0]!;
        for (const [i, action] of (['created', 'created', 'duplicate', 'error'] as const).entries()) {
          await entries.save({ id: `e${i}`, runId, action } as never);
        }
        throw new Error('boom');
      });

      const { runId } = await service.startManualRun(USER_A);
      await flush();

      expect(runs.store.get(runId)).toMatchObject({
        status: 'failed', importedCount: 2, duplicateCount: 1, errorCount: 1, updatedCount: 0, removedCount: 0,
      });
    });

    it('config.running is false when the claim expired (> 30 min) and true while it is live', async () => {
      const { service, configs, config } = await configured();
      await configs.save({ ...config, runningRunId: 'r', runningSince: new Date(Date.now() - 31 * MIN) });
      expect((await service.getConfig(USER_A)).running).toBe(false);

      await configs.save({ ...config, runningRunId: 'r', runningSince: new Date(Date.now() - 5 * MIN) });
      expect((await service.getConfig(USER_A)).running).toBe(true);
    });

    it('onApplicationBootstrap closes running runs whose claim expired as interrupted, keeping live ones', async () => {
      const { service, configs, runs, config } = await configured();
      const cfgB = { ...config, id: 'cfg-b', userId: USER_B, runningRunId: 'live', runningSince: new Date(Date.now() - 5 * MIN) };
      await configs.save(cfgB);
      await configs.save({ ...config, runningRunId: 'stale', runningSince: new Date(Date.now() - 45 * MIN) });
      await runs.save({ id: 'stale', userId: USER_A, trigger: 'scheduled', status: 'running', startedAt: new Date(Date.now() - 45 * MIN) } as never);
      await runs.save({ id: 'live', userId: USER_B, trigger: 'scheduled', status: 'running', startedAt: new Date(Date.now() - 5 * MIN) } as never);
      await runs.save({ id: 'orphan', userId: USER_A, trigger: 'manual', status: 'running', startedAt: new Date(Date.now() - 2 * MIN) } as never);

      await service.onApplicationBootstrap();

      expect(runs.store.get('stale')).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
      expect(runs.store.get('orphan')).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
      expect(runs.store.get('live')!.status).toBe('running');
      expect(configs.store.get(config.id)!.runningRunId).toBeNull();
      expect(configs.store.get('cfg-b')!.runningRunId).toBe('live');
    });
  });

  describe('run history', () => {
    async function seeded() {
      const ctx = setup();
      const t0 = Date.parse('2026-12-01T10:00:00Z');
      for (let i = 0; i < 5; i += 1) {
        await ctx.runs.save({
          id: `run-a${i}`, userId: USER_A, trigger: i % 2 ? 'manual' : 'scheduled', status: 'success',
          startedAt: new Date(t0 + i * 3600_000), finishedAt: new Date(t0 + i * 3600_000 + 1000),
          importedCount: i, updatedCount: 0, removedCount: 0, duplicateCount: 0, errorCount: 0,
        } as never);
      }
      await ctx.runs.save({ id: 'run-b0', userId: USER_B, trigger: 'manual', status: 'success', startedAt: new Date(t0), importedCount: 0, updatedCount: 0, removedCount: 0, duplicateCount: 0, errorCount: 0 } as never);
      await ctx.items.save({ id: 'item-1', userId: USER_A, configId: 'c', pluggyItemId: 'p', institutionName: 'Itaú', status: 'active' } as never);
      await ctx.runItems.save({
        id: 'ri-1', runId: 'run-a4', itemId: 'item-1', userId: USER_A, status: 'success', refreshRequested: true,
        refreshOutcome: 'updated', windowFrom: '2026-09-01', windowTo: '2026-12-01',
        importedCount: 2, updatedCount: 0, removedCount: 0, duplicateCount: 0, errorCount: 0, errorCode: null, errorMessage: null,
      } as never);
      const entry = (id: string, action: string, date: string, user = USER_A, run = 'run-a4') => ({
        id, runId: run, runItemId: 'ri-1', userId: user, action, pluggyTransactionId: null, transactionsMsId: null,
        description: id, amount: '1.00', transactionDate: date, type: 'expense', categoryId: null,
        accountId: null, creditCardId: null, reason: null, installmentNumber: null, installmentCount: null,
      });
      await ctx.entries.save(entry('e1', 'created', '2026-12-01') as never);
      await ctx.entries.save(entry('e2', 'created', '2026-12-02') as never);
      await ctx.entries.save(entry('e3', 'duplicate', '2026-12-03') as never);
      return ctx;
    }

    it('lists runs ordered by startedAt DESC with pagination metadata', async () => {
      const { service } = await seeded();

      const page1 = await service.listRuns(USER_A, { page: 1, pageSize: 2 });
      const page3 = await service.listRuns(USER_A, { page: 3, pageSize: 2 });

      expect(page1.items.map((r) => r.id)).toEqual(['run-a4', 'run-a3']);
      expect(page1).toMatchObject({ page: 1, pageSize: 2, totalItems: 5, totalPages: 3 });
      expect(page3.items.map((r) => r.id)).toEqual(['run-a0']);
      expect(page1.items[0]!.counts).toEqual({ imported: 4, updated: 0, removed: 0, duplicate: 0, error: 0 });
    });

    it('includes runs with zero imported transactions', async () => {
      const { service } = await seeded();
      const all = await service.listRuns(USER_A, { page: 1, pageSize: 20 });
      expect(all.items.find((r) => r.id === 'run-a0')!.counts.imported).toBe(0);
    });

    it('returns the run detail with per-item results', async () => {
      const { service } = await seeded();

      const detail = await service.getRun(USER_A, 'run-a4');

      expect(detail.items).toHaveLength(1);
      expect(detail.items[0]).toMatchObject({
        institutionName: 'Itaú', status: 'success', refreshOutcome: 'updated', windowFrom: '2026-09-01',
        counts: { imported: 2, updated: 0, removed: 0, duplicate: 0, error: 0 },
      });
    });

    it('filters entries by action and paginates', async () => {
      const { service } = await seeded();

      const created = await service.listRunEntries(USER_A, 'run-a4', { page: 1, pageSize: 50, action: 'created' });
      const all = await service.listRunEntries(USER_A, 'run-a4', { page: 1, pageSize: 2 });

      expect(created.items.map((e) => e.action)).toEqual(['created', 'created']);
      expect(created.totalItems).toBe(2);
      expect(all.items).toHaveLength(2);
      expect(all).toMatchObject({ totalItems: 3, totalPages: 2 });
    });

    it('user B gets 404 for run and entries of A, and does not see A in the list', async () => {
      const { service } = await seeded();

      const run = await catchError(service.getRun(USER_B, 'run-a4'));
      const entries = await catchError(service.listRunEntries(USER_B, 'run-a4', { page: 1, pageSize: 50 }));

      expect((run as Error).name).toBe('PluggyRunNotFoundError');
      expect((entries as Error).name).toBe('PluggyRunNotFoundError');
      expect((await service.listRuns(USER_B, { page: 1, pageSize: 20 })).items.map((r) => r.id)).toEqual(['run-b0']);
    });
  });
});
