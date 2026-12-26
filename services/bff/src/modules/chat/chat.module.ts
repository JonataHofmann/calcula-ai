import { Module } from '@nestjs/common';
import { ChatController, ChatSettingsController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  controllers: [ChatController, ChatSettingsController],
  providers: [ChatService],
})
export class ChatModule {}
