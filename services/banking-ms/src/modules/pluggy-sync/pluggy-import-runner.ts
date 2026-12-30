import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';
import {
  ItemAlreadyUpdatingError,
  PluggyInvalidCredentialsError,
  TransactionsApiError,
} from '../bank-connections/errors';
import { fromCents } from '../bank-connections/money';
import type { PluggyClient, PluggyItemStatus, PluggyTransaction } from '../bank-connections/pluggy-client.port';
import {
  TRANSACTIONS_IMPORTER,
  type ImportedTransactionType,
  type SyncedBatchCreate,
  type SyncedBatchDelete,
  type SyncedBatchResult,
  type SyncedBatchTransactionSnapshot,
  type SyncedBatchUpdate,
  type TransactionsImporter,
} from '../bank-connections/transactions-importer.port';
import { CredentialsCipher } from './credentials-cipher';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import {
  PluggyImportRunItemPayloadEntity,
  type PluggyReceivedAccount,
} from './entities/pluggy-import-run-item-payload.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import { isInvoicePayment } from './invoice-payment';
import { PluggyClientFactory } from './pluggy-client.factory';

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_WINDOW_DAYS = 90;
const WINDOW_OVERLAP_DAYS = 3;
const REFRESH_POLL_MS = 10_000;
const REFRESH_TIMEOUT_MS = 5 * 60 * 1000;
const DESCRIPTION_MAX = 120;

const ATTENTION_MESSAGES: Record<string, string> = {
  login_error: 'O Pluggy pediu para reautenticar esta instituição.',
  waiting_user_input: 'O Pluggy aguarda uma ação sua para atualizar esta instituição.',
};

const MESSAGES = {
  invalid_credentials: 'O Pluggy recusou suas credenciais. Atualize o Client ID e o Client Secret.',
  pluggy_unavailable: 'Não foi possível ler os dados do Pluggy. Tentaremos novamente na próxima execução.',
  import_failed: 'Não foi possível gravar as transações importadas.',
  tracking_failed:
    'As transações foram confirmadas na API, mas o registro local falhou. Será reconciliado na próxima execução.',
  transactions_rejected: 'Algumas transações não foram aceitas pela importação. Tentaremos novamente na próxima execução.',
  reference_not_found: 'A conta ou o cartão vinculado não existe mais. O vínculo foi ignorado.',
  internal_error: 'A importação falhou por um erro inesperado.',
} as const;
type FailureCode = keyof typeof MESSAGES;

type Trigger = 'scheduled' | 'manual';
type EntryAction = PluggyImportRunEntryEntity['action'];

/** Item-level failure with a stable code and a user-safe message (never carries secrets or payloads). */
class ItemFailure extends Error {
  constructor(
    readonly code: FailureCode,
    /** Technical cause for the log (see `describeError`); never shown as the main message. */
    readonly detail: string | null = null,
  ) {
    super(MESSAGES[code]);
    this.name = 'ItemFailure';
  }
}

const DETAIL_MAX = 900;
/** Raw Pluggy responses are kept this long (they are only for auditing/debugging an import). */
const PAYLOAD_RETENTION_MS = 14 * DAY_MS;

/** API-MS failure: HTTP status plus its `message` field only (the raw body may echo request payloads). */
function describeBatchError(error: unknown): string {
  if (error instanceof TransactionsApiError) {
    let message = '';
    try {
      const parsed = JSON.parse(error.responseBody) as { message?: unknown };
      if (typeof parsed.message === 'string') message = `: ${parsed.message}`;
    } catch {
      // body is not JSON: status only
    }
    return `HTTP ${error.status}${message}`.slice(0, DETAIL_MAX);
  }
  return describeError(error);
}

/** Sanitized one-line technical description: error name, message and network cause code. No stack, no payloads. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'Erro desconhecido';
  const cause = (error as { cause?: unknown }).cause;
  const causeText =
    cause instanceof Error
      ? ` (causa: ${(cause as { code?: string }).code ?? cause.name}: ${cause.message})`
      : '';
  return `${error.name}: ${error.message}${causeText}`.replace(/\s+/g, ' ').slice(0, DETAIL_MAX);
}

interface ConvertedTransaction {
  pluggyId: string;
  description: string;
  amount: string;
  date: string;
  type: ImportedTransactionType;
  installmentNumber: number | null;
  installmentCount: number | null;
  /** Bill statement date reported by Pluggy for card lines (YYYY-MM-DD), else null. */
  billPostDate: string | null;
  fingerprint: string;
}

