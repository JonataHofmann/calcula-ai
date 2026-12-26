import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './common/auth.module';
import { HealthModule } from './modules/health/health.module';
import { ChatModule } from './modules/chat/chat.module';
import { InvoiceImportModule } from './modules/invoice-import/invoice-import.module';
import { ConversationEntity } from './database/entities/conversation.entity';
import { MessageEntity } from './database/entities/message.entity';

@Module({
  imports: [
    // Banco próprio do ai-ms: SOMENTE conversas/mensagens (schema `ai`). Nunca dados financeiros.
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      schema: 'ai',
      entities: [ConversationEntity, MessageEntity],
      synchronize: false,
      // Roda migrations pendentes no boot (Docker/prod). Idempotente.
      migrations: [join(__dirname, 'database', 'migrations', '*.{js,ts}')],
      migrationsRun: true,
    }),
    AuthModule,
    HealthModule,
    InvoiceImportModule,
    ChatModule,
  ],
})
export class AppModule {}
