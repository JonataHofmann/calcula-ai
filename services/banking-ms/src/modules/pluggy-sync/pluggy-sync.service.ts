import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, LessThan, LessThanOrEqual, Repository } from 'typeorm';
import {
  PLUGGY_SYNC_ERROR_CODES,
  type Paginated,
  type PluggyImportRunDetailDto,
  type PluggyImportRunEntriesQuery,
  type PluggyImportRunEntryDto,
  type PluggyImportRunSummaryDto,
  type PluggyImportRunsQuery,
  type PluggyItemCreateInput,
  type PluggyItemDto,
  type PluggyItemPreviewDto,
  type PluggyLinkInput,
  type PluggyPreviewAccount,
  type PluggySyncConfigDto,
  type PluggySyncConfigInput,
  type PluggySyncStatusDto,
  type PluggySyncStatusReason,
} from '@finance/contracts';
import { runWithRequestContext } from '@finance/observability';
import { BankConnectionEntity } from '../bank-connections/entities/bank-connection.entity';
import { LinkedAccountEntity } from '../bank-connections/entities/linked-account.entity';
import { LinkedCreditCardEntity } from '../bank-connections/entities/linked-credit-card.entity';
import { PluggyInvalidCredentialsError } from '../bank-connections/errors';
import { fromCents } from '../bank-connections/money';
import type { PluggyAccount } from '../bank-connections/pluggy-client.port';
import { TRANSACTIONS_IMPORTER, type TransactionsImporter } from '../bank-connections/transactions-importer.port';
import { PluggySyncConfigConverter } from './converters/config.converter';
import { PluggyEntryConverter } from './converters/entry.converter';
import { PluggyItemConverter } from './converters/item.converter';
import { PluggyRunConverter } from './converters/run.converter';
import { CredentialsCipher } from './credentials-cipher';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import {
  PluggyRunNotFoundError,
  PluggySyncConfigNotFoundError,
  PluggySyncValidationError,
  pluggySyncHttpError,
} from './errors';
import { PluggyClientFactory } from './pluggy-client.factory';
import { PluggyImportRunner } from './pluggy-import-runner';
import { CLAIM_TTL_MS } from './pluggy-sync.constants';

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
export { CLAIM_TTL_MS };
const IDEMPOTENCY_TTL_MS = 10 * MINUTE_MS;
const IDEMPOTENCY_MAX_ENTRIES = 500;

export interface ClaimedRun {
  runId: string;
  startedAt: Date;
}

interface ResolvedLink {
  account: PluggyAccount;
  targetKind: 'account' | 'credit_card' | 'ignored';
  apiAccountId: string | null;
  apiCreditCardId: string | null;
}

function lastDigits(number: string | null): string | null {
  if (!number) return null;
  const digits = number.replace(/\D/g, '');
  return digits.length >= 4 ? `…${digits.slice(-4)}` : null;
}

/** Day of the month of an ISO date string (UTC), or null. */
function dayOfMonth(date: string | null): number | null {
  if (!date) return null;
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? null : parsed.getUTCDate();
}

function money(value: number): string {
  return fromCents(Math.round(value * 100));
}

function pageOf<T>(items: T[], total: number, page: number, pageSize: number): Paginated<T> {
  return { items, page, pageSize, totalItems: total, totalPages: Math.ceil(total / pageSize) };
}

