import { Logger, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { loadEnv } from '@finance/config';
import { BankConnectionEntity } from '../bank-connections/entities/bank-connection.entity';
import { LinkedAccountEntity } from '../bank-connections/entities/linked-account.entity';
import { LinkedCreditCardEntity } from '../bank-connections/entities/linked-credit-card.entity';
import { BankConnectionsModule } from '../bank-connections/bank-connections.module';
import { CredentialsCipher } from './credentials-cipher';
import { PluggyImportRunEntryEntity } from './entities/pluggy-import-run-entry.entity';
import { PluggyImportRunItemEntity } from './entities/pluggy-import-run-item.entity';
import { PluggyImportRunItemPayloadEntity } from './entities/pluggy-import-run-item-payload.entity';
import { PluggyImportRunEntity } from './entities/pluggy-import-run.entity';
import { PluggyImportedTransactionEntity } from './entities/pluggy-imported-transaction.entity';
import { PluggySyncAccountLinkEntity } from './entities/pluggy-sync-account-link.entity';
import { PluggySyncConfigEntity } from './entities/pluggy-sync-config.entity';
import { PluggySyncItemEntity } from './entities/pluggy-sync-item.entity';
import { PluggyClearDataService } from './pluggy-clear-data.service';
import { PluggyRunPayloadService } from './pluggy-run-payload.service';
import { PluggyClientFactory } from './pluggy-client.factory';
import { PluggyImportRunner } from './pluggy-import-runner';
import { PluggyScheduledImportJob } from './scheduling/pluggy-scheduled-import.job';
import { PluggySyncController } from './pluggy-sync.controller';
import { PluggySyncService } from './pluggy-sync.service';

const DEFAULT_PLUGGY_API_BASE_URL = 'https://api.pluggy.ai';

@Module({
  imports: [
    // Exports TRANSACTIONS_IMPORTER (service-to-service client of the API-MS).
    BankConnectionsModule,
    TypeOrmModule.forFeature([
      PluggySyncConfigEntity,
      PluggySyncItemEntity,
      PluggySyncAccountLinkEntity,
      PluggyImportedTransactionEntity,
      PluggyImportRunEntity,
      PluggyImportRunItemEntity,
      PluggyImportRunItemPayloadEntity,
      PluggyImportRunEntryEntity,
      // Read-only: detects app accounts/cards already fed by feature 006 connections.
      BankConnectionEntity,
      LinkedAccountEntity,
      LinkedCreditCardEntity,
    ]),
  ],
  controllers: [PluggySyncController],
  providers: [
    PluggySyncService,
    PluggyClearDataService,
    PluggyRunPayloadService,
    PluggyImportRunner,
    PluggyScheduledImportJob,
    {
      provide: CredentialsCipher,
      // A missing/invalid key must not stop the whole banking-ms (bank-connections keeps working):
      // the feature fails on first use instead.
      useFactory: (): Pick<CredentialsCipher, 'encrypt' | 'decrypt'> => {
        try {
          return new CredentialsCipher(loadEnv().PLUGGY_CREDENTIALS_KEY);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'invalid PLUGGY_CREDENTIALS_KEY';
          new Logger('PluggySyncModule').warn(`Pluggy credential encryption disabled: ${message}`);
          const fail = (): never => {
            throw new Error(message);
          };
          return { encrypt: fail, decrypt: fail };
        }
      },
    },
    {
      provide: PluggyClientFactory,
      useFactory: () => new PluggyClientFactory(loadEnv().PLUGGY_API_BASE_URL ?? DEFAULT_PLUGGY_API_BASE_URL),
    },
  ],
})
export class PluggySyncModule {}
