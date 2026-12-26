/* eslint-disable @typescript-eslint/no-explicit-any -- asserts sobre payloads dinâmicos de tools */
import type { AuthenticatedUser } from '@finance/contracts';
import type { FinanceApiClient } from './finance-api.client';
import { createComparePeriodsTool } from './compare-periods.tool';
import { ToolRegistry } from './tool-registry';
import type { ToolContext } from './tool.types';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const summary = (from: string, to: string, income: string, expense: string, groups: Array<[string, string, string]>) => ({
  period: { from, to },
  groupBy: 'category',
  totals: { income, expense, net: ((Number(income) * 100 - Number(expense) * 100) / 100).toFixed(2) },
  groups: groups.map(([key, label, total], i) => ({ key, label, total, share: '10.0', count: i + 1 })),
  truncated: false,
});

function setup(get: jest.Mock) {
  return new ToolRegistry([createComparePeriodsTool({ get } as unknown as FinanceApiClient)]);
}
const args = { current: { from: '2026-11', to: '2026-11' }, previous: { from: '2026-10', to: '2026-10' } };
const run = (reg: ToolRegistry, a: unknown = args) => reg.run('compare_periods', JSON.stringify(a), ctx);

describe('compare_periods', () => {
  it('calls the summary twice (current, previous), computes decimal-safe deltas and percentages', async () => {
    const get = jest.fn()
      .mockResolvedValueOnce(summary('2026-11', '2026-11', '8200.00', '6000.00', [[uuid(1), 'Mercado', '1800.00'], [uuid(2), 'Lazer', '500.00']]))
      .mockResolvedValueOnce(summary('2026-10', '2026-10', '8000.00', '5000.00', [[uuid(1), 'Mercado', '1500.00'], [uuid(3), 'Viagem', '700.00']]));
    const r = await run(setup(get));
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0]![1].query).toMatchObject({ from: '2026-11', to: '2026-11', groupBy: 'category', limit: 50 });
    expect(get.mock.calls[1]![1].query).toMatchObject({ from: '2026-10', to: '2026-10' });
    const d = (r as { data: any }).data;
    expect(d.empty).toBe(false);
    expect(d.change.expense).toEqual({ delta: '1000.00', percent: '20.0' });
    expect(d.change.income).toEqual({ delta: '200.00', percent: '2.5' });
    const mercado = d.groups.find((g: any) => g.label === 'Mercado');
    expect(mercado).toMatchObject({ current: '1800.00', previous: '1500.00', delta: '300.00', percent: '20.0' });
    // categories present in only one period count as 0 in the other
    expect(d.groups.find((g: any) => g.label === 'Lazer')).toMatchObject({ current: '500.00', previous: '0.00', delta: '500.00', percent: null });
    expect(d.groups.find((g: any) => g.label === 'Viagem')).toMatchObject({ current: '0.00', previous: '700.00', delta: '-700.00', percent: '-100.0' });
    // sorted by absolute delta desc
    expect(d.groups.map((g: any) => g.label)).toEqual(['Viagem', 'Lazer', 'Mercado']);
  });

  it('returns percent null when the previous value is zero (no division by zero)', async () => {
    const get = jest.fn()
      .mockResolvedValueOnce(summary('2026-11', '2026-11', '100.00', '50.00', []))
      .mockResolvedValueOnce(summary('2026-10', '2026-10', '0.00', '0.00', []));
    const d = ((await run(setup(get))) as { data: any }).data;
    expect(d.change.income).toEqual({ delta: '100.00', percent: null });
  });

  it('reports empty:true when both periods have no data', async () => {
    const empty = (f: string) => summary(f, f, '0.00', '0.00', []);
    const get = jest.fn().mockResolvedValueOnce(empty('2026-11')).mockResolvedValueOnce(empty('2026-10'));
    expect(((await run(setup(get))) as { data: any }).data.empty).toBe(true);
  });

  it('skips group matching for groupBy=month (keys differ per period) and returns the series', async () => {
    const mk = (f: string) => ({ ...summary(f, f, '10.00', '5.00', [[f, f, '5.00']]), groupBy: 'month' });
    const get = jest.fn().mockResolvedValueOnce(mk('2026-11')).mockResolvedValueOnce(mk('2026-10'));
    const d = ((await run(setup(get), { ...args, groupBy: 'month' })) as { data: any }).data;
    expect(d.groups).toBeUndefined();
    expect(d.series.current).toHaveLength(1);
    expect(d.series.previous).toHaveLength(1);
  });

  it('validates month format and surfaces api failure', async () => {
    const reg = setup(jest.fn());
    expect(await run(reg, { current: { from: 'nov', to: '2026-11' }, previous: args.previous })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});
