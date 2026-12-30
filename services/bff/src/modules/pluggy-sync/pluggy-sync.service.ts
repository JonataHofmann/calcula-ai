import { Injectable, Logger } from '@nestjs/common';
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
import { BankingApiClient } from '../../common/banking-api-client';

function withQuery(path: string, query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

const seg = encodeURIComponent;

/** Pure proxy to banking-ms /pluggy-sync/*; all business rules live upstream. */
@Injectable()
export class PluggySyncService {
  private readonly logger = new Logger(PluggySyncService.name);

  constructor(private readonly api: BankingApiClient) {}

  getConfig(token: string): Promise<PluggySyncConfigDto> {
    this.logger.log('Proxying GET /pluggy-sync/config');
    return this.api.get('/pluggy-sync/config', { token });
  }

  saveConfig(token: string, body: PluggySyncConfigInput): Promise<PluggySyncConfigDto> {
    this.logger.log('Proxying PUT /pluggy-sync/config');
    return this.api.put('/pluggy-sync/config', { token, body });
  }

  getStatus(token: string): Promise<PluggySyncStatusDto> {
    this.logger.log('Proxying GET /pluggy-sync/status');
    return this.api.get('/pluggy-sync/status', { token });
  }

  previewItem(token: string, body: PluggyItemPreviewInput): Promise<PluggyItemPreviewDto> {
    this.logger.log('Proxying POST /pluggy-sync/items/preview');
    return this.api.post('/pluggy-sync/items/preview', { token, body });
  }

  createItem(
    token: string,
    body: PluggyItemCreateInput,
    idempotencyKey?: string,
  ): Promise<PluggyItemDto> {
    this.logger.log('Proxying POST /pluggy-sync/items');
    return this.api.post('/pluggy-sync/items', { token, body, idempotencyKey });
  }

  listItems(token: string): Promise<PluggyItemDto[]> {
    this.logger.log('Proxying GET /pluggy-sync/items');
    return this.api.get('/pluggy-sync/items', { token });
  }

  updateLinks(
    token: string,
    id: string,
    body: PluggyItemLinksInput,
    idempotencyKey?: string,
  ): Promise<PluggyItemDto> {
    this.logger.log(`Proxying PUT /pluggy-sync/items/${seg(id)}/links`);
    return this.api.put(`/pluggy-sync/items/${seg(id)}/links`, { token, body, idempotencyKey });
  }

  renameItem(token: string, id: string, body: PluggyItemRenameInput, idempotencyKey?: string): Promise<PluggyItemDto> {
    this.logger.log(`Proxying PUT /pluggy-sync/items/${seg(id)}/name`);
    return this.api.put(`/pluggy-sync/items/${seg(id)}/name`, { token, body, idempotencyKey });
  }

  removeItem(token: string, id: string, idempotencyKey?: string): Promise<void> {
    this.logger.log(`Proxying DELETE /pluggy-sync/items/${seg(id)}`);
    return this.api.delete(`/pluggy-sync/items/${seg(id)}`, { token, idempotencyKey });
  }

  clearImportedData(token: string, idempotencyKey?: string): Promise<PluggyClearDataResultDto> {
    this.logger.log('Proxying DELETE /pluggy-sync/imported-data');
    return this.api.delete('/pluggy-sync/imported-data', { token, idempotencyKey });
  }

  startRun(token: string, idempotencyKey?: string): Promise<PluggyStartRunResponse> {
    this.logger.log('Proxying POST /pluggy-sync/runs');
    return this.api.post('/pluggy-sync/runs', { token, idempotencyKey });
  }

  listRuns(
    token: string,
    query: { page?: string; pageSize?: string },
  ): Promise<Paginated<PluggyImportRunSummaryDto>> {
    this.logger.log('Proxying GET /pluggy-sync/runs');
    return this.api.get(withQuery('/pluggy-sync/runs', query), { token });
  }

  getRunItemPayload(token: string, id: string, runItemId: string): Promise<PluggyRunItemPayloadDto> {
    this.logger.log(`Proxying GET /pluggy-sync/runs/${seg(id)}/items/${seg(runItemId)}/payload`);
    return this.api.get(`/pluggy-sync/runs/${seg(id)}/items/${seg(runItemId)}/payload`, { token });
  }

  getRun(token: string, id: string): Promise<PluggyImportRunDetailDto> {
    this.logger.log(`Proxying GET /pluggy-sync/runs/${seg(id)}`);
    return this.api.get(`/pluggy-sync/runs/${seg(id)}`, { token });
  }

  listRunEntries(
    token: string,
    id: string,
    query: { action?: string; page?: string; pageSize?: string },
  ): Promise<Paginated<PluggyImportRunEntryDto>> {
    this.logger.log(`Proxying GET /pluggy-sync/runs/${seg(id)}/entries`);
    return this.api.get(withQuery(`/pluggy-sync/runs/${seg(id)}/entries`, query), { token });
  }
}
