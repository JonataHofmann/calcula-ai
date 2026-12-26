import { z } from 'zod';
import { summaryResponseSchema, type SummaryResponse } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';
import { yearMonthSchema } from './year-month';

const input = z.object({
  from: yearMonthSchema.describe('Mês inicial, YYYY-MM'),
  to: yearMonthSchema.describe('Mês final (inclusive), YYYY-MM; no máximo 24 meses após `from`'),
  groupBy: z.enum(['category', 'month', 'account', 'card']).default('category'),
  type: z.enum(['expense', 'income']).optional().describe('Filtra despesas ou receitas'),
  categoryId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  creditCardId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(20).describe('Máximo de grupos retornados'),
});
export type GetSpendingSummaryInput = z.infer<typeof input>;

export function createGetSpendingSummaryTool(api: FinanceApiClient): ChatTool<GetSpendingSummaryInput> {
  return {
    name: 'get_spending_summary',
    description:
      'Totais de receitas, despesas e saldo líquido de um período (por data de vencimento), com ranking por categoria, mês, conta ou cartão (percentual e quantidade). ' +
      'Use para "quanto gastei com X", "onde gasto mais", "receitas x despesas". Valores já vêm calculados: cite-os sem recalcular.',
    input,
    async execute(args, ctx): Promise<unknown> {
      const raw = await api.get<unknown>('/transactions/summary', {
        bearer: ctx.bearer,
        signal: ctx.signal,
        query: { ...args },
      });
      const parsed = summaryResponseSchema.safeParse(raw);
      if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
      const data: SummaryResponse = parsed.data;
      const noData = data.groups.length === 0 && data.totals.income === '0.00' && data.totals.expense === '0.00';
      return {
        empty: noData,
        period: data.period,
        groupBy: data.groupBy,
        totals: data.totals,
        groups: data.groups.map((g) => ({ ...g, label: sanitizeText(g.label) })),
        truncated: data.truncated,
      };
    },
  };
}
