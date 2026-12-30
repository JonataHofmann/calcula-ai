import type {
  PluggyImportRunEntryAction,
  PluggyImportRunEntryReason,
  PluggyImportRunStatus,
  PluggyImportRunTrigger,
} from '@finance/contracts';
import type { BadgeProps } from '@finance/ui';

export const RUN_STATUS_LABEL: Record<PluggyImportRunStatus, string> = {
  running: 'Em andamento',
  success: 'Sucesso',
  partial: 'Parcial',
  failed: 'Falhou',
};

export const RUN_STATUS_VARIANT: Record<PluggyImportRunStatus, BadgeProps['variant']> = {
  running: 'info',
  success: 'success',
  partial: 'warning',
  failed: 'danger',
};

export const RUN_TRIGGER_LABEL: Record<PluggyImportRunTrigger, string> = {
  scheduled: 'Agendada',
  manual: 'Manual',
};

export const ENTRY_TABS: {
  value: PluggyImportRunEntryAction;
  label: string;
  count: 'imported' | 'updated' | 'removed' | 'duplicate' | 'error' | null;
}[] = [
  { value: 'created', label: 'Importadas', count: 'imported' },
  { value: 'updated', label: 'Atualizadas', count: 'updated' },
  { value: 'removed', label: 'Removidas', count: 'removed' },
  { value: 'duplicate', label: 'Duplicadas', count: 'duplicate' },
  { value: 'skipped_user_edited', label: 'Preservadas', count: null },
  { value: 'ignored', label: 'Ignoradas', count: null },
  { value: 'error', label: 'Erros', count: 'error' },
];

export const ENTRY_REASON_LABEL: Record<PluggyImportRunEntryReason, string> = {
  duplicate_external: 'Já importada anteriormente',
  duplicate_equivalent: 'Equivalente a uma transação existente',
  reconciled: 'Já existia no app — rastreio refeito',
  claimed_installment: 'Parcela já existente vinculada ao Pluggy',
  projected_installment: 'Parcela futura gerada',
  unsupported_currency: 'Moeda não suportada',
  invalid_amount: 'Valor inválido — não importada',
  invoice_payment: 'Pagamento de fatura — não vira receita',
  skipped_user_edited: 'Editada por você — mantida como está',
  not_found: 'Transação não encontrada',
};

export function formatDateTime(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('pt-BR') : '—';
}
