/* eslint-disable @typescript-eslint/no-explicit-any -- asserts sobre payloads dinâmicos de tools */
import type { AuthenticatedUser } from '@finance/contracts';
import type { FinanceApiClient } from './finance-api.client';
import { createGetForecastTool } from './get-forecast.tool';
import { ToolRegistry } from './tool-registry';
import type { ToolContext } from './tool.types';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };
const uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const row = (key: string, description: string, recurrence: 'installment' | 'fixed' | 'estimate', type: 'expense' | 'income', amounts: Array<string | null>, extra: Record<string, unknown> = {}) => ({
  key, description, recurrence, type, installmentCount: recurrence === 'installment' ? 10 : null,
  originKind: 'card', originId: uuid, originName: 'Nubank',
  cells: amounts.map((amount, i) => ({ month: `2027-0${i + 1}`, amount })),
  ...extra,
});

const forecast = {
  months: ['2027-01', '2027-02'],
  rows: [
    row('a', 'Notebook\u202E', 'installment', 'expense', ['300.00', '300.00']),
    row('b', 'Aluguel', 'fixed', 'expense', ['2000.00', '2000.00']),
    row('c', 'Média mercado', 'estimate', 'expense', ['1000.00', null]),
    row('d', 'Salário', 'fixed', 'income', ['6000.00', '6000.00'], { originKind: 'account', originName: 'Itaú' }),
  ],
  totals: [{ month: '2027-01', amount: '-2700.00' }, { month: '2027-02', amount: '-3700.00' }],
};

const reg = (get: jest.Mock) => new ToolRegistry([createGetForecastTool({ get } as unknown as FinanceApiClient)]);
const run = (r: ToolRegistry, a: unknown = { from: '2027-01', months: 3 }) => r.run('get_forecast', JSON.stringify(a), ctx);

describe('get_forecast', () => {
  it('sums commitments per month and computes commitmentShare in code (decimal-safe)', async () => {
    const get = jest.fn().mockResolvedValue(forecast);
    const d = ((await run(reg(get))) as { data: any }).data;
    expect(get).toHaveBeenCalledWith('/transactions/forecast', expect.objectContaining({ bearer: 'jwt', query: { from: '2027-01', months: 3 } }));
    expect(d.byMonth[0]).toEqual({ month: '2027-01', income: '6000.00', installments: '300.00', fixed: '2000.00', estimate: '1000.00', commitments: '2300.00', commitmentShare: '38.3' });
    expect(d.byMonth[1]).toMatchObject({ month: '2027-02', commitments: '2300.00', estimate: '0.00' });
    expect(d.window).toMatchObject({ income: '12000.00', commitments: '4600.00', commitmentShare: '38.3' });
  });

  it('returns commitmentShare null when there is no income in the window', async () => {
    const noIncome = { ...forecast, rows: forecast.rows.filter((r) => r.type === 'expense') };
    const d = ((await run(reg(jest.fn().mockResolvedValue(noIncome)))) as { data: any }).data;
    expect(d.window.commitmentShare).toBeNull();
    expect(d.byMonth[0].commitmentShare).toBeNull();
  });

  it('lists top commitments (installments and fixed expenses) with sanitized text and no estimates', async () => {
    const d = ((await run(reg(jest.fn().mockResolvedValue(forecast)))) as { data: any }).data;
    expect(d.topCommitments.map((c: any) => c.description)).toEqual(['Aluguel', 'Notebook']);
    expect(d.topCommitments[0]).toMatchObject({ recurrence: 'fixed', total: '4000.00', origin: 'Nubank' });
    expect(d.topCommitments[1]).toMatchObject({ recurrence: 'installment', installmentCount: 10 });
  });

  it('only accepts months in {1,3,6,12} and YYYY-MM', async () => {
    const r = reg(jest.fn().mockResolvedValue(forecast));
    expect(await run(r, { from: '2027-01', months: 5 })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await run(r, { from: 'jan', months: 3 })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('defaults `from` to the current month and flags empty forecasts', async () => {
    const get = jest.fn().mockResolvedValue({ months: ['2027-01'], rows: [], totals: [] });
    const d = ((await run(reg(get), { months: 1 })) as { data: any }).data;
    expect(get.mock.calls[0]![1].query.from).toMatch(/^\d{4}-\d{2}$/);
    expect(d.empty).toBe(true);
  });

  it('treats a malformed payload as DATA_UNAVAILABLE', async () => {
    expect(await run(reg(jest.fn().mockResolvedValue({ nope: 1 })))).toMatchObject({ ok: false, code: 'DATA_UNAVAILABLE' });
  });
});
