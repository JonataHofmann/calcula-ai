/* eslint-disable @typescript-eslint/no-explicit-any -- asserts sobre payloads dinâmicos de tools */
import type { AuthenticatedUser } from '@finance/contracts';
import { createSimulatePlanTool } from './simulate-plan.tool';
import { ToolRegistry } from './tool-registry';
import type { ToolContext } from './tool.types';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };
const registry = new ToolRegistry([createSimulatePlanTool()]);
const run = (args: unknown) => registry.run('simulate_plan', JSON.stringify(args), ctx);
const data = async (args: unknown) => ((await run(args)) as { ok: true; data: Record<string, any> }).data;

describe('simulate_plan (pure, cents-exact, no network)', () => {
  it('has no api dependency and does not expose userId', () => {
    const [spec] = registry.specs();
    expect(spec!.name).toBe('simulate_plan');
    expect(JSON.stringify(spec!.parameters).toLowerCase()).not.toContain('userid');
  });

  describe('savings goal', () => {
    it('monthly amount = ceil(goal / months) and the total covers the goal', async () => {
      const d = await data({ goalAmount: '10000.00', months: 3 });
      expect(d.kind).toBe('savings');
      expect(d.monthlyNeeded).toBe('3333.34');
      expect(d.totalAccumulated).toBe('10000.02');
    });

    it('is feasible when the monthly surplus covers it', async () => {
      const d = await data({ goalAmount: '6000.00', months: 6, monthlySurplus: '1500.00' });
      expect(d).toMatchObject({ monthlyNeeded: '1000.00', feasible: true, shortfall: '0.00', surplusSharePercent: '66.7' });
    });

    it('is infeasible with shortfall and alternatives when the surplus is too small', async () => {
      const d = await data({ goalAmount: '6000.00', months: 3, monthlySurplus: '1000.00' });
      expect(d).toMatchObject({ monthlyNeeded: '2000.00', feasible: false, shortfall: '1000.00', minMonthsAtSurplus: 6 });
    });

    it('reports no alternative when there is no positive surplus', async () => {
      const d = await data({ goalAmount: '600.00', months: 3, monthlySurplus: '0.00' });
      expect(d).toMatchObject({ feasible: false, minMonthsAtSurplus: null });
    });
  });

  describe('percentage reduction by category', () => {
    const baselineByCategory = [
      { name: 'Mercado', monthlyAmount: '2000.00' },
      { name: 'Lazer', monthlyAmount: '1000.00' },
      { name: 'Transporte', monthlyAmount: '1000.00' },
    ];

    it('cuts sum EXACTLY to the target and never exceed a category', async () => {
      const d = await data({ reductionPercent: 15, baselineByCategory });
      expect(d.kind).toBe('reduction');
      expect(d.baselineTotal).toBe('4000.00');
      expect(d.targetSavingsPerMonth).toBe('600.00');
      const cuts = d.cuts as Array<{ name: string; cut: string; newAmount: string }>;
      const total = cuts.reduce((acc, c) => acc + Math.round(Number(c.cut) * 100), 0);
      expect(total).toBe(60000);
      expect(d.totalCut).toBe('600.00');
      expect(cuts.find((c) => c.name === 'Mercado')!.cut).toBe('300.00');
      expect(d.feasible).toBe(true);
    });

    it('honors explicit category cuts and redistributes the rest ("e se eu cortar lazer pela metade?")', async () => {
      const d = await data({ reductionPercent: 15, baselineByCategory, categoryCuts: [{ name: 'Lazer', percent: 50 }] });
      const cuts = d.cuts as Array<{ name: string; cut: string }>;
      expect(cuts.find((c) => c.name === 'Lazer')!.cut).toBe('500.00');
      expect(d.totalCut).toBe('600.00');
      const rest = cuts.filter((c) => c.name !== 'Lazer').reduce((a, c) => a + Math.round(Number(c.cut) * 100), 0);
      expect(rest).toBe(10000); // 600 − 500
    });

    it('flags infeasible with `uncovered` when the remaining categories cannot absorb the target', async () => {
      const d = await data({
        reductionPercent: 100,
        baselineByCategory: [{ name: 'A', monthlyAmount: '100.00' }, { name: 'B', monthlyAmount: '100.00' }],
        categoryCuts: [{ name: 'A', percent: 10 }],
      });
      expect(d).toMatchObject({ targetSavingsPerMonth: '200.00', totalCut: '110.00', uncovered: '90.00', feasible: false });
      const e = await data({
        reductionPercent: 90,
        baselineByCategory: [{ name: 'A', monthlyAmount: '100.00' }],
        categoryCuts: [{ name: 'A', percent: 20 }],
      });
      expect(e).toMatchObject({ totalCut: '20.00', uncovered: '70.00', feasible: false });
    });

    it('warns about unknown category names in explicit cuts and ignores them', async () => {
      const d = await data({ reductionPercent: 10, baselineByCategory, categoryCuts: [{ name: 'Viagens', percent: 50 }] });
      expect(d.warnings).toEqual(['Categoria não encontrada na base: Viagens']);
      expect(d.totalCut).toBe('400.00');
    });

    it('rejects an empty baseline or percent out of range', async () => {
      expect(await run({ reductionPercent: 15, baselineByCategory: [] })).toMatchObject({ ok: false, code: 'VALIDATION' });
      expect(await run({ reductionPercent: 0, baselineByCategory })).toMatchObject({ ok: false, code: 'VALIDATION' });
      expect(await run({ reductionPercent: 101, baselineByCategory })).toMatchObject({ ok: false, code: 'VALIDATION' });
    });
  });

  it('requires either a savings goal (goalAmount + months) or a reduction (reductionPercent + baseline)', async () => {
    expect(await run({})).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await run({ goalAmount: '100.00' })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await run({ goalAmount: '100.00', months: 0 })).toMatchObject({ ok: false, code: 'VALIDATION' });
    expect(await run({ goalAmount: 'abc', months: 3 })).toMatchObject({ ok: false, code: 'VALIDATION' });
  });
});
