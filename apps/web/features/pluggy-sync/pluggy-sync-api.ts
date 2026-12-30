import type {
  Paginated,
  PluggyClearDataResultDto,
  PluggyImportRunDetailDto,
  PluggyImportRunEntryAction,
  PluggyImportRunEntryDto,
  PluggyImportRunSummaryDto,
  PluggyItemCreateInput,
  PluggyItemDto,
  PluggyItemLinksInput,
  PluggyItemPreviewDto,
  PluggyRunItemPayloadDto,
  PluggyItemRenameInput,
  PluggyStartRunResponse,
  PluggySyncConfigDto,
  PluggySyncConfigInput,
  PluggySyncStatusDto,
} from '@finance/contracts';
import { apiFetch, newIdempotencyKey } from '../../services/api-client';
import { withQuery } from '../../util/http';

/** `null` quando a integração ainda não foi configurada (404). */
export async function getPluggyConfig(): Promise<PluggySyncConfigDto | null> {
  try {
    return await apiFetch<PluggySyncConfigDto>('/pluggy-sync/config');
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { status?: number }).status === 404) {
      return null;
    }
    throw error;
  }
}

export function savePluggyConfig(input: PluggySyncConfigInput): Promise<PluggySyncConfigDto> {
  return apiFetch<PluggySyncConfigDto>('/pluggy-sync/config', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function getPluggyStatus(): Promise<PluggySyncStatusDto> {
  return apiFetch<PluggySyncStatusDto>('/pluggy-sync/status');
}

export function previewPluggyItem(pluggyItemId: string): Promise<PluggyItemPreviewDto> {
  return apiFetch<PluggyItemPreviewDto>('/pluggy-sync/items/preview', {
    method: 'POST',
    body: JSON.stringify({ pluggyItemId }),
  });
}

export function createPluggyItem(input: PluggyItemCreateInput): Promise<PluggyItemDto> {
  return apiFetch<PluggyItemDto>('/pluggy-sync/items', {
    method: 'POST',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify(input),
  });
}

export function listPluggyItems(): Promise<PluggyItemDto[]> {
  return apiFetch<PluggyItemDto[]>('/pluggy-sync/items');
}

export function updatePluggyItemLinks(
  id: string,
  input: PluggyItemLinksInput,
): Promise<PluggyItemDto> {
  return apiFetch<PluggyItemDto>(`/pluggy-sync/items/${id}/links`, {
    method: 'PUT',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify(input),
  });
}

export function renamePluggyItem(id: string, input: PluggyItemRenameInput): Promise<PluggyItemDto> {
  return apiFetch<PluggyItemDto>(`/pluggy-sync/items/${id}/name`, {
    method: 'PUT',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
    body: JSON.stringify(input),
  });
}

export function removePluggyItem(id: string): Promise<void> {
  return apiFetch<void>(`/pluggy-sync/items/${id}`, {
    method: 'DELETE',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
  });
}

export function clearPluggyImportedData(): Promise<PluggyClearDataResultDto> {
  return apiFetch<PluggyClearDataResultDto>('/pluggy-sync/imported-data', {
    method: 'DELETE',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
  });
}

export function startPluggyRun(): Promise<PluggyStartRunResponse> {
  return apiFetch<PluggyStartRunResponse>('/pluggy-sync/runs', {
    method: 'POST',
    headers: { 'Idempotency-Key': newIdempotencyKey() },
  });
}

export function listPluggyRuns(
  page: number,
  pageSize: number,
): Promise<Paginated<PluggyImportRunSummaryDto>> {
  return apiFetch(
    withQuery('/pluggy-sync/runs', { page: String(page), pageSize: String(pageSize) }),
  );
}

export function getPluggyRunItemPayload(runId: string, runItemId: string): Promise<PluggyRunItemPayloadDto> {
  return apiFetch<PluggyRunItemPayloadDto>(`/pluggy-sync/runs/${runId}/items/${runItemId}/payload`);
}

export function getPluggyRun(id: string): Promise<PluggyImportRunDetailDto> {
  return apiFetch<PluggyImportRunDetailDto>(`/pluggy-sync/runs/${id}`);
}

export function listPluggyRunEntries(
  id: string,
  query: { action?: PluggyImportRunEntryAction; page: number; pageSize: number },
): Promise<Paginated<PluggyImportRunEntryDto>> {
  return apiFetch(
    withQuery(`/pluggy-sync/runs/${id}/entries`, {
      action: query.action,
      page: String(query.page),
      pageSize: String(query.pageSize),
    }),
  );
}