interface OpMeta {
  link: PluggySyncAccountLinkEntity;
  tx: ConvertedTransaction | null;
  tracked: PluggyImportedTransactionEntity | null;
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function fingerprintOf(t: Omit<ConvertedTransaction, 'fingerprint' | 'pluggyId' | 'type' | 'billPostDate'>): string {
  return createHash('sha256')
    .update(`${t.description}|${t.amount}|${t.date}|${t.installmentNumber ?? ''}/${t.installmentCount ?? ''}`)
    .digest('hex');
}

type Conversion = { ok: true; tx: ConvertedTransaction } | { ok: false; tx: ConvertedTransaction };

/**
 * Normalizes a Pluggy transaction to what the API-MS batch accepts. An amount that is zero, not finite
 * or has more than 2 decimals is `ok: false` (never rounded silently, FR-016); it is logged, not sent.
 */
function convert(link: PluggySyncAccountLinkEntity, t: PluggyTransaction): Conversion {
  const abs = Math.abs(t.amount);
  const cents = Number.isFinite(abs) ? Math.round(abs * 100) : 0;
  const exact = Number.isFinite(abs) && Math.abs(abs * 100 - cents) < 1e-6;
  const valid = exact && cents > 0;
  const amount = fromCents(cents);
  const type: ImportedTransactionType =
    link.pluggyAccountType === 'BANK' ? (t.type === 'DEBIT' ? 'expense' : 'income') : t.amount >= 0 ? 'expense' : 'income';
  let installmentNumber: number | null = null;
  let installmentCount: number | null = null;
  if (link.pluggyAccountType === 'CREDIT') {
    const meta = t.creditCardMetadata;
    if (meta?.installmentNumber != null && meta.totalInstallments != null) {
      installmentNumber = meta.installmentNumber;
      installmentCount = meta.totalInstallments;
    }
  }
  let billPostDate: string | null = null;
  if (link.pluggyAccountType === 'CREDIT') {
    const raw = t.creditCardMetadata?.billPostDate;
    billPostDate = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
  }
  const description = (t.description ?? '').trim().slice(0, DESCRIPTION_MAX).trim() || '—';
  const base = { description, amount, date: t.date.slice(0, 10), installmentNumber, installmentCount };
  return { ok: valid, tx: { pluggyId: t.id, type, ...base, billPostDate, fingerprint: fingerprintOf(base) } };
}

function outcomeOf(status: PluggyItemStatus): string {
  switch (status) {
    case 'UPDATED':
      return 'updated';
    case 'LOGIN_ERROR':
      return 'login_error';
    case 'WAITING_USER_INPUT':
      return 'waiting_user_input';
    case 'OUTDATED':
      return 'outdated';
    default:
      return 'error';
  }
}

/**
 * One import execution for a user (plan.md "Fluxo de uma execução"). The caller owns the claim:
 * it releases it (and schedules next_run_at) after `run` resolves or fails.
 * Never logs secrets, descriptions or amounts.
 */
@Injectable()
export class PluggyImportRunner {
  private readonly logger = new Logger(PluggyImportRunner.name);

  constructor(
    @InjectRepository(PluggySyncConfigEntity)
    private readonly configs: Repository<PluggySyncConfigEntity>,
    @InjectRepository(PluggySyncItemEntity)
    private readonly items: Repository<PluggySyncItemEntity>,
    @InjectRepository(PluggySyncAccountLinkEntity)
    private readonly links: Repository<PluggySyncAccountLinkEntity>,
    @InjectRepository(PluggyImportedTransactionEntity)
    private readonly imported: Repository<PluggyImportedTransactionEntity>,
    @InjectRepository(PluggyImportRunEntity)
    private readonly runs: Repository<PluggyImportRunEntity>,
    @InjectRepository(PluggyImportRunItemEntity)
    private readonly runItems: Repository<PluggyImportRunItemEntity>,
    @InjectRepository(PluggyImportRunEntryEntity)
    private readonly entries: Repository<PluggyImportRunEntryEntity>,
    @Inject(CredentialsCipher)
    private readonly cipher: Pick<CredentialsCipher, 'encrypt' | 'decrypt'>,
    private readonly clientFactory: PluggyClientFactory,
    @Inject(TRANSACTIONS_IMPORTER)
    private readonly importer: TransactionsImporter,
    @InjectRepository(PluggyImportRunItemPayloadEntity)
    private readonly payloads: Repository<PluggyImportRunItemPayloadEntity>,
  ) {}

