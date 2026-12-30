import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { PluggyRunItemPayloadDto } from '@finance/contracts';
import { PluggyImportRunItemPayloadEntity } from './entities/pluggy-import-run-item-payload.entity';
import { PluggyRunNotFoundError } from './errors';

/** Read side of the raw Pluggy JSON kept per run item. Always scoped to the authenticated user (404 otherwise). */
@Injectable()
export class PluggyRunPayloadService {
  private readonly logger = new Logger(PluggyRunPayloadService.name);

  constructor(
    @InjectRepository(PluggyImportRunItemPayloadEntity)
    private readonly payloads: Repository<PluggyImportRunItemPayloadEntity>,
  ) {}

  async get(userId: string, runId: string, runItemId: string): Promise<PluggyRunItemPayloadDto> {
    const row = await this.payloads.findOne({ where: { id: runItemId, runId, userId } });
    if (!row) {
      // Missing, expired (kept 14 days) or someone else's: indistinguishable on purpose.
      this.logger.warn(`Pluggy payload ${runItemId} of run ${runId} not found for user ${userId}`);
      throw new PluggyRunNotFoundError();
    }
    return {
      runItemId: row.id,
      runId: row.runId,
      receivedAt: row.createdAt.toISOString(),
      accounts: row.accounts,
    };
  }
}
