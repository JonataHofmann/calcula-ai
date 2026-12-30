import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, LessThan, Repository } from 'typeorm';
import { PLUGGY_SYNC_ERROR_CODES, type PluggyClearDataResultDto } from '@finance/contracts';
import { TRANSACTIONS_IMPORTER, type TransactionsImporter } from '../bank-connections/transactions-importer.port';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { pluggySyncHttpError } from './errors';
import { CLAIM_TTL_MS } from './pluggy-sync.constants';

/** Deletes per API-MS call (the batch route accepts up to 1000; each call is one DB transaction). */
const CHUNK_SIZE = 500;

/**
 * "Limpar dados do Pluggy": removes from the app every transaction this user's Pluggy sync imported
 * (including ones the user edited — the action is explicit) and forgets the local tracking, so the
 * next import starts from scratch. Import logs are kept (audit). Transactions from feature 006
 * connections and manual ones are never touched: only rows tracked by `pluggy_imported_transaction`.
 */
@Injectable()
export class PluggyClearDataService {
  private readonly logger = new Logger(PluggyClearDataService.name);

  constructor(
    @InjectRepository(PluggySyncConfigEntity)
    private readonly configs: Repository<PluggySyncConfigEntity>,
    @InjectRepository(PluggyImportedTransactionEntity)
    private readonly imported: Repository<PluggyImportedTransactionEntity>,
    @Inject(TRANSACTIONS_IMPORTER)
    private readonly importer: TransactionsImporter,
  ) {}

  async clear(userId: string): Promise<PluggyClearDataResultDto> {
    const config = await this.configs.findOne({ where: { userId } });
    const tracked = await this.imported.find({ where: { userId } });
    if (!config || tracked.length === 0) {
      return { removedCount: 0, alreadyGoneCount: 0 };
    }

    // Same claim an import uses, so a run cannot re-import while we delete (and vice versa).
    const lockId = await this.acquireLock(config);
    try {
      // Only `active`/`diverged` rows still exist in the app; the others are just tracking history.
      const live = tracked.filter((t) => t.state === 'active' || t.state === 'diverged');
      let removedCount = 0;
      let alreadyGoneCount = 0;
      for (let i = 0; i < live.length; i += CHUNK_SIZE) {
        const chunk = live.slice(i, i + CHUNK_SIZE);
        const { results } = await this.importer.importBatch(
          {
            userId,
            creates: [],
            updates: [],
            deletes: chunk.map((t) => ({ externalId: t.pluggyTransactionId, force: true })),
          },
          `pluggy-clear:${lockId}:${i / CHUNK_SIZE}`,
        );
        for (const r of results) {
          if (r.outcome === 'removed') removedCount += 1;
          else if (r.outcome === 'not_found') alreadyGoneCount += 1;
        }
        // Forget the chunk right after it was applied, so a failure later leaves a consistent state.
        for (const t of chunk) {
          await this.imported.delete({ id: t.id, userId });
        }
      }
      for (const t of tracked.filter((r) => r.state !== 'active' && r.state !== 'diverged')) {
        await this.imported.delete({ id: t.id, userId });
      }
      this.logger.log(`Pluggy data cleared for user ${userId}: removed=${removedCount} gone=${alreadyGoneCount}`);
      return { removedCount, alreadyGoneCount };
    } finally {
      await this.configs
        .update({ id: config.id, runningRunId: lockId }, { runningRunId: null, runningSince: null })
        .catch(() => undefined);
    }
  }

  /** Atomic claim by conditional UPDATE (as the import claim); 409 when a live run holds it. */
  private async acquireLock(config: PluggySyncConfigEntity): Promise<string> {
    const lockId = randomUUID();
    const now = new Date();
    const cutoff = new Date(now.getTime() - CLAIM_TTL_MS);
    let result: { affected?: number | null };
    if (config.runningRunId === null) {
      result = await this.configs.update(
        { id: config.id, runningRunId: IsNull() },
        { runningRunId: lockId, runningSince: now },
      );
    } else if (config.runningSince && config.runningSince.getTime() < cutoff.getTime()) {
      result = await this.configs.update(
        { id: config.id, runningRunId: config.runningRunId, runningSince: LessThan(cutoff) },
        { runningRunId: lockId, runningSince: now },
      );
    } else {
      result = { affected: 0 };
    }
    if (result.affected !== 1) {
      throw pluggySyncHttpError(
        409,
        PLUGGY_SYNC_ERROR_CODES.runInProgress,
        'Há uma importação em andamento. Aguarde terminar para limpar os dados.',
      );
    }
    return lockId;
  }
}