  async run(runId: string, configId: string, trigger: Trigger): Promise<void> {
    const run = await this.runs.findOne({ where: { id: runId } });
    const config = await this.configs.findOne({ where: { id: configId } });
    if (!run || !config || run.userId !== config.userId) {
      throw new Error('Pluggy run or configuration not found');
    }
    const userId = config.userId;

    const client = await this.authenticate(run, config);
    if (!client) return;
    const abort = { lost: false };

    const items = (await this.items.find({ where: { userId, configId: config.id } }))
      .filter((i) => i.status !== 'removed')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    let ok = 0;
    let failed = 0;
    let withErrors = 0;
    let firstFailure: { code: string; message: string; detail: string | null } | null = null;
    for (const item of items) {
      // Heartbeat: keeps the claim alive during long runs; if it was taken over, stop touching anything.
      if (!(await this.heartbeat(run, config))) {
        this.logger.warn(`Pluggy run ${run.id} lost its claim; aborting`);
        abort.lost = true;
        break;
      }
      const outcome = await this.processItem(run, config, client, item, trigger);
      if (outcome.ok) {
        ok += 1;
        if (outcome.hadErrors) withErrors += 1;
      } else {
        failed += 1;
        firstFailure ??= outcome.failure;
      }
    }
    if (abort.lost) return;

    run.status = failed > 0 ? (ok > 0 ? 'partial' : 'failed') : withErrors > 0 ? 'partial' : 'success';
    if (run.status === 'failed' && firstFailure) {
      run.errorCode = firstFailure.code;
      run.errorMessage = firstFailure.message;
      run.errorDetail = firstFailure.detail;
    }
    await this.closeRun(run, config.id);
  }

  // ---------------------------------------------------------------------------

  /** Renews running_since; false when this run no longer holds the claim. */
  private async heartbeat(run: PluggyImportRunEntity, config: PluggySyncConfigEntity): Promise<boolean> {
    const result = await this.configs.update(
      { id: config.id, runningRunId: run.id },
      { runningSince: new Date() },
    );
    return result.affected === 1;
  }

  /** Decrypts and authenticates. On failure the run is closed (and the config flagged) and null is returned. */
  private async authenticate(run: PluggyImportRunEntity, config: PluggySyncConfigEntity): Promise<PluggyClient | null> {
    let secret: string;
    try {
      secret = this.cipher.decrypt({
        ciphertext: config.clientSecretCiphertext,
        iv: config.clientSecretIv,
        tag: config.clientSecretTag,
        keyVersion: config.keyVersion,
      });
    } catch (error) {
      await this.failRun(run, config.id, 'internal_error', `Falha ao decifrar o Client Secret: ${describeError(error)}`);
      return null;
    }
    const client = this.clientFactory.create(config.id, config.clientId, secret);
    try {
      await client.authenticate();
    } catch (error) {
      this.clientFactory.invalidate(config.id);
      if (error instanceof PluggyInvalidCredentialsError) {
        await this.configs.update({ id: config.id }, { status: 'needs_attention', statusReason: 'invalid_credentials' });
        await this.failRun(run, config.id, 'invalid_credentials');
      } else {
        const detail = `Autenticação no Pluggy: ${describeError(error)}`;
        this.logger.warn(`Pluggy authentication failed for run ${run.id}: ${detail}`);
        await this.failRun(run, config.id, 'pluggy_unavailable', detail);
      }
      return null;
    }
    if (config.status === 'needs_attention') {
      await this.configs.update({ id: config.id }, { status: 'active', statusReason: null });
    }
    return client;
  }

  private async failRun(
    run: PluggyImportRunEntity,
    configId: string,
    code: FailureCode,
    detail: string | null = null,
  ): Promise<void> {
    run.status = 'failed';
    run.errorCode = code;
    run.errorMessage = MESSAGES[code];
    run.errorDetail = detail;
    await this.closeRun(run, configId);
  }

