import { z } from 'zod';
import { forecastResponseSchema, type ForecastRow } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { fromCents, percentOf, toCents } from './money';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';
import { currentYearMonth, yearMonthSchema } from './year-month';

const input = z.object({
  from: yearMonthSchema.optional().describe('Primeiro mês da projeção, YYYY-MM (padrão: mês corrente)'),
  months: z
    .union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)])
    .default(3)
    .describe('Quantidade de meses à frente: 1, 3, 6 ou 12'),
});
export type GetForecastInput = z.infer<typeof input>;

const TOP = 10;

const cellCents = (row: ForecastRow, i: number): bigint => {
  const amount = row.cells[i]?.amount;
  return amount ? toCents(amount) : 0n;
};

export function createGetForecastTool(api: FinanceApiClient): ChatTool<GetForecastInput> {
  return {
    name: 'get_forecast',
    description:
      'Projeção dos próximos meses: parcelas em aberto, despesas fixas, estimativas e receitas previstas, com o quanto da receita já está comprometido (parcelas + fixas). ' +
      'Use para "quanto já comprometi com parcelas", "como vão ficar os próximos meses", planejamento.',
    input,
    async execute(args, ctx): Promise<unknown> {
      const from = args.from ?? currentYearMonth();
      const raw = await api.get<unknown>('/transactions/forecast', {
        bearer: ctx.bearer,
        signal: ctx.signal,
        query: { from, months: args.months },
      });
      const parsed = forecastResponseSchema.safeParse(raw);
      if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
      const { months, rows, totals } = parsed.data;

      const sum = (pick: (r: ForecastRow) => boolean, i: number): bigint =>
        rows.filter(pick).reduce((acc, r) => acc + cellCents(r, i), 0n);
      const isIncome = (r: ForecastRow): boolean => r.type === 'income';
      const isExpense = (kind: ForecastRow['recurrence']) => (r: ForecastRow): boolean =>
        r.type === 'expense' && r.recurrence === kind;

      let wIncome = 0n;
      let wCommit = 0n;
      const byMonth = months.map((month, i) => {
        const income = sum(isIncome, i);
        const installments = sum(isExpense('installment'), i);
        const fixed = sum(isExpense('fixed'), i);
        const estimate = sum(isExpense('estimate'), i);
        const commitments = installments + fixed;
        wIncome += income;
        wCommit += commitments;
        return {
          month,
          income: fromCents(income),
          installments: fromCents(installments),
          fixed: fromCents(fixed),
          estimate: fromCents(estimate),
          commitments: fromCents(commitments),
          commitmentShare: percentOf(commitments, income),
        };
      });

      const topCommitments = rows
        .filter((r) => r.type === 'expense' && (r.recurrence === 'installment' || r.recurrence === 'fixed'))
        .map((r) => ({
          description: sanitizeText(r.description),
          recurrence: r.recurrence,
          installmentCount: r.installmentCount,
          origin: r.originName ? sanitizeText(r.originName) : null,
          cents: r.cells.reduce((acc, c) => acc + (c.amount ? toCents(c.amount) : 0n), 0n),
        }))
        .sort((a, b) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : a.description.localeCompare(b.description)))
        .slice(0, TOP)
        .map(({ cents, ...rest }) => ({ ...rest, total: fromCents(cents) }));

      return {
        empty: rows.length === 0,
        period: { from: months[0] ?? from, months: args.months },
        byMonth,
        window: {
          income: fromCents(wIncome),
          commitments: fromCents(wCommit),
          commitmentShare: percentOf(wCommit, wIncome),
        },
        projectedNetByMonth: totals,
        topCommitments,
      };
    },
  };
}
