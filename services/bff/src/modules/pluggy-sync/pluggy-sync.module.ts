import { Module } from '@nestjs/common';
import { PluggySyncController } from './pluggy-sync.controller';
import { PluggySyncService } from './pluggy-sync.service';

@Module({
  controllers: [PluggySyncController],
  providers: [PluggySyncService],
})
export class PluggySyncModule {}