  /** Counts are derived from the entries (SC-005). Does nothing when the claim was taken over (run already closed). */
  private async closeRun(run: PluggyImportRunEntity, configId: string): Promise<void> {
    const holder = await this.configs.findOne({ where: { id: configId } });
    if (holder?.runningRunId !== run.id) {
      this.logger.warn(`Pluggy run ${run.id} no longer holds the claim; not closing it`);
      return;
    }
    const entries = await this.entries.find({ where: { runId: run.id } });
    const count = (action: EntryAction) => entries.filter((e) => e.action === action).length;
    run.importedCount = count('created');
    run.updatedCount = count('updated');
    run.removedCount = count('removed');
    run.duplicateCount = count('duplicate');
    run.errorCount = count('error');
    run.finishedAt = new Date();
    await this.runs.save(run);
    this.logger.log(
      `Pluggy run ${run.id} finished: status=${run.status} imported=${run.importedCount} updated=${run.updatedCount} removed=${run.removedCount} duplicate=${run.duplicateCount} error=${run.errorCount}`,
    );
  }

  // ---------------------------------------------------------------------------

  private async processItem(
    run: PluggyImportRunEntity,
    config: PluggySyncConfigEntity,
    client: PluggyClient,
    item: PluggySyncItemEntity,
    trigger: Trigger,
  ): Promise<{ ok: true; hadErrors: boolean } | { ok: false; failure: { code: string; message: string; detail: string | null } }> {
    const userId = run.userId;
    const now = new Date();
    const firstFrom = new Date(now.getTime() - (FIRST_WINDOW_DAYS + WINDOW_OVERLAP_DAYS) * DAY_MS);
    const from = item.lastSuccessAt
      ? new Date(item.lastSuccessAt.getTime() - WINDOW_OVERLAP_DAYS * DAY_MS)
      : firstFrom;
    const refreshRequested = trigger === 'manual' || config.refreshOnSchedule;

    const runItem = this.runItems.create({
      id: randomUUID(),
      runId: run.id,
      itemId: item.id,
      userId,
      status: 'success',
      refreshRequested,
      refreshOutcome: null,
      windowFrom: dateOnly(from),
      windowTo: dateOnly(now),
      importedCount: 0,
      updatedCount: 0,
      removedCount: 0,
      duplicateCount: 0,
      errorCount: 0,
      errorCode: null,
      errorMessage: null,
      errorDetail: null,
    });
    await this.runItems.save(runItem);

    let failure: ItemFailure | null = null;
    const received: PluggyReceivedAccount[] = [];
    try {
      const status = await this.syncItemStatus(client, item, refreshRequested);
      runItem.refreshOutcome = status.refreshOutcome;
      if (status.observed && ATTENTION_MESSAGES[status.observed]) {
        runItem.errorCode = status.observed;
        runItem.errorMessage = ATTENTION_MESSAGES[status.observed]!;
      }
      const canDelete = status.observed === 'updated' || status.observed === 'outdated';
      const result = await this.importLinks(run, client, item, runItem, from, firstFrom, now, canDelete, received);
      if (result.blockingErrors > 0) {
        throw new ItemFailure('transactions_rejected');
      }
      await this.items.update({ id: item.id }, { lastSuccessAt: now });
    } catch (error) {
      failure = error instanceof ItemFailure ? error : new ItemFailure('import_failed', describeError(error));
      this.logger.warn(`Pluggy item ${item.id} failed in run ${run.id}: ${failure.code} — ${failure.detail ?? (error as Error).name}`);
      runItem.status = 'failed';
      runItem.errorCode = failure.code;
      runItem.errorMessage = failure.message;
      runItem.errorDetail = failure.detail;
    }

    await this.savePayload(run, runItem, received);

    const entries = await this.entries.find({ where: { runItemId: runItem.id } });
    const count = (action: EntryAction) => entries.filter((e) => e.action === action).length;
    runItem.importedCount = count('created');
    runItem.updatedCount = count('updated');
    runItem.removedCount = count('removed');
    runItem.duplicateCount = count('duplicate');
    runItem.errorCount = count('error');
    await this.runItems.save(runItem);

    if (failure) return { ok: false, failure: { code: failure.code, message: failure.message, detail: failure.detail } };
    const invalid = entries.filter((e) => e.action === 'error' && e.reason === 'invalid_amount').length;
    return { ok: true, hadErrors: invalid > 0 };
  }

