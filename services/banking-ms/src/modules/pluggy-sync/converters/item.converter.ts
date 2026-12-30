import type { PluggyAccountLinkDto, PluggyItemDto } from '@finance/contracts';
import type { PluggySyncAccountLinkEntity } from '../entities/pluggy-sync-account-link.entity';
import type { PluggySyncItemEntity } from '../entities/pluggy-sync-item.entity';

export class PluggyItemConverter {
  static linkToDto(link: PluggySyncAccountLinkEntity): PluggyAccountLinkDto {
    return {
      id: link.id,
      pluggyAccountId: link.pluggyAccountId,
      type: link.pluggyAccountType,
      name: link.name,
      maskedNumber: link.maskedNumber,
      targetKind: link.targetKind,
      accountId: link.apiAccountId,
      creditCardId: link.apiCreditCardId,
    };
  }

  static toDto(item: PluggySyncItemEntity, links: PluggySyncAccountLinkEntity[]): PluggyItemDto {
    return {
      id: item.id,
      pluggyItemId: item.pluggyItemId,
      institutionName: item.institutionName,
      name: item.name,
      status: item.status === 'removed' ? 'active' : item.status,
      statusReason: item.statusReason,
      lastSuccessAt: item.lastSuccessAt ? item.lastSuccessAt.toISOString() : null,
      links: links.map((l) => PluggyItemConverter.linkToDto(l)),
    };
  }
}
