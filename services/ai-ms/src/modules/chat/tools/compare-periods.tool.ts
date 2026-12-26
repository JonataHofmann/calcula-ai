import { z } from 'zod';
import { summaryResponseSchema, type SummaryResponse } from '@finance/contracts';
import { FinanceApiClient, FinanceApiError } from './finance-api.client';
import { fromCents, percentChange, toCents } from './money';
import { sanitizeText } from './sanitize';
import type { ChatTool } from './tool.types';
import { yearMonthSchema } from './year-month';

const period = z.object({
  from: yearMonthSchema.describe('Mês inicial, YYYY-MM'),
  to: yearMonthSchema.describe('Mês final (inclusive), YYYY-MM'),
});

const input = z.object({
  current: period.describe('Período mais recente (ex.: este mês)'),
  previous: period.describe('Período de comparação (ex.: mês anterior)'),
  groupBy: z.enum(['category', 'month', 'account', 'card']).default('category'),
  type: z.enum(['expense', 'income']).optional(),
});
export type ComparePeriodsInput = z.infer<typeof input>;

const TOP_GROUPS = 15;

function change(current: string, previous: string): { delta: string; percent: string | null } {
  const c = toCents(current);
  const p = toCents(previous);
  return { delta: fromCents(c - p), percent: percentChange(p, c) };
}

export function createComparePeriodsTool(api: FinanceApiClient): ChatTool<ComparePeriodsInput> {
  return {
    name: 'compare_periods',
    description:
      'Compara dois períodos (receitas, despesas, saldo e cada categoria/conta/cartão) com variação absoluta e percentual já calculadas. ' +
      'Use para "e no mês anterior?", "gastei mais ou menos que em outubro?", "o que mudou entre os períodos".',
    input,
    async execute(args, ctx): Promise<unknown> {
      const fetchPeriod = async (p: { from: string; to: string }): Promise<SummaryResponse> => {
        const raw = await api.get<unknown>('/transactions/summary', {
          bearer: ctx.bearer,
          signal: ctx.signal,
          query: { from: p.from, to: p.to, groupBy: args.groupBy, type: args.type, limit: 50 },
        });
        const parsed = summaryResponseSchema.safeParse(raw);
        if (!parsed.success) throw new FinanceApiError('DATA_UNAVAILABLE');
        return parsed.data;
      };
      const [cur, prev] = await Promise.all([fetchPeriod(args.current), fetchPeriod(args.previous)]);

      const isEmpty = (s: SummaryResponse): boolean =>
        s.groups.length === 0 && s.totals.income === '0.00' && s.totals.expense === '0.00';

      const result: Record<string, unknown> = {
        empty: isEmpty(cur) && isEmpty(prev),
        groupBy: args.groupBy,
        current: { period: cur.period, totals: cur.totals },
        previous: { period: prev.period, totals: prev.totals },
        change: {
          income: change(cur.totals.income, prev.totals.income),
          expense: change(cur.totals.expense, prev.totals.expense),
          net: change(cur.totals.net, prev.totals.net),
        },
        truncated: cur.truncated || prev.truncated,
      };

      if (args.groupBy === 'month') {
        // As chaves (meses) diferem entre os períodos: devolve as séries sem casar grupos.
        const slim = (s: SummaryResponse) => s.groups.map((g) => ({ label: sanitizeText(g.label), total: g.total }));
        result.series = { current: slim(cur), previous: slim(prev) };
        return result;
      }

      const byKey = new Map<string, { label: string; current: string; previous: string }>();
      for (const g of cur.groups) byKey.set(g.key, { label: sanitizeText(g.label), current: g.total, previous: '0.00' });
      for (const g of prev.groups) {
        const e = byKey.get(g.key);
        if (e) e.previous = g.total;
        else byKey.set(g.key, { label: sanitizeText(g.label), current: '0.00', previous: g.total });
      }
      result.groups = [...byKey.values()]
        .map((e) => ({ ...e, ...change(e.current, e.previous) }))
        .sort((a, b) => {
          const d = toCents(b.delta) < 0n ? -toCents(b.delta) : toCents(b.delta);
          const e = toCents(a.delta) < 0n ? -toCents(a.delta) : toCents(a.delta);
          return d > e ? 1 : d < e ? -1 : a.label.localeCompare(b.label);
        })
        .slice(0, TOP_GROUPS);
      return result;
    },
  };
}
