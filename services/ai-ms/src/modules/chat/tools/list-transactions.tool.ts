import { z } from 'zod';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';
import { monthEndIso, monthStartIso, yearMonthSchema } from './year-month';

/** Teto de linhas devolvidas ao modelo (R5/R8). */
export const LIST_TRANSACTIONS_MAX = 50;

const input = z.object({
  from: yearMonthSchema.describe('Mês inicial, YYYY-MM'),
  to: yearMonthSchema.describe('Mês final (inclusive), YYYY-MM'),
  search: z.string().trim().min(1).max(80).optional().describe('Texto na descrição'),
  type: z.enum(['expense', 'income']).optional(),
  recurrence: z.enum(['single', 'fixed', 'installment']).optional().describe('Filtra por recorrência: fixa (assinaturas/contas fixas), parcelada ou avulsa'),
  categoryId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  creditCardId: z.string().uuid().optional(),
  sort: z.enum(['dueDate', 'amount', 'description']).default('dueDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
  limit: z.number().int().min(1).max(LIST_TRANSACTIONS_MAX).default(20),
});
export type ListTransactionsInput = z.infer<typeof input>;

interface ApiTransaction {
  description: string;
  dueDate: string;
  purchaseDate: string | null;
  amount: string;
  type: 'expense' | 'income';
  status: 'pending' | 'paid';
  recurrence: 'single' | 'fixed' | 'installment';
  installmentNumber: number | null;
  installmentCount: number | null;
  categoryId: string;
  accountId: string | null;
  creditCardId: string | null;
}

export function createListTransactionsTool(api: FinanceApiClient): ChatTool<ListTransactionsInput> {
  return {
    name: 'list_transactions',
    description:
      'Lista lançamentos específicos de um período (máximo 50), com filtros e ordenação. ' +
      'Use para "quais foram meus maiores gastos", "procure compras no Mercado Livre". Para totais use get_spending_summary.',
    input,
    async execute(args, ctx): Promise<unknown> {
      const rows = await api.get<ApiTransaction[]>('/transactions', {
        bearer: ctx.bearer,
        signal: ctx.signal,
        query: {
          dueFrom: monthStartIso(args.from),
          dueTo: monthEndIso(args.to),
          search: args.search,
          type: args.type,
          recurrence: args.recurrence,
          categoryId: args.categoryId,
          accountId: args.accountId,
          creditCardId: args.creditCardId,
          sort: args.sort,
          order: args.order,
        },
      });
      if (!Array.isArray(rows)) throw new FinanceApiError('DATA_UNAVAILABLE');
      const page = rows.slice(0, args.limit);
      return {
        empty: rows.length === 0,
        period: { from: args.from, to: args.to },
        count: page.length,
        totalMatches: rows.length,
        truncated: rows.length > page.length,
        transactions: page.map((t) => ({
          description: sanitizeText(t.description),
          dueDate: t.dueDate.slice(0, 10),
          purchaseDate: t.purchaseDate ? t.purchaseDate.slice(0, 10) : null,
          amount: t.amount,
          type: t.type,
          status: t.status,
          recurrence: t.recurrence,
          installment: t.installmentCount ? `${t.installmentNumber ?? '?'}/${t.installmentCount}` : null,
          categoryId: t.categoryId,
          origin: t.creditCardId ? 'card' : t.accountId ? 'account' : null,
        })),
      };
    },
  };
}