  /** Optional refresh (R5) plus item status sync. Returns the refresh outcome (null when not requested). */
  private async syncItemStatus(
    client: PluggyClient,
    item: PluggySyncItemEntity,
    refreshRequested: boolean,
  ): Promise<{ refreshOutcome: string | null; observed: string | null }> {
    let outcome: string | null = null;
    let observed: string | null = null;
    if (refreshRequested) {
      outcome = await this.refreshItem(client, item.pluggyItemId);
      observed = outcome;
    } else {
      try {
        observed = outcomeOf((await client.getItem(item.pluggyItemId)).status);
      } catch {
        observed = null; // status is informative here; reading data decides success
      }
    }

    if (observed === 'login_error' || observed === 'waiting_user_input') {
      await this.items.update({ id: item.id }, { status: 'needs_attention', statusReason: observed });
    } else if (observed === 'updated' && item.status === 'needs_attention') {
      await this.items.update({ id: item.id }, { status: 'active', statusReason: null });
    }
    // Without a requested refresh, the attention status seen by getItem is still recorded (FR-024).
    const refreshOutcome = outcome ?? (observed && ATTENTION_MESSAGES[observed] ? observed : null);
    return { refreshOutcome, observed };
  }

  private async refreshItem(client: PluggyClient, pluggyItemId: string): Promise<string> {
    let status: PluggyItemStatus;
    try {
      status = (await client.forceRefreshItem(pluggyItemId)).status;
    } catch (error) {
      if (error instanceof ItemAlreadyUpdatingError) {
        status = 'UPDATING';
      } else {
        this.logger.warn(`Pluggy refresh request failed: ${(error as Error).name}`);
        return 'error';
      }
    }
    const startedAt = Date.now();
    try {
      while (status === 'UPDATING') {
        if (Date.now() - startedAt >= REFRESH_TIMEOUT_MS) return 'timeout';
        await this.sleep(REFRESH_POLL_MS);
        status = (await client.getItem(pluggyItemId)).status;
      }
    } catch (error) {
      this.logger.warn(`Pluggy refresh polling failed: ${(error as Error).name}`);
      return 'error';
    }
    return outcomeOf(status);
  }

  /**
   * Stores what Pluggy returned for this item (the raw JSON) and drops payloads older than the
   * retention. Never fails the import: the payload is an audit aid.
   */
  private async savePayload(
    run: PluggyImportRunEntity,
    runItem: PluggyImportRunItemEntity,
    received: PluggyReceivedAccount[],
  ): Promise<void> {
    if (received.length === 0) return;
    try {
      await this.payloads.save(
        this.payloads.create({ id: runItem.id, runId: run.id, userId: run.userId, accounts: received, createdAt: new Date() }),
      );
      await this.payloads.delete({ userId: run.userId, createdAt: LessThan(new Date(Date.now() - PAYLOAD_RETENTION_MS)) });
    } catch (error) {
      this.logger.warn(`Could not store the raw Pluggy payload of run item ${runItem.id}: ${(error as Error).name}`);
    }
  }

