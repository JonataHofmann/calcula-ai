import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { AssistantSettingsEntity } from './entities/assistant-settings.entity';
import { ConversationEntity } from './entities/conversation.entity';
import { AssistantActionEntity } from './entities/assistant-action.entity';
import { MessageEntity } from './entities/message.entity';

/** DataSource do CLI de migrations (`pnpm --filter @finance/ai-ms migration:run`). */
export const AiMsDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  schema: 'ai',
  entities: [ConversationEntity, MessageEntity, AssistantSettingsEntity, AssistantActionEntity],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: false,
  logging: process.env.NODE_ENV === 'development',
});
