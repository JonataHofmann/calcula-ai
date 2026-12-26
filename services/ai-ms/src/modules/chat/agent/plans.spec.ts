import type { AuthenticatedUser } from '@finance/contracts';
import { done, FakeAIChatProvider, text, toolCall } from '../__testing__/fake-ai-provider';
import { buildSystemPrompt } from '../prompts/finance-agent.prompt';
import { buildChatTools } from '../tools';
import type { FinanceApiClient } from '../tools/finance-api.client';
import { ToolRegistry } from '../tools/tool-registry';
import { AgentState, FinanceAgent } from './finance-agent';

const user = { id: 'u1' } as AuthenticatedUser;
const fakeApi = {
  get: jest.fn(async () => ({
    period: { from: '2026-11', to: '2026-11' }, groupBy: 'category',
    totals: { income: '8000.00', expense: '4000.00', net: '4000.00' },
    groups: [{ key: 'a', label: 'Mercado', total: '2000.00', share: '50.0', count: 9 }, { key: 'b', label: 'Lazer', total: '1000.00', share: '25.0', count: 4 }, { key: 'c', label: 'Transporte', total: '1000.00', share: '25.0', count: 6 }],
    truncated: false,
  })),
} as unknown as FinanceApiClient;

const baseline = [{ name: 'Mercado', monthlyAmount: '2000.00' }, { name: 'Lazer', monthlyAmount: '1000.00' }, { name: 'Transporte', monthlyAmount: '1000.00' }];

describe('US3 — plan behavior (fake model, real tools)', () => {
  it('a plan request runs summary → simulate_plan, and the exact numbers reach the model as tool data', async () => {
    const provider = new FakeAIChatProvider([
      [toolCall('get_spending_summary', { from: '2026-11', to: '2026-11' }, 'c1'), done('tool_calls')],
      [toolCall('simulate_plan', { reductionPercent: 15, baselineByCategory: baseline }, 'c2'), done('tool_calls')],
      [text('Plano: corte R$ 600,00/mês …'), done()],
    ]);
    const agent = new FinanceAgent(provider, new ToolRegistry(buildChatTools(fakeApi)));
    const state = new AgentState();
    await agent.run({ history: [{ role: 'user', content: 'monte um plano para reduzir 15% dos gastos' }], ctx: { user, bearer: 'jwt' }, model: 'm' }, state, () => undefined);
    expect(state.toolsUsed.map((t) => t.name)).toEqual(['get_spending_summary', 'simulate_plan']);
    const last = provider.calls[2]!.messages.at(-1) as { content: string };
    const sim = JSON.parse(last.content);
    expect(sim).toMatchObject({ tool: 'simulate_plan', ok: true, data: { kind: 'reduction', targetSavingsPerMonth: '600.00', totalCut: '600.00', feasible: true } });
  });

  it('an adjustment in the same conversation calls simulate_plan again (no mental math)', async () => {
    const provider = new FakeAIChatProvider([
      [toolCall('simulate_plan', { reductionPercent: 15, baselineByCategory: baseline, categoryCuts: [{ name: 'Lazer', percent: 50 }] }), done('tool_calls')],
      [text('Com lazer pela metade …'), done()],
    ]);
    const agent = new FinanceAgent(provider, new ToolRegistry(buildChatTools(fakeApi)));
    const state = new AgentState();
    await agent.run({
      history: [
        { role: 'user', content: 'monte um plano para reduzir 15%' },
        { role: 'assistant', content: 'Plano anterior …' },
        { role: 'user', content: 'e se eu cortar lazer pela metade?' },
      ],
      ctx: { user, bearer: 'jwt' }, model: 'm',
    }, state, () => undefined);
    expect(state.toolsUsed.map((t) => t.name)).toEqual(['simulate_plan']);
    const tool = JSON.parse((provider.calls[1]!.messages.at(-1) as { content: string }).content);
    expect(tool.data.cuts.find((c: { name: string }) => c.name === 'Lazer').cut).toBe('500.00');
  });

  it('an infeasible goal comes back as feasible:false with alternatives, never as a silent success', async () => {
    const provider = new FakeAIChatProvider([
      [toolCall('simulate_plan', { goalAmount: '12000.00', months: 3, monthlySurplus: '1000.00' }), done('tool_calls')],
      [text('Inviável em 3 meses; em 12 meses …'), done()],
    ]);
    const agent = new FinanceAgent(provider, new ToolRegistry(buildChatTools(fakeApi)));
    await agent.run({ history: [{ role: 'user', content: 'quero juntar 12 mil em 3 meses' }], ctx: { user, bearer: 'jwt' }, model: 'm' }, new AgentState(), () => undefined);
    const sim = JSON.parse((provider.calls[1]!.messages.at(-1) as { content: string }).content);
    expect(sim.data).toMatchObject({ feasible: false, monthlyNeeded: '4000.00', shortfall: '3000.00', minMonthsAtSurplus: 12 });
  });

  it('the system prompt makes simulate_plan mandatory and asks for premises, viability and alternatives', () => {
    const p = buildSystemPrompt();
    expect(p).toMatch(/use SEMPRE a ferramenta de simulação/);
    expect(p).toMatch(/viabilidade e alternativas/);
    expect(p).toMatch(/Declare as premissas/);
  });
});