  private async importLinks(
    run: PluggyImportRunEntity,
    client: PluggyClient,
    item: PluggySyncItemEntity,
    runItem: PluggyImportRunItemEntity,
    itemFrom: Date,
    firstFrom: Date,
    to: Date,
    canDelete: boolean,
    received: PluggyReceivedAccount[],
  ): Promise<{ blockingErrors: number }> {
    const userId = run.userId;
    const links = (await this.links.find({ where: { userId, itemId: item.id } })).filter(
      (l) => l.targetKind !== 'ignored',
    );
    const windowTo = dateOnly(to);
    let earliest = itemFrom;

    const creates: SyncedBatchCreate[] = [];
    const updates: SyncedBatchUpdate[] = [];
    const deletes: SyncedBatchDelete[] = [];
    const metas = new Map<string, OpMeta>();

    for (const link of links) {
      const tracked = new Map(
        (await this.imported.find({ where: { userId, linkId: link.id } })).map((r) => [r.pluggyTransactionId, r]),
      );
      // Window per link: a link never imported before (e.g. just linked) reads the first window (FR-015).
      const from = tracked.size === 0 ? firstFrom : itemFrom;
      if (from.getTime() < earliest.getTime()) earliest = from;
      const windowFrom = dateOnly(from);
      let remote: PluggyTransaction[];
      try {
        remote = await client.listTransactions(link.pluggyAccountId, from, to);
      } catch (error) {
        const detail = `Leitura das transações da conta Pluggy ${link.pluggyAccountId}: ${describeError(error)}`;
        received.push({
          pluggyAccountId: link.pluggyAccountId, type: link.pluggyAccountType, name: link.name,
          windowFrom, windowTo, error: detail, transactions: [],
        });
        throw new ItemFailure('pluggy_unavailable', detail);
      }
      received.push({
        pluggyAccountId: link.pluggyAccountId, type: link.pluggyAccountType, name: link.name,
        windowFrom, windowTo, error: null, transactions: remote.map((t) => t.raw ?? t),
      });
      const converted = new Map<string, ConvertedTransaction>();
      const seen = new Set<string>();
      for (const t of remote) {
        seen.add(t.id);
        const result = convert(link, t);
        // Invoice payments are the settlement of purchases already counted as expenses: never income
        // (refunds — estornos — are not payments and keep being imported).
        if (link.pluggyAccountType === 'CREDIT' && result.tx.type === 'income' && isInvoicePayment(t)) {
          await this.addEntry(run, runItem, link, {
            action: 'ignored',
            reason: 'invoice_payment',
            pluggyTransactionId: t.id,
            description: result.tx.description,
            amount: result.tx.amount,
            transactionDate: result.tx.date,
            type: result.tx.type,
            installmentNumber: null,
            installmentCount: null,
          });
          // Imported as income before this rule existed: clean it up (a row the user edited is kept).
          const known = tracked.get(t.id);
          if (known?.state === 'active') {
            deletes.push({ externalId: t.id });
            metas.set(`delete:${t.id}`, { link, tx: null, tracked: known });
          }
          continue;
        }
        if (result.ok) {
          converted.set(t.id, result.tx);
        } else {
          await this.addEntry(run, runItem, link, {
            action: 'error',
            reason: 'invalid_amount',
            pluggyTransactionId: t.id,
            description: result.tx.description,
            amount: result.tx.amount,
            transactionDate: result.tx.date,
            type: result.tx.type,
            installmentNumber: result.tx.installmentNumber,
            installmentCount: result.tx.installmentCount,
          });
        }
      }

      if (link.currencyCode !== 'BRL') {
        for (const t of converted.values()) {
          await this.addEntry(run, runItem, link, {
            action: 'error',
            reason: 'unsupported_currency',
            pluggyTransactionId: t.pluggyId,
            description: t.description,
            amount: t.amount,
            transactionDate: t.date,
            type: t.type,
            installmentNumber: t.installmentNumber,
            installmentCount: t.installmentCount,
          });
        }
        continue;
      }

      for (const t of converted.values()) {
        const known = tracked.get(t.pluggyId);
        if (known?.state === 'deleted_by_user') continue; // the user deleted it: never recreated or updated
        if (!known || known.state === 'removed') {
          creates.push({
            externalId: t.pluggyId,
            description: t.description,
            amount: t.amount,
            date: t.date,
            type: t.type,
            accountId: link.targetKind === 'account' ? link.apiAccountId : null,
            creditCardId: link.targetKind === 'credit_card' ? link.apiCreditCardId : null,
            billPostDate: t.billPostDate,
            installmentNumber: t.installmentNumber,
            installmentCount: t.installmentCount,
          });
          metas.set(`create:${t.pluggyId}`, { link, tx: t, tracked: known ?? null });
        } else if (known.fingerprint !== t.fingerprint) {
          updates.push({
            externalId: t.pluggyId,
            description: t.description,
            amount: t.amount,
            date: t.date,
            billPostDate: t.billPostDate,
            installmentNumber: t.installmentNumber,
            installmentCount: t.installmentCount,
          });
          metas.set(`update:${t.pluggyId}`, { link, tx: t, tracked: known });
        }
      }
      // Removals are inferred only from a fully fetched window (listTransactions throws otherwise) of an
      // item whose observed status says its data is complete (UPDATED/OUTDATED).
      for (const known of canDelete ? tracked.values() : []) {
        if (
          known.state === 'active' &&
          !seen.has(known.pluggyTransactionId) &&
          known.transactionDate >= windowFrom &&
          known.transactionDate <= windowTo
        ) {
          deletes.push({ externalId: known.pluggyTransactionId });
          metas.set(`delete:${known.pluggyTransactionId}`, { link, tx: null, tracked: known });
        }
      }
    }

    runItem.windowFrom = dateOnly(earliest);
    if (creates.length + updates.length + deletes.length === 0) return { blockingErrors: 0 };

    let results: SyncedBatchResult[];
    try {
      const response = await this.importer.importBatch(
        { userId, creates, updates, deletes },
        `pluggy-sync:${run.id}:${item.id}`,
      );
      results = response.results;
    } catch (error) {
      throw await this.classifyBatchError(error, links);
    }
    try {
      return { blockingErrors: await this.applyResults(run, runItem, results, metas) };
    } catch (error) {
      this.logger.warn(`Pluggy local tracking failed after a confirmed batch (${(error as Error).name})`);
      throw new ItemFailure('tracking_failed', describeError(error));
    }
  }

