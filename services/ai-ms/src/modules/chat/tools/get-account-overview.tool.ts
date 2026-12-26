import { z } from 'zod';
import { accountsOverviewResponseSchema } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';

const input = z.object({
  asOf: z.string().datetime().optional().describe('Data de corte ISO (padrão: agora)'),
});
export type GetAccountOverviewInput = z.infer<typeof input>;

export function createGetAccountOverviewTool(api: FinanceApiClient): ChatTool<GetAccountOverviewInput> {
  return {
    name: 'get_account_overview',
    description:
      'Posição de cada conta/banco (saldo das movimentações efetivadas) e pendências de receitas e despesas do mês. ' +
      'Use para "quanto tenho em conta", "qual banco tem mais saldo".',
    input,
    async execute(args, ctx): Promise<unknown> {
      const raw = await api.get<unknown>('/accounts/overview', {
        bearer: ctx.bearer,
        signal: ctx.signal,
        query: { asOf: args.asOf },
      });
      const parsed = accountsOverviewResponseSchema.safeParse(raw);
      if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
      return {
        empty: parsed.data.accounts.length === 0,
        accounts: parsed.data.accounts.map((a) => ({ ...a, name: sanitizeText(a.name) })),
      };
    },
  };
}
