import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runWithRequestContext } from '@finance/observability';
import { PluggySyncService } from '../pluggy-sync.service';

/**
 * Every 5 minutes: claims the configs whose `next_run_at` is due and starts one execution per user.
 * Executions run in parallel and are NOT awaited, so one user's refresh wait never delays another (R4).
 */
@Injectable()
export class PluggyScheduledImportJob {
  private readonly logger = new Logger(PluggyScheduledImportJob.name);

  constructor(private readonly service: PluggySyncService) {}

  @Cron('*/5 * * * *')
  async run(): Promise<void> {
    await runWithRequestContext({}, async () => {
      const due = await this.service.findDueConfigs(new Date());
      for (const config of due) {
        try {
          const claim = await this.service.claimConfig(config, 'scheduled');
          if (!claim) continue;
          // Not awaited on purpose; runClaimed records any crash in the run log.
          void this.service.runClaimed(config.id, claim, 'scheduled').catch((error: unknown) => {
            this.logger.error(`Scheduled Pluggy run ${claim.runId} failed to finish: ${(error as Error).name}`);
          });
        } catch (error) {
          this.logger.error(`Could not start scheduled Pluggy run for config ${config.id}: ${(error as Error).name}`);
        }
      }
    });
  }
}