  /** A 404 means a linked account/card no longer exists: the link is ignored from now on (FR-009). */
  private async classifyBatchError(error: unknown, links: PluggySyncAccountLinkEntity[]): Promise<ItemFailure> {
    if (error instanceof TransactionsApiError && error.status === 404) {
      const match = /(account|card) not found: ([0-9A-Za-z_-]+)/.exec(error.responseBody);
      if (match) {
        const [, kind, id] = match;
        const link = links.find((l) => (kind === 'account' ? l.apiAccountId === id : l.apiCreditCardId === id));
        if (link) {
          await this.links.update(
            { id: link.id },
            { targetKind: 'ignored', apiAccountId: null, apiCreditCardId: null },
          );
        }
      }
      return new ItemFailure('reference_not_found');
    }
    return new ItemFailure('import_failed', `Gravação na API: ${describeBatchError(error)}`);
  }

  private async applyResults(
    run: PluggyImportRunEntity,
    runItem: PluggyImportRunItemEntity,
    results: SyncedBatchResult[],
    metas: Map<string, OpMeta>,
  ): Promise<number> {
    const userId = run.userId;
    let blocking = 0; // entries the API-MS rejected for a reason that a later run may fix
    for (const r of results) {
      const meta = metas.get(`${r.op}:${r.externalId}`);
      if (!meta) continue;
      const { link, tx, tracked } = meta;
      const snap = r.transaction;

      if (r.op === 'create' && tx) {
        switch (r.outcome) {
          case 'created':
            await this.addEntry(run, runItem, link, this.entryFrom('created', tx, snap, null));
            if (snap) {
              await this.saveTracking(userId, link.id, tx.pluggyId, snap.id, tx.date, tx.fingerprint, 'active', tx);
            }
            for (const p of r.projectedInstallments ?? []) {
              await this.addEntry(run, runItem, link, {
                ...this.entryFrom('created', null, p, 'projected_installment'),
                pluggyTransactionId: null,
              });
            }
            break;
          case 'claimed_installment':
          case 'duplicate_external': {
            const matched = r.matchedTransactionId ?? snap?.id ?? null;
            if (matched) {
              await this.saveTracking(userId, link.id, tx.pluggyId, matched, tx.date, tx.fingerprint, 'active', tx);
            }
            await this.addEntry(run, runItem, link, {
              ...this.entryFrom('duplicate', tx, null, matched ? 'reconciled' : r.outcome),
              transactionsMsId: matched,
            });
            break;
          }
          case 'duplicate_equivalent':
            await this.addEntry(run, runItem, link, {
              ...this.entryFrom('duplicate', tx, null, 'duplicate_equivalent'),
              transactionsMsId: r.matchedTransactionId ?? null,
            });
            break;
          default:
            blocking += 1;
            await this.addEntry(run, runItem, link, this.entryFrom('error', tx, null, null));
        }
      } else if (r.op === 'update' && tx) {
        switch (r.outcome) {
          case 'updated':
            await this.addEntry(run, runItem, link, this.entryFrom('updated', tx, snap, null));
            if (tracked) {
              await this.saveTracking(userId, link.id, tx.pluggyId, tracked.transactionsMsId, tx.date, tx.fingerprint, 'active', tx);
            }
            break;
          case 'skipped_user_edited':
            await this.addEntry(run, runItem, link, {
              ...this.entryFrom('skipped_user_edited', tx, null, 'skipped_user_edited'),
              transactionsMsId: tracked?.transactionsMsId ?? null,
            });
            if (tracked) {
              await this.saveTracking(userId, link.id, tx.pluggyId, tracked.transactionsMsId, tx.date, tx.fingerprint, 'diverged', tx);
            }
            break;
          case 'not_found':
            await this.addEntry(run, runItem, link, this.entryFrom('error', tx, null, 'not_found'));
            if (tracked) {
              await this.saveTracking(userId, link.id, tx.pluggyId, tracked.transactionsMsId, tx.date, tx.fingerprint, 'deleted_by_user', tx);
            }
            break;
          default:
            blocking += 1;
            await this.addEntry(run, runItem, link, this.entryFrom('error', tx, null, null));
        }
      } else if (r.op === 'delete' && tracked) {
        const fingerprint = tracked.fingerprint;
        switch (r.outcome) {
          case 'removed':
            await this.addEntry(run, runItem, link, {
              ...this.entryFrom('removed', null, snap, null, tracked),
              pluggyTransactionId: r.externalId,
            });
            await this.saveTracking(userId, link.id, r.externalId, tracked.transactionsMsId, tracked.transactionDate, fingerprint, 'removed');
            break;
          case 'skipped_user_edited':
            await this.addEntry(run, runItem, link, {
              ...this.entryFrom('skipped_user_edited', null, snap, 'skipped_user_edited', tracked),
              pluggyTransactionId: r.externalId,
              transactionsMsId: tracked.transactionsMsId,
              transactionDate: tracked.transactionDate,
            });
            await this.saveTracking(userId, link.id, r.externalId, tracked.transactionsMsId, tracked.transactionDate, fingerprint, 'diverged');
            break;
          case 'not_found':
            await this.saveTracking(userId, link.id, r.externalId, tracked.transactionsMsId, tracked.transactionDate, fingerprint, 'deleted_by_user');
            break;
          default:
            break;
        }
      }
    }
    return blocking;
  }

