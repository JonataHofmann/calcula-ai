import { z } from 'zod';
import { cardsOverviewResponseSchema } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';
import { yearMonthSchema } from './year-month';

const input = z.object({
  month: yearMonthSchema.optional().describe('Mês de referência da fatura, YYYY-MM (padrão: mês corrente)'),
});
export type GetCardOverviewInput = z.infer<typeof input>;

export function createGetCardOverviewTool(api: FinanceApiClient): ChatTool<GetCardOverviewInput> {
  return {
    name: 'get_card_overview',
    description:
      'Visão dos cartões de crédito: fatura aberta (valor, fechamento, vencimento), limite usado e disponível e parcelas dos próximos meses. ' +
      'Use para "qual cartão tem a maior fatura", "quanto tenho de limite", "quanto comprometo em parcelas".',
    input,
    async execute(args, ctx): Promise<unknown> {
      const raw = await api.get<unknown>('/cards/overview', {
        bearer: ctx.bearer,
        signal: ctx.signal,
        query: { month: args.month },
      });
      const parsed = cardsOverviewResponseSchema.safeParse(raw);
      if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
      return {
        empty: parsed.data.cards.length === 0,
        cards: parsed.data.cards.map((c) => ({ ...c, name: sanitizeText(c.name) })),
      };
    },
  };
}
