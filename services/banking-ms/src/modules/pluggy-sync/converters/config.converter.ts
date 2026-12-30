import type { PluggySyncConfigDto } from '@finance/contracts';
import type { PluggySyncConfigEntity } from '../entities/pluggy-sync-config.entity';
import { CLAIM_TTL_MS } from '../pluggy-sync.constants';

/** Entity -> DTO. Never includes the Client Secret (nor its ciphertext/iv/tag). */
export class PluggySyncConfigConverter {
  static toDto(config: PluggySyncConfigEntity): PluggySyncConfigDto {
    return {
      clientIdHint: config.clientId.slice(-4),
      clientSecretSet: config.clientSecretCiphertext.length > 0,
      intervalHours: config.intervalHours as PluggySyncConfigDto['intervalHours'],
      refreshOnSchedule: config.refreshOnSchedule,
      enabled: config.enabled,
      status: config.status,
      statusReason: config.statusReason,
      nextRunAt: config.nextRunAt.toISOString(),
      lastRunAt: config.lastRunAt ? config.lastRunAt.toISOString() : null,
      // An expired claim (crashed process) is not "running" anymore.
      running:
        config.runningRunId !== null &&
        !!config.runningSince &&
        config.runningSince.getTime() > Date.now() - CLAIM_TTL_MS,
    };
  }
}