  /** Builds an entry snapshot, preferring what the API-MS stored and falling back to the source transaction. */
  private entryFrom(
    action: EntryAction,
    tx: ConvertedTransaction | null,
    snap: SyncedBatchTransactionSnapshot | null,
    reason: string | null,
    tracked: PluggyImportedTransactionEntity | null = null,
  ) {
    return {
      action,
      reason,
      pluggyTransactionId: tx?.pluggyId ?? null,
      transactionsMsId: snap?.id ?? tracked?.transactionsMsId ?? null,
      description: snap?.description ?? tx?.description ?? tracked?.description ?? '—',
      amount: snap?.amount ?? tx?.amount ?? tracked?.amount ?? '0.00',
      transactionDate: snap?.date ?? tx?.date ?? tracked?.transactionDate ?? dateOnly(new Date()),
      type: snap?.type ?? tx?.type ?? tracked?.type ?? ('expense' as ImportedTransactionType),
      categoryId: snap?.categoryId ?? null,
      accountId: snap?.accountId ?? null,
      creditCardId: snap?.creditCardId ?? null,
      installmentNumber: snap?.installmentNumber ?? tx?.installmentNumber ?? null,
      installmentCount: snap?.installmentCount ?? tx?.installmentCount ?? null,
    };
  }

  private async addEntry(
    run: PluggyImportRunEntity,
    runItem: PluggyImportRunItemEntity,
    link: PluggySyncAccountLinkEntity,
    entry: Partial<PluggyImportRunEntryEntity> &
      Pick<PluggyImportRunEntryEntity, 'action' | 'description' | 'amount' | 'transactionDate' | 'type'>,
  ): Promise<void> {
    await this.entries.save(
      this.entries.create({
        transactionsMsId: null,
        pluggyTransactionId: null,
        categoryId: null,
        reason: null,
        installmentNumber: null,
        installmentCount: null,
        ...entry,
        // Snapshot ids fall back to the link target when the API-MS did not echo them.
        accountId: entry.accountId ?? (link.targetKind === 'account' ? link.apiAccountId : null),
        creditCardId: entry.creditCardId ?? (link.targetKind === 'credit_card' ? link.apiCreditCardId : null),
        description: entry.description.slice(0, 120),
        id: randomUUID(),
        runId: run.id,
        runItemId: runItem.id,
        userId: run.userId,
      }),
    );
  }

  private async saveTracking(
    userId: string,
    linkId: string,
    pluggyTransactionId: string,
    transactionsMsId: string,
    transactionDate: string,
    fingerprint: string,
    state: PluggyImportedTransactionEntity['state'],
    snapshot?: { description: string; amount: string; type: ImportedTransactionType },
  ): Promise<void> {
    const existing = await this.imported.findOne({ where: { userId, pluggyTransactionId } });
    const row =
      existing ??
      this.imported.create({ id: randomUUID(), userId, linkId, pluggyTransactionId });
    row.transactionsMsId = transactionsMsId;
    row.transactionDate = transactionDate;
    row.fingerprint = fingerprint;
    row.state = state;
    if (snapshot) {
      row.description = snapshot.description;
      row.amount = snapshot.amount;
      row.type = snapshot.type;
    }
    await this.imported.save(row);
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
