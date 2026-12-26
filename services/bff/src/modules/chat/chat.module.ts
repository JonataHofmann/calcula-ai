import { Module } from '@nestjs/common';
import { ChatActionsController, ChatController, ChatSettingsController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  controllers: [ChatController, ChatSettingsController, ChatActionsController],
  providers: [ChatService],
})
export class ChatModule {}
