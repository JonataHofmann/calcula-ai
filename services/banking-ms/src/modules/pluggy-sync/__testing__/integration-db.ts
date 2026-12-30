import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { BankConnectionEntity } from '../../bank-connections/entities/bank-connection.entity';
import { LinkedAccountEntity } from '../../bank-connections/entities/linked-account.entity';
import { LinkedCreditCardEntity } from '../../bank-connections/entities/linked-credit-card.entity';
import { SyncedTransactionEntity } from '../../bank-connections/entities/synced-transaction.entity';
import { PluggyImportRunEntryEntity } from '../entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemPayloadEntity } from '../entities/pluggy-import-run-item-payload.entity';
import { PluggyImportRunItemEntity } from '../entities/pluggy-import-run-item.entity';
import { PluggyImportRunEntity } from '../entities/pluggy-import-run.entity';
import { PluggyImportedTransactionEntity } from '../entities/pluggy-imported-transaction.entity';
import { PluggySyncAccountLinkEntity } from '../entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from '../entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from '../entities/pluggy-sync-item.entity';
import { CreatePluggySyncSchema1767000000000 } from '../../../database/migrations/1767000000000-create-pluggy-sync-schema';
import { CreateBankingSchema1755700000000 } from '../../../database/migrations/1755700000000-create-banking-schema';
import { AddApiLinkage1755700100000 } from '../../../database/migrations/1755700100000-add-api-linkage';
import { AddErrorDetailToPluggyImportRuns1767000100000 } from '../../../database/migrations/1767000100000-add-error-detail-to-pluggy-import-runs';
import { AddNameToPluggySyncItem1767000200000 } from '../../../database/migrations/1767000200000-add-name-to-pluggy-sync-item';
import { CreatePluggyRunItemPayload1767000400000 } from '../../../database/migrations/1767000400000-create-pluggy-run-item-payload';
import { AllowIgnoredEntryAction1767000300000 } from '../../../database/migrations/1767000300000-allow-ignored-entry-action';

export const IT_DATABASE_URL = process.env.TEST_DATABASE_URL;

/** Refuses to run against anything that is not an explicitly disposable database (the suite drops the schema). */
export function assertDisposableDatabase(url: string): void {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!/(_it|_test)$/.test(name)) {
    throw new Error(`Refusing to run integration tests: database "${name}" must end in _it or _test`);
  }
}

/** Real DataSource, real migrations (no synchronize): the point is to prove the migration. */
export async function createMigratedDataSource(url: string): Promise<DataSource> {
  assertDisposableDatabase(url);
  const dataSource = new DataSource({
    type: 'postgres',
    url,
    schema: 'banking',
    entities: [
      BankConnectionEntity,
      LinkedAccountEntity,
      LinkedCreditCardEntity,
      SyncedTransactionEntity,
      PluggyImportRunEntryEntity,
      PluggyImportRunItemPayloadEntity,
      PluggyImportRunItemEntity,
      PluggyImportRunEntity,
      PluggyImportedTransactionEntity,
      PluggySyncAccountLinkEntity,
      PluggySyncConfigEntity,
      PluggySyncItemEntity,
    ],
    migrations: [
      CreateBankingSchema1755700000000,
      AddApiLinkage1755700100000,
      CreatePluggySyncSchema1767000000000,
      AddErrorDetailToPluggyImportRuns1767000100000,
      AddNameToPluggySyncItem1767000200000,
      AllowIgnoredEntryAction1767000300000,
      CreatePluggyRunItemPayload1767000400000,
    ],
    synchronize: false,
  });
  await dataSource.initialize();
  await dataSource.query('DROP SCHEMA IF EXISTS banking CASCADE');
  await dataSource.query('CREATE SCHEMA banking');
  await dataSource.runMigrations();
  return dataSource;
}
