import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Logger,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type {
  PluggyClearDataResultDto,
  PluggyRunItemPayloadDto,
  PluggyItemRenameInput,
  Paginated,
  PluggyImportRunDetailDto,
  PluggyImportRunEntryDto,
  PluggyImportRunSummaryDto,
  PluggyItemCreateInput,
  PluggyItemDto,
  PluggyItemLinksInput,
  PluggyItemPreviewDto,
  PluggyItemPreviewInput,
  PluggyStartRunResponse,
  PluggySyncConfigDto,
  PluggySyncConfigInput,
  PluggySyncStatusDto,
} from '@finance/contracts';
import type { Request } from 'express';
import { PluggySyncService } from './pluggy-sync.service';
import type { Session } from '../auth/session/session.store';

type SessionRequest = Request & { session?: Session };

const idPipe = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

function tokenOf(req: SessionRequest): string {
  return (req.session as Session).tokens.accessToken;
}

/** Proxies the Pluggy scheduled-import API to banking-ms, scoped by the caller's session token. */
@Controller('pluggy-sync')
export class PluggySyncController {
  private readonly logger = new Logger(PluggySyncController.name);

  constructor(private readonly pluggySync: PluggySyncService) {}

  @Get('config')
  getConfig(@Req() req: SessionRequest): Promise<PluggySyncConfigDto> {
    return this.pluggySync.getConfig(tokenOf(req));
  }

  @Put('config')
  saveConfig(
    @Req() req: SessionRequest,
    @Body() body: PluggySyncConfigInput,
  ): Promise<PluggySyncConfigDto> {
    return this.pluggySync.saveConfig(tokenOf(req), body);
  }

  @Get('status')
  getStatus(@Req() req: SessionRequest): Promise<PluggySyncStatusDto> {
    return this.pluggySync.getStatus(tokenOf(req));
  }

  @Post('items/preview')
  @HttpCode(200)
  previewItem(
    @Req() req: SessionRequest,
    @Body() body: PluggyItemPreviewInput,
  ): Promise<PluggyItemPreviewDto> {
    return this.pluggySync.previewItem(tokenOf(req), body);
  }

  @Post('items')
  createItem(
    @Req() req: SessionRequest,
    @Body() body: PluggyItemCreateInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PluggyItemDto> {
    return this.pluggySync.createItem(tokenOf(req), body, idempotencyKey);
  }

  @Get('items')
  listItems(@Req() req: SessionRequest): Promise<PluggyItemDto[]> {
    return this.pluggySync.listItems(tokenOf(req));
  }

  @Put('items/:id/links')
  updateLinks(
    @Req() req: SessionRequest,
    @Param('id', idPipe) id: string,
    @Body() body: PluggyItemLinksInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PluggyItemDto> {
    return this.pluggySync.updateLinks(tokenOf(req), id, body, idempotencyKey);
  }

  @Put('items/:id/name')
  renameItem(
    @Req() req: SessionRequest,
    @Param('id', idPipe) id: string,
    @Body() body: PluggyItemRenameInput,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PluggyItemDto> {
    return this.pluggySync.renameItem(tokenOf(req), id, body, idempotencyKey);
  }

  @Delete('items/:id')
  @HttpCode(204)
  removeItem(
    @Req() req: SessionRequest,
    @Param('id', idPipe) id: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<void> {
    return this.pluggySync.removeItem(tokenOf(req), id, idempotencyKey);
  }

  /** "Limpar dados do Pluggy": removes every transaction imported by the sync (api rules live in banking-ms). */
  @Delete('imported-data')
  clearImportedData(
    @Req() req: SessionRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PluggyClearDataResultDto> {
    this.logger.log('DELETE /pluggy-sync/imported-data');
    return this.pluggySync.clearImportedData(tokenOf(req), idempotencyKey);
  }

  @Post('runs')
  @HttpCode(202)
  startRun(
    @Req() req: SessionRequest,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<PluggyStartRunResponse> {
    this.logger.log('POST /pluggy-sync/runs');
    return this.pluggySync.startRun(tokenOf(req), idempotencyKey);
  }

  @Get('runs')
  listRuns(
    @Req() req: SessionRequest,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<Paginated<PluggyImportRunSummaryDto>> {
    return this.pluggySync.listRuns(tokenOf(req), { page, pageSize });
  }

  @Get('runs/:id')
  getRun(@Req() req: SessionRequest, @Param('id', idPipe) id: string): Promise<PluggyImportRunDetailDto> {
    return this.pluggySync.getRun(tokenOf(req), id);
  }

  @Get('runs/:id/items/:runItemId/payload')
  getRunItemPayload(
    @Req() req: SessionRequest,
    @Param('id', idPipe) id: string,
    @Param('runItemId', idPipe) runItemId: string,
  ): Promise<PluggyRunItemPayloadDto> {
    return this.pluggySync.getRunItemPayload(tokenOf(req), id, runItemId);
  }

  @Get('runs/:id/entries')
  listRunEntries(
    @Req() req: SessionRequest,
    @Param('id', idPipe) id: string,
    @Query('action') action?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ): Promise<Paginated<PluggyImportRunEntryDto>> {
    return this.pluggySync.listRunEntries(tokenOf(req), id, { action, page, pageSize });
  }
}
