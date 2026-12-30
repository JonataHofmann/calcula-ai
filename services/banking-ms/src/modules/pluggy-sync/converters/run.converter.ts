import type {
  PluggyImportRunCounts,
  PluggyImportRunDetailDto,
  PluggyImportRunItemDto,
  PluggyImportRunSummaryDto,
} from '@finance/contracts';
import type { PluggyImportRunItemEntity } from '../entities/pluggy-import-run-item.entity';
import type { PluggyImportRunEntity } from '../entities/pluggy-import-run.entity';

interface CountsSource {
  importedCount: number;
  updatedCount: number;
  removedCount: number;
  duplicateCount: number;
  errorCount: number;
}

function toCounts(source: CountsSource): PluggyImportRunCounts {
  return {
    imported: source.importedCount,
    updated: source.updatedCount,
    removed: source.removedCount,
    duplicate: source.duplicateCount,
    error: source.errorCount,
  };
}

export class PluggyRunConverter {
  static toSummary(run: PluggyImportRunEntity): PluggyImportRunSummaryDto {
    return {
      id: run.id,
      trigger: run.trigger,
      status: run.status,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
      counts: toCounts(run),
    };
  }

  static itemToDto(item: PluggyImportRunItemEntity, institutionName: string): PluggyImportRunItemDto {
    return {
      id: item.id,
      itemId: item.itemId,
      institutionName,
      status: item.status,
      refreshRequested: item.refreshRequested,
      refreshOutcome: item.refreshOutcome,
      windowFrom: item.windowFrom,
      windowTo: item.windowTo,
      counts: toCounts(item),
      errorCode: item.errorCode,
      errorMessage: item.errorMessage,
      errorDetail: item.errorDetail,
    };
  }

  static toDetail(run: PluggyImportRunEntity, items: PluggyImportRunItemDto[]): PluggyImportRunDetailDto {
    return {
      ...PluggyRunConverter.toSummary(run),
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
      errorDetail: run.errorDetail,
      items,
    };
  }
}