@Injectable()
export class PluggySyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PluggySyncService.name);
  /** Idempotency-Key -> result of POST /pluggy-sync/items (in-process, short-lived). */
  private readonly idempotent = new Map<string, { at: number; result: Promise<PluggyItemDto> }>();

  constructor(
    @InjectRepository(PluggySyncConfigEntity)
    private readonly configs: Repository<PluggySyncConfigEntity>,
    @InjectRepository(PluggySyncItemEntity)
    private readonly items: Repository<PluggySyncItemEntity>,
    @InjectRepository(PluggyImportRunEntity)
    private readonly runs: Repository<PluggyImportRunEntity>,
    @Inject(CredentialsCipher)
    private readonly cipher: Pick<CredentialsCipher, 'encrypt' | 'decrypt'>,
    private readonly clientFactory: PluggyClientFactory,
    @InjectRepository(PluggySyncAccountLinkEntity)
    private readonly links: Repository<PluggySyncAccountLinkEntity>,
    @InjectRepository(PluggyImportRunItemEntity)
    private readonly runItems: Repository<PluggyImportRunItemEntity>,
    @InjectRepository(PluggyImportRunEntryEntity)
    private readonly entries: Repository<PluggyImportRunEntryEntity>,
    @InjectRepository(LinkedAccountEntity)
    private readonly legacyAccounts: Repository<LinkedAccountEntity>,
    @InjectRepository(LinkedCreditCardEntity)
    private readonly legacyCards: Repository<LinkedCreditCardEntity>,
    @InjectRepository(BankConnectionEntity)
    private readonly connections: Repository<BankConnectionEntity>,
    @Inject(TRANSACTIONS_IMPORTER)
    private readonly importer: TransactionsImporter,
    private readonly dataSource: DataSource,
    private readonly runner: PluggyImportRunner,
  ) {}

  async getConfig(userId: string): Promise<PluggySyncConfigDto> {
    const config = await this.configs.findOne({ where: { userId } });
    if (!config) {
      throw new PluggySyncConfigNotFoundError();
    }
    return PluggySyncConfigConverter.toDto(config);
  }

  async upsertConfig(userId: string, input: PluggySyncConfigInput): Promise<PluggySyncConfigDto> {
    const existing = await this.configs.findOne({ where: { userId } });
    if (!existing && input.clientSecret === undefined) {
      throw new PluggySyncValidationError('clientSecret is required when creating the configuration');
    }

    const credentialsChanged =
      !existing || input.clientSecret !== undefined || input.clientId !== existing.clientId;
    const configId = existing?.id ?? randomUUID();
    const now = new Date();

    let encrypted: ReturnType<CredentialsCipher['encrypt']> | null = null;
    if (credentialsChanged) {
      const secret = input.clientSecret ?? this.cipher.decrypt(this.secretOf(existing!));
      await this.validateCredentials(configId, input.clientId, secret);
      if (input.clientSecret !== undefined) {
        encrypted = this.cipher.encrypt(input.clientSecret);
      }
    }

    const entity = existing ?? this.configs.create({ id: configId, userId, createdAt: now });
    entity.clientId = input.clientId;
    if (encrypted) {
      entity.clientSecretCiphertext = encrypted.ciphertext;
      entity.clientSecretIv = encrypted.iv;
      entity.clientSecretTag = encrypted.tag;
      entity.keyVersion = encrypted.keyVersion;
    }
    const intervalChanged = !existing || existing.intervalHours !== input.intervalHours;
    const reactivated = !!existing && !existing.enabled && input.enabled;
    entity.nextRunAt = this.computeNextRunAt(existing, input, now, intervalChanged, reactivated);
    entity.intervalHours = input.intervalHours;
    entity.refreshOnSchedule = input.refreshOnSchedule;
    entity.enabled = input.enabled;
    if (credentialsChanged) {
      entity.status = 'active';
      entity.statusReason = null;
    }
    if (!existing) {
      entity.runningRunId = null;
      entity.runningSince = null;
      entity.lastRunAt = null;
    }
    entity.updatedAt = now;

    const saved = await this.configs.save(entity);
    if (credentialsChanged) {
      // Drop the cached client so the next run authenticates with the stored secret.
      this.clientFactory.invalidate(saved.id);
    }
    this.logger.log(`Pluggy config saved for user ${userId} (credentialsChanged=${credentialsChanged})`);
    return PluggySyncConfigConverter.toDto(saved);
  }

  async getStatus(userId: string): Promise<PluggySyncStatusDto> {
    const config = await this.configs.findOne({ where: { userId } });
    if (!config) {
      return { configured: false, needsAttention: false, reasons: [] };
    }
    const reasons: PluggySyncStatusReason[] = [];

    if (config.status === 'needs_attention') {
      reasons.push({
        kind: 'config',
        code: config.statusReason ?? 'needs_attention',
        message: 'O Pluggy recusou suas credenciais. Atualize o Client ID e o Client Secret.',
      });
    }

    const attentionItems = await this.items.find({ where: { userId, status: 'needs_attention' } });
    for (const item of attentionItems) {
      reasons.push({
        kind: 'item',
        itemId: item.id,
        code: item.statusReason ?? 'needs_attention',
        message: `Reautentique ${item.name ?? item.institutionName} no Pluggy.`,
      });
    }

    const lastRun = await this.runs.findOne({ where: { userId }, order: { startedAt: 'DESC' } });
    if (lastRun && (lastRun.status === 'failed' || lastRun.status === 'partial')) {
      reasons.push({
        kind: 'last_run',
        runId: lastRun.id,
        code: lastRun.errorCode ?? lastRun.status,
        message:
          lastRun.errorMessage ??
          (lastRun.status === 'failed'
            ? 'A última importação falhou.'
            : 'A última importação terminou com erros.'),
      });
    }

    return { configured: true, needsAttention: reasons.length > 0, reasons };
  }


  // ---------------------------------------------------------------------------
  // Items and links
  // ---------------------------------------------------------------------------

  async previewItem(userId: string, pluggyItemId: string): Promise<PluggyItemPreviewDto> {
    const config = await this.requireEnabledConfig(userId);
    await this.assertNotRegistered(userId, pluggyItemId);
    const { item, accounts } = await this.fetchPluggyItem(config, pluggyItemId);
    return {
      pluggyItemId,
      institutionName: item.institutionName,
      itemStatus: item.status,
      accounts: accounts.map((a) => this.toPreviewAccount(a)),
    };
  }

  async createItem(
    userId: string,
    userToken: string,
    input: PluggyItemCreateInput,
    idempotencyKey: string,
  ): Promise<PluggyItemDto> {
    const cacheKey = `${userId}:${idempotencyKey}`;
    this.pruneIdempotency();
    const cached = this.idempotent.get(cacheKey);
    if (cached) {
      return cached.result;
    }
    const result = this.doCreateItem(userId, userToken, input);
    this.idempotent.set(cacheKey, { at: Date.now(), result });
    result.catch(() => this.idempotent.delete(cacheKey));
    return result;
  }

  async replaceLinks(
    userId: string,
    userToken: string,
    itemId: string,
    inputs: PluggyLinkInput[],
  ): Promise<PluggyItemDto> {
    const item = await this.findOwnItem(userId, itemId);
    const config = await this.requireEnabledConfig(userId);
    const { accounts } = await this.fetchPluggyItem(config, item.pluggyItemId);
    const resolved = await this.resolveLinks(userId, userToken, accounts, inputs);
    const saved = await this.persistLinks(userId, item, resolved, false);
    return PluggyItemConverter.toDto(item, saved);
  }

  /** Sets or clears (null) the user's label of an item. Local only: no call to Pluggy. */
  async renameItem(userId: string, itemId: string, name: string | null): Promise<PluggyItemDto> {
    const item = await this.findOwnItem(userId, itemId);
    item.name = name;
    item.updatedAt = new Date();
    await this.items.save(item);
    const links = await this.links.find({ where: { userId, itemId: item.id } });
    return PluggyItemConverter.toDto(item, links);
  }

  async listItems(userId: string): Promise<PluggyItemDto[]> {
    const items = (await this.items.find({ where: { userId }, order: { createdAt: 'ASC' } })).filter(
      (i) => i.status !== 'removed',
    );
    const links = await this.links.find({ where: { userId } });
    return items.map((item) =>
      PluggyItemConverter.toDto(
        item,
        links.filter((l) => l.itemId === item.id),
      ),
    );
  }

  async removeItem(userId: string, itemId: string): Promise<void> {
    const item = await this.findOwnItem(userId, itemId);
    const now = new Date();
    const links = await this.links.find({ where: { userId, itemId: item.id } });
    await this.dataSource.transaction(async (em) => {
      const itemRepo = em.getRepository(PluggySyncItemEntity);
      const linkRepo = em.getRepository(PluggySyncAccountLinkEntity);
      item.status = 'removed';
      item.removedAt = now;
      item.updatedAt = now;
      await itemRepo.save(item);
      // Links stay for history (imported-transaction tracking) but release the app accounts/cards.
      for (const link of links) {
        link.targetKind = 'ignored';
        link.apiAccountId = null;
        link.apiCreditCardId = null;
        await linkRepo.save(link);
      }
    });
    this.logger.log(`Pluggy item ${item.id} removed for user ${userId}`);
  }

  private async doCreateItem(
    userId: string,
    userToken: string,
    input: PluggyItemCreateInput,
  ): Promise<PluggyItemDto> {
    const config = await this.requireEnabledConfig(userId);
    await this.assertNotRegistered(userId, input.pluggyItemId);
    const { item: pluggyItem, accounts } = await this.fetchPluggyItem(config, input.pluggyItemId);
    const resolved = await this.resolveLinks(userId, userToken, accounts, input.links);

    const now = new Date();
    const item = this.items.create({
      id: randomUUID(),
      userId,
      configId: config.id,
      pluggyItemId: input.pluggyItemId,
      institutionName: pluggyItem.institutionName.slice(0, 120),
      name: input.name ?? null,
      status: 'active',
      statusReason: null,
      lastSuccessAt: null,
      removedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    const savedLinks = await this.persistLinks(userId, item, resolved, true);
    this.logger.log(`Pluggy item ${item.id} registered for user ${userId} (${savedLinks.length} links)`);
    return PluggyItemConverter.toDto(item, savedLinks);
  }

  private async persistLinks(
    userId: string,
    item: PluggySyncItemEntity,
    resolved: ResolvedLink[],
    saveItem: boolean,
  ): Promise<PluggySyncAccountLinkEntity[]> {
    const existing = await this.links.find({ where: { userId } });
    const byPluggyAccount = new Map(existing.map((l) => [l.pluggyAccountId, l]));
    const now = new Date();
    return this.dataSource.transaction(async (em) => {
      const itemRepo = em.getRepository(PluggySyncItemEntity);
      const linkRepo = em.getRepository(PluggySyncAccountLinkEntity);
      if (saveItem) {
        await itemRepo.save(item);
      }
      const saved: PluggySyncAccountLinkEntity[] = [];
      for (const r of resolved) {
        // A link row of a removed item for the same Pluggy account is reused (keeps import tracking).
        const link =
          byPluggyAccount.get(r.account.id) ??
          linkRepo.create({ id: randomUUID(), userId, createdAt: now });
        link.itemId = item.id;
        link.pluggyAccountId = r.account.id;
        link.pluggyAccountType = r.account.type;
        link.name = r.account.name.slice(0, 120);
        link.maskedNumber = lastDigits(r.account.number);
        link.currencyCode = r.account.currencyCode;
        link.targetKind = r.targetKind;
        link.apiAccountId = r.apiAccountId;
        link.apiCreditCardId = r.apiCreditCardId;
        link.updatedAt = now;
        saved.push(await linkRepo.save(link));
      }
      // Links of this item for accounts not part of the request stay as they are.
      const untouched = existing.filter(
        (l) => l.itemId === item.id && !resolved.some((r) => r.account.id === l.pluggyAccountId),
      );
      return [...saved, ...untouched];
    });
  }

  /**
   * Validates the links against the item's accounts and returns resolved targets.
   * Order: coverage -> type -> ownership (404) -> conflicts (409) -> creation of new accounts/cards.
   */
  private async resolveLinks(
    userId: string,
    userToken: string,
    accounts: PluggyAccount[],
    inputs: PluggyLinkInput[],
  ): Promise<ResolvedLink[]> {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const seen = new Set<string>();
    for (const link of inputs) {
      if (!byId.has(link.pluggyAccountId)) {
        throw new PluggySyncValidationError('links reference an account that does not belong to the item');
      }
      if (seen.has(link.pluggyAccountId)) {
        throw new PluggySyncValidationError('an account of the item appears more than once in links');
      }
      seen.add(link.pluggyAccountId);
    }
    if (accounts.some((a) => !seen.has(a.id))) {
      throw new PluggySyncValidationError('every account of the item must appear in links');
    }

    for (const link of inputs) {
      const type = byId.get(link.pluggyAccountId)!.type;
      const kind = link.target.kind;
      const isAccountTarget = kind === 'existing_account' || kind === 'new_account';
      const isCardTarget = kind === 'existing_card' || kind === 'new_card';
      if ((type === 'BANK' && isCardTarget) || (type === 'CREDIT' && isAccountTarget)) {
        throw pluggySyncHttpError(
          422,
          PLUGGY_SYNC_ERROR_CODES.linkTypeMismatch,
          'Contas bancárias só vinculam a contas e cartões de crédito só vinculam a cartões.',
        );
      }
    }

    for (const link of inputs) {
      if (link.target.kind === 'existing_account') {
        await this.importer.assertOwnedAccount(userToken, link.target.accountId);
      } else if (link.target.kind === 'existing_card') {
        await this.importer.assertOwnedCard(userToken, link.target.creditCardId);
      }
    }
    await this.assertNoLinkConflicts(userId, inputs);

    const resolved: ResolvedLink[] = [];
    for (const link of inputs) {
      const account = byId.get(link.pluggyAccountId)!;
      const target = link.target;
      switch (target.kind) {
        case 'existing_account':
          resolved.push({ account, targetKind: 'account', apiAccountId: target.accountId, apiCreditCardId: null });
          break;
        case 'existing_card':
          resolved.push({ account, targetKind: 'credit_card', apiAccountId: null, apiCreditCardId: target.creditCardId });
          break;
        case 'new_account': {
          const created = await this.importer.createSyncedAccount({
            userId,
            pluggyAccountId: account.id,
            name: target.name,
            bankId: target.bankId,
            icon: target.icon,
            color: target.color,
          });
          resolved.push({ account, targetKind: 'account', apiAccountId: created.id, apiCreditCardId: null });
          break;
        }
        case 'new_card': {
          const created = await this.importer.createSyncedCard({
            userId,
            pluggyAccountId: account.id,
            name: target.name,
            lastDigits: target.lastDigits,
            dueDay: target.dueDay,
            closingDay: target.closingDay,
            limit: target.limit,
            brandId: target.brandId,
          });
          resolved.push({ account, targetKind: 'credit_card', apiAccountId: null, apiCreditCardId: created.id });
          break;
        }
        case 'ignore':
          resolved.push({ account, targetKind: 'ignored', apiAccountId: null, apiCreditCardId: null });
          break;
      }
    }
    return resolved;
  }

  /** An app account/card may be fed by one Pluggy account only (this feature or an active 006 connection). */
  private async assertNoLinkConflicts(userId: string, inputs: PluggyLinkInput[]): Promise<void> {
    const wantedAccounts = new Map<string, string>();
    const wantedCards = new Map<string, string>();
    for (const link of inputs) {
      if (link.target.kind === 'existing_account') wantedAccounts.set(link.target.accountId, link.pluggyAccountId);
      if (link.target.kind === 'existing_card') wantedCards.set(link.target.creditCardId, link.pluggyAccountId);
    }
    if (wantedAccounts.size === 0 && wantedCards.size === 0) return;

    const conflict = (): never => {
      throw pluggySyncHttpError(
        409,
        PLUGGY_SYNC_ERROR_CODES.linkConflict,
        'Essa conta ou cartão já está vinculado a outra conta do Pluggy.',
      );
    };

    const existing = await this.links.find({ where: { userId } });
    for (const link of existing) {
      if (link.apiAccountId && wantedAccounts.has(link.apiAccountId)) {
        if (wantedAccounts.get(link.apiAccountId) !== link.pluggyAccountId) conflict();
      }
      if (link.apiCreditCardId && wantedCards.has(link.apiCreditCardId)) {
        if (wantedCards.get(link.apiCreditCardId) !== link.pluggyAccountId) conflict();
      }
    }

    const legacyAccounts = (await this.legacyAccounts.find({ where: { userId } })).filter(
      (l) => l.apiAccountId && wantedAccounts.has(l.apiAccountId),
    );
    const legacyCards = (await this.legacyCards.find({ where: { userId } })).filter(
      (l) => l.apiCreditCardId && wantedCards.has(l.apiCreditCardId),
    );
    if (legacyAccounts.length === 0 && legacyCards.length === 0) return;
    const connections = new Map((await this.connections.find({ where: { userId } })).map((c) => [c.id, c]));
    for (const legacy of [...legacyAccounts, ...legacyCards]) {
      const connection = connections.get(legacy.bankConnectionId);
      if (connection && connection.status !== 'disconnected') conflict();
    }
  }

  private async assertNotRegistered(userId: string, pluggyItemId: string): Promise<void> {
    const found = (await this.items.find({ where: { userId, pluggyItemId } })).some((i) => i.status !== 'removed');
    if (found) {
      throw pluggySyncHttpError(
        409,
        PLUGGY_SYNC_ERROR_CODES.itemAlreadyRegistered,
        'Esse item do Pluggy já está cadastrado.',
      );
    }
  }

  private async findOwnItem(userId: string, itemId: string): Promise<PluggySyncItemEntity> {
    const item = await this.items.findOne({ where: { id: itemId, userId } });
    if (!item || item.status === 'removed') {
      throw pluggySyncHttpError(404, PLUGGY_SYNC_ERROR_CODES.itemNotFound, 'Item do Pluggy não encontrado.');
    }
    return item;
  }

  private async requireEnabledConfig(userId: string): Promise<PluggySyncConfigEntity> {
    const config = await this.configs.findOne({ where: { userId } });
    if (!config || !config.enabled) {
      throw pluggySyncHttpError(
        422,
        PLUGGY_SYNC_ERROR_CODES.notConfigured,
        'Configure e ative a integração com o Pluggy antes de continuar.',
      );
    }
    return config;
  }

  private async fetchPluggyItem(config: PluggySyncConfigEntity, pluggyItemId: string) {
    const client = this.clientFactory.create(config.id, config.clientId, this.cipher.decrypt(this.secretOf(config)));
    try {
      const item = await client.getItem(pluggyItemId);
      const accounts = (await client.listAccounts(pluggyItemId)).filter(
        (a) => a.type === 'BANK' || a.type === 'CREDIT',
      );
      return { item, accounts };
    } catch (error) {
      if (error instanceof PluggyInvalidCredentialsError) {
        throw pluggySyncHttpError(
          422,
          PLUGGY_SYNC_ERROR_CODES.invalidCredentials,
          'O Pluggy recusou o Client ID/Client Secret informados.',
        );
      }
      if ((error as { status?: number }).status === 404) {
        throw pluggySyncHttpError(404, PLUGGY_SYNC_ERROR_CODES.itemNotFound, 'Item do Pluggy não encontrado.');
      }
      throw error;
    }
  }

  private toPreviewAccount(account: PluggyAccount): PluggyPreviewAccount {
    const credit = account.creditData;
    return {
      pluggyAccountId: account.id,
      type: account.type,
      name: account.name,
      maskedNumber: lastDigits(account.number),
      currencyCode: account.currencyCode,
      balance: money(account.balance),
      creditData:
        account.type === 'CREDIT' && credit
          ? {
              brand: credit.brand,
              creditLimit: credit.creditLimit != null ? money(credit.creditLimit) : null,
              closingDay: dayOfMonth(credit.balanceCloseDate),
              dueDay: dayOfMonth(credit.balanceDueDate),
            }
          : null,
    };
  }

  private pruneIdempotency(): void {
    const now = Date.now();
    for (const [key, entry] of this.idempotent) {
      if (now - entry.at > IDEMPOTENCY_TTL_MS) this.idempotent.delete(key);
    }
    while (this.idempotent.size >= IDEMPOTENCY_MAX_ENTRIES) {
      const oldest = this.idempotent.keys().next().value as string;
      this.idempotent.delete(oldest);
    }
  }

  // ---------------------------------------------------------------------------
  // Runs: claim / dispatch
  // ---------------------------------------------------------------------------

  /** "Importar agora": claims the config, creates the log and processes in the background. */
  async startManualRun(userId: string): Promise<{ runId: string }> {
    const config = await this.configs.findOne({ where: { userId } });
    if (!config || !config.enabled) {
      throw pluggySyncHttpError(
        422,
        PLUGGY_SYNC_ERROR_CODES.notConfigured,
        'A integração com o Pluggy não está configurada ou está desativada.',
      );
    }
    const claim = await this.claimConfig(config, 'manual');
    if (!claim) {
      throw pluggySyncHttpError(
        409,
        PLUGGY_SYNC_ERROR_CODES.runInProgress,
        'Já existe uma importação em andamento.',
      );
    }
    void this.runClaimed(config.id, claim, 'manual');
    return { runId: claim.runId };
  }

  /** Configs due for a scheduled run (including those with refused credentials, FR-025). */
  async findDueConfigs(now: Date): Promise<PluggySyncConfigEntity[]> {
    return this.configs.find({ where: { enabled: true, nextRunAt: LessThanOrEqual(now) } });
  }

  /**
   * Atomic claim by conditional UPDATE (research R4). Returns null when another execution holds a
   * live claim. A claim older than 30 min is taken over and its run closed as `interrupted`.
   */
  async claimConfig(
    config: Pick<PluggySyncConfigEntity, 'id' | 'userId' | 'runningRunId' | 'runningSince'>,
    trigger: 'scheduled' | 'manual',
  ): Promise<ClaimedRun | null> {
    const startedAt = new Date();
    const runId = randomUUID();
    const cutoff = new Date(startedAt.getTime() - CLAIM_TTL_MS);
    let staleRunId: string | null = null;
    let result: { affected?: number | null };

    if (config.runningRunId === null) {
      result = await this.configs.update(
        { id: config.id, runningRunId: IsNull() },
        { runningRunId: runId, runningSince: startedAt },
      );
    } else if (config.runningSince && config.runningSince.getTime() < cutoff.getTime()) {
      staleRunId = config.runningRunId;
      result = await this.configs.update(
        { id: config.id, runningRunId: staleRunId, runningSince: LessThan(cutoff) },
        { runningRunId: runId, runningSince: startedAt },
      );
    } else {
      return null;
    }
    if (result.affected !== 1) {
      return null;
    }

    try {
      if (staleRunId) {
        await this.closeInterrupted(config.userId, staleRunId);
      }
      await this.runs.save(
        this.runs.create({
          id: runId,
          userId: config.userId,
          trigger,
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
          errorDetail: null,
        }),
      );
    } catch (error) {
      // Never leak the claim: without a run row nobody would release it before the TTL.
      await this.configs
        .update({ id: config.id, runningRunId: runId }, { runningRunId: null, runningSince: null })
        .catch(() => undefined);
      throw error;
    }
    return { runId, startedAt };
  }

  /** Clears the claim and schedules the next run at `startedAt + interval_hours`. */
  async releaseConfig(configId: string, runId: string, startedAt: Date): Promise<void> {
    const config = await this.configs.findOne({ where: { id: configId } });
    if (!config) return;
    const result = await this.configs.update(
      { id: configId, runningRunId: runId },
      {
        runningRunId: null,
        runningSince: null,
        lastRunAt: startedAt,
        nextRunAt: new Date(startedAt.getTime() + config.intervalHours * HOUR_MS),
      },
    );
    if (result.affected !== 1) {
      this.logger.warn(`Claim of config ${configId} was no longer held by run ${runId} at release`);
    }
  }

  /**
   * Runs an already claimed execution in its own request context. Never throws: a crash is recorded
   * in the run log and the claim is always released.
   */
  runClaimed(configId: string, claim: ClaimedRun, trigger: 'scheduled' | 'manual'): Promise<void> {
    return runWithRequestContext({}, async () => {
      try {
        await this.runner.run(claim.runId, configId, trigger);
      } catch (error) {
        const detail = `${(error as Error).name}: ${(error as Error).message}`.replace(/\s+/g, ' ').slice(0, 900);
        this.logger.error(`Pluggy run ${claim.runId} crashed: ${detail}`);
        await this.failRun(claim.runId, 'internal_error', 'A importação falhou por um erro inesperado.', detail);
      } finally {
        try {
          await this.releaseConfig(configId, claim.runId, claim.startedAt);
        } catch (error) {
          this.logger.error(`Could not release claim of config ${configId}: ${(error as Error).name}`);
        }
      }
    });
  }

  /** Closes runs left `running` by a crash/restart whose claim already expired (N2). */
  async onApplicationBootstrap(): Promise<void> {
    try {
      const running = await this.runs.find({ where: { status: 'running' } });
      const cutoff = Date.now() - CLAIM_TTL_MS;
      for (const run of running) {
        const config = await this.configs.findOne({ where: { userId: run.userId } });
        const holdsClaim = config?.runningRunId === run.id;
        const expired = !holdsClaim || !config?.runningSince || config.runningSince.getTime() < cutoff;
        if (!expired) continue;
        await this.closeInterrupted(run.userId, run.id);
        if (holdsClaim) {
          await this.configs.update(
            { id: config!.id, runningRunId: run.id },
            { runningRunId: null, runningSince: null },
          );
        }
      }
    } catch (error) {
      this.logger.error(`Could not reconcile interrupted Pluggy runs: ${(error as Error).name}`);
    }
  }

  private async closeInterrupted(userId: string, runId: string): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId, userId } });
    if (!run || run.status !== 'running') return;
    run.status = 'failed';
    run.errorCode = 'interrupted';
    run.errorMessage = 'A importação foi interrompida antes de terminar.';
    await this.closeWithCounts(run);
  }

  /** Counters come from the entries already written (SC-005), also when the run did not finish normally. */
  private async closeWithCounts(run: PluggyImportRunEntity): Promise<void> {
    const entries = await this.entries.find({ where: { runId: run.id } });
    const count = (action: PluggyImportRunEntryEntity['action']) => entries.filter((e) => e.action === action).length;
    run.importedCount = count('created');
    run.updatedCount = count('updated');
    run.removedCount = count('removed');
    run.duplicateCount = count('duplicate');
    run.errorCount = count('error');
    run.finishedAt = new Date();
    await this.runs.save(run);
  }

  private async failRun(runId: string, code: string, message: string, detail: string | null = null): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId } });
    if (!run || run.status !== 'running') return;
    run.status = 'failed';
    run.errorCode = code;
    run.errorMessage = message;
    run.errorDetail = detail;
    await this.closeWithCounts(run);
  }

  // ---------------------------------------------------------------------------
  // Run history
  // ---------------------------------------------------------------------------

  async listRuns(userId: string, query: PluggyImportRunsQuery): Promise<Paginated<PluggyImportRunSummaryDto>> {
    const [rows, total] = await this.runs.findAndCount({
      where: { userId },
      order: { startedAt: 'DESC' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    });
    return pageOf(rows.map((r) => PluggyRunConverter.toSummary(r)), total, query.page, query.pageSize);
  }

  async getRun(userId: string, runId: string): Promise<PluggyImportRunDetailDto> {
    const run = await this.findOwnRun(userId, runId);
    const runItems = await this.runItems.find({ where: { runId: run.id, userId } });
    const institutions = new Map(
      (await this.items.find({ where: { userId } })).map((i) => [i.id, i.name ?? i.institutionName]),
    );
    return PluggyRunConverter.toDetail(
      run,
      runItems.map((ri) => PluggyRunConverter.itemToDto(ri, institutions.get(ri.itemId) ?? '')),
    );
  }

  async listRunEntries(
    userId: string,
    runId: string,
    query: PluggyImportRunEntriesQuery,
  ): Promise<Paginated<PluggyImportRunEntryDto>> {
    const run = await this.findOwnRun(userId, runId);
    const [rows, total] = await this.entries.findAndCount({
      where: { runId: run.id, userId, ...(query.action ? { action: query.action } : {}) },
      order: { transactionDate: 'DESC', id: 'ASC' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    });
    return pageOf(rows.map((e) => PluggyEntryConverter.toDto(e)), total, query.page, query.pageSize);
  }

  private async findOwnRun(userId: string, runId: string): Promise<PluggyImportRunEntity> {
    const run = await this.runs.findOne({ where: { id: runId, userId } });
    if (!run) {
      throw new PluggyRunNotFoundError();
    }
    return run;
  }

  private secretOf(config: PluggySyncConfigEntity) {
    return {
      ciphertext: config.clientSecretCiphertext,
      iv: config.clientSecretIv,
      tag: config.clientSecretTag,
      keyVersion: config.keyVersion,
    };
  }

  private async validateCredentials(configId: string, clientId: string, clientSecret: string): Promise<void> {
    const client = this.clientFactory.create(configId, clientId, clientSecret);
    try {
      await client.authenticate();
    } catch (error) {
      this.clientFactory.invalidate(configId);
      if (error instanceof PluggyInvalidCredentialsError) {
        throw pluggySyncHttpError(
          422,
          PLUGGY_SYNC_ERROR_CODES.invalidCredentials,
          'O Pluggy recusou o Client ID/Client Secret informados.',
        );
      }
      throw error;
    }
  }

  private computeNextRunAt(
    existing: PluggySyncConfigEntity | null,
    input: PluggySyncConfigInput,
    now: Date,
    intervalChanged: boolean,
    reactivated: boolean,
  ): Date {
    if (!existing || reactivated) {
      return now;
    }
    if (intervalChanged) {
      const base = existing.lastRunAt ?? now;
      const next = new Date(base.getTime() + input.intervalHours * HOUR_MS);
      return next.getTime() < now.getTime() ? now : next;
    }
    return existing.nextRunAt;
  }
}
