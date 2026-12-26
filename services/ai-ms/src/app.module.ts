import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, type DataSourceOptions } from 'typeorm';
import { ensureSchema } from './database/ensure-schema';
import { AuthModule } from './common/auth.module';
import { HealthModule } from './modules/health/health.module';
import { ChatModule } from './modules/chat/chat.module';
import { InvoiceImportModule } from './modules/invoice-import/invoice-import.module';
import { AssistantSettingsEntity } from './database/entities/assistant-settings.entity';
import { ConversationEntity } from './database/entities/conversation.entity';
import { AssistantActionEntity } from './database/entities/assistant-action.entity';
import { MessageEntity } from './database/entities/message.entity';

@Module({
  imports: [
    // Banco próprio do ai-ms: SOMENTE conversas/mensagens (schema `ai`). Nunca dados financeiros.
    TypeOrmModule.forRootAsync({
      useFactory: () => ({
        type: 'postgres' as const,
        url: process.env.DATABASE_URL,
        schema: 'ai',
        entities: [ConversationEntity, MessageEntity, AssistantSettingsEntity, AssistantActionEntity],
        synchronize: false,
        // Roda migrations pendentes no boot (Docker/prod). Idempotente.
        migrations: [join(__dirname, 'database', 'migrations', '*.{js,ts}')],
        migrationsRun: true,
      }),
      // Garante o schema `ai` ANTES do TypeORM criar a tabela de migrations dentro dele.
      dataSourceFactory: async (options) => {
        await ensureSchema(process.env.DATABASE_URL, 'ai');
        return new DataSource(options as DataSourceOptions).initialize();
      },
    }),
    AuthModule,
    HealthModule,
    InvoiceImportModule,
    ChatModule,
  ],
})
export class AppModule {}
