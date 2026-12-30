import type { PluggyImportRunEntryDto } from '@finance/contracts';
import type { PluggyImportRunEntryEntity } from '../entities/pluggy-import-run-entry.entity';

export class PluggyEntryConverter {
  static toDto(entry: PluggyImportRunEntryEntity): PluggyImportRunEntryDto {
    return {
      id: entry.id,
      action: entry.action,
      transactionId: entry.transactionsMsId,
      description: entry.description,
      amount: entry.amount,
      date: entry.transactionDate,
      type: entry.type,
      categoryId: entry.categoryId,
      accountId: entry.accountId,
      creditCardId: entry.creditCardId,
      installmentNumber: entry.installmentNumber,
      installmentCount: entry.installmentCount,
      reason: entry.reason as PluggyImportRunEntryDto['reason'],
    };
  }
}
