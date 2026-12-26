import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AI_CHAT_PROVIDER } from '../../common/ai-provider.token';
import type { AIChatProvider } from '../../common/ai-provider';
import { AssistantActionEntity } from '../../database/entities/assistant-action.entity';
import { AssistantSettingsEntity } from '../../database/entities/assistant-settings.entity';
import { ConversationEntity } from '../../database/entities/conversation.entity';
import { MessageEntity } from '../../database/entities/message.entity';
import { RouterAiProvider } from '../../providers/router-ai.provider';
import { FinanceAgent } from './agent/finance-agent';
import { ChatActionsService } from './actions/chat-actions.service';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';
import { ConversationsService } from './conversations/conversations.service';
import { AssistantSettingsService } from './settings/assistant-settings.service';
import { ModelCatalogService } from './settings/model-catalog.service';
import { RateLimitService } from './rate-limit/rate-limit.service';
import { FinanceApiClient } from './tools/finance-api.client';
import { buildChatTools } from './tools';
import { ToolRegistry } from './tools/tool-registry';

@Module({
  imports: [TypeOrmModule.forFeature([ConversationEntity, MessageEntity, AssistantSettingsEntity, AssistantActionEntity])],
  controllers: [ChatController],
  providers: [
    ChatService,
    ConversationsService,
    AssistantSettingsService,
    ChatActionsService,
    ModelCatalogService,
    FinanceApiClient,
    { provide: AI_CHAT_PROVIDER, useClass: RouterAiProvider },
    { provide: RateLimitService, useFactory: () => new RateLimitService(RateLimitService.optionsFromEnv()) },
    {
      provide: ToolRegistry,
      inject: [FinanceApiClient],
      useFactory: (api: FinanceApiClient) => new ToolRegistry(buildChatTools(api)),
    },
    {
      provide: FinanceAgent,
      inject: [AI_CHAT_PROVIDER, ToolRegistry],
      useFactory: (provider: AIChatProvider, registry: ToolRegistry) => new FinanceAgent(provider, registry),
    },
  ],
})
export class ChatModule {}
