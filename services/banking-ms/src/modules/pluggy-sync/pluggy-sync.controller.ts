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
} from '@nestjs/common';
import {
  type PluggyClearDataResultDto,
  type PluggyRunItemPayloadDto,
  type PluggyItemRenameInput,
  pluggyImportRunEntriesQuerySchema,
  pluggyImportRunsQuerySchema,
  pluggyItemCreateInputSchema,
  pluggyItemLinksInputSchema,
  pluggyItemRenameInputSchema,
  pluggyItemPreviewInputSchema,
  pluggySyncConfigInputSchema,
  type AuthenticatedUser,
  type Paginated,
  type PluggyImportRunDetailDto,
  type PluggyImportRunEntriesQuery,
  type PluggyImportRunEntryDto,
  type PluggyImportRunSummaryDto,
  type PluggyImportRunsQuery,
  type PluggyItemCreateInput,
  type PluggyItemDto,
  type PluggyItemLinksInput,
  type PluggyItemPreviewDto,
  type PluggyItemPreviewInput,
  type PluggyStartRunResponse,
  type PluggySyncConfigDto,
  type PluggySyncConfigInput,
  type PluggySyncStatusDto,
} from '@finance/contracts';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { PluggySyncValidationError } from './errors';
import { PluggyClearDataService } from './pluggy-clear-data.service';
import { PluggyRunPayloadService } from './pluggy-run-payload.service';
import { PluggySyncService } from './pluggy-sync.service';

/** A malformed id can never match a row: answer 404 like an unknown one (never 500). */
const idPipe = new ParseUUIDPipe({ errorHttpStatusCode: 404 });

/** The service-to-service ownership checks replay the caller's own token ("Bearer <jwt>"). Never logged. */
function bearerToken(header: string | undefined): string {
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
}

@Controller('pluggy-sync')
export class PluggySyncController {
  private readonly logger = new Logger(PluggySyncController.name);

  constructor(
    private readonly service: PluggySyncService,
    private readonly clearData: PluggyClearDataService,
    private readonly runPayload: PluggyRunPayloadService,
  ) {}

  @Get('config')
  async getConfig(@CurrentUser() user: AuthenticatedUser): Promise<PluggySyncConfigDto> {
    this.logger.log(`GET /pluggy-sync/config for user ${user.id}`);
    return this.service.getConfig(user.id);
  }

  @Put('config')
  async putConfig(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(pluggySyncConfigInputSchema)) input: PluggySyncConfigInput,
  ): Promise<PluggySyncConfigDto> {
    // Body carries the Client Secret: only the user id is logged.
    this.logger.log(`PUT /pluggy-sync/config for user ${user.id}`);
    return this.service.upsertConfig(user.id, input);
  }

  @Get('status')
  async getStatus(@CurrentUser() user: AuthenticatedUser): Promise<PluggySyncStatusDto> {
    this.logger.log(`GET /pluggy-sync/status for user ${user.id}`);
    return this.service.getStatus(user.id);
  }

  @Post('items/preview')
  @HttpCode(200)
  async previewItem(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(pluggyItemPreviewInputSchema)) input: PluggyItemPreviewInput,
  ): Promise<PluggyItemPreviewDto> {
    this.logger.log(`POST /pluggy-sync/items/preview for user ${user.id}`);
    return this.service.previewItem(user.id, input.pluggyItemId);
  }

  @Post('items')
  async createItem(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('authorization') authorization: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(pluggyItemCreateInputSchema)) input: PluggyItemCreateInput,
  ): Promise<PluggyItemDto> {
    if (!idempotencyKey) {
      throw new PluggySyncValidationError('Idempotency-Key header is required');
    }
    this.logger.log(`POST /pluggy-sync/items for user ${user.id}`);
    return this.service.createItem(user.id, bearerToken(authorization), input, idempotencyKey);
  }

  @Get('items')
  async listItems(@CurrentUser() user: AuthenticatedUser): Promise<PluggyItemDto[]> {
    this.logger.log(`GET /pluggy-sync/items for user ${user.id}`);
    return this.service.listItems(user.id);
  }

  @Put('items/:id/links')
  async replaceLinks(
    @CurrentUser() user: AuthenticatedUser,
    @Headers('authorization') authorization: string | undefined,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(pluggyItemLinksInputSchema)) input: PluggyItemLinksInput,
  ): Promise<PluggyItemDto> {
    this.logger.log(`PUT /pluggy-sync/items/${id}/links for user ${user.id}`);
    return this.service.replaceLinks(user.id, bearerToken(authorization), id, input.links);
  }

  @Put('items/:id/name')
  async renameItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(pluggyItemRenameInputSchema)) input: PluggyItemRenameInput,
  ): Promise<PluggyItemDto> {
    this.logger.log(`PUT /pluggy-sync/items/${id}/name for user ${user.id}`);
    return this.service.renameItem(user.id, id, input.name);
  }

  @Delete('items/:id')
  @HttpCode(204)
  async removeItem(@CurrentUser() user: AuthenticatedUser, @Param('id', idPipe) id: string): Promise<void> {
    this.logger.log(`DELETE /pluggy-sync/items/${id} for user ${user.id}`);
    await this.service.removeItem(user.id, id);
  }

  /** "Limpar dados do Pluggy": removes every transaction this sync imported for the user. */
  @Delete('imported-data')
  async clearImportedData(@CurrentUser() user: AuthenticatedUser): Promise<PluggyClearDataResultDto> {
    this.logger.log(`DELETE /pluggy-sync/imported-data for user ${user.id}`);
    return this.clearData.clear(user.id);
  }

  @Post('runs')
  @HttpCode(202)
  async startRun(@CurrentUser() user: AuthenticatedUser): Promise<PluggyStartRunResponse> {
    this.logger.log(`POST /pluggy-sync/runs for user ${user.id}`);
    return this.service.startManualRun(user.id);
  }

  @Get('runs')
  async listRuns(
    @CurrentUser() user: AuthenticatedUser,
    @Query(new ZodValidationPipe(pluggyImportRunsQuerySchema)) query: PluggyImportRunsQuery,
  ): Promise<Paginated<PluggyImportRunSummaryDto>> {
    this.logger.log(`GET /pluggy-sync/runs for user ${user.id}`);
    return this.service.listRuns(user.id, query);
  }

  @Get('runs/:id')
  async getRun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<PluggyImportRunDetailDto> {
    this.logger.log(`GET /pluggy-sync/runs/${id} for user ${user.id}`);
    return this.service.getRun(user.id, id);
  }

  /** The JSON exactly as Pluggy returned it for one item of a run. */
  @Get('runs/:id/items/:runItemId/payload')
  async getRunItemPayload(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Param('runItemId', idPipe) runItemId: string,
  ): Promise<PluggyRunItemPayloadDto> {
    this.logger.log(`GET /pluggy-sync/runs/${id}/items/${runItemId}/payload for user ${user.id}`);
    return this.runPayload.get(user.id, id, runItemId);
  }

  @Get('runs/:id/entries')
  async listRunEntries(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
    @Query(new ZodValidationPipe(pluggyImportRunEntriesQuerySchema)) query: PluggyImportRunEntriesQuery,
  ): Promise<Paginated<PluggyImportRunEntryDto>> {
    this.logger.log(`GET /pluggy-sync/runs/${id}/entries for user ${user.id}`);
    return this.service.listRunEntries(user.id, id, query);
  }
}
