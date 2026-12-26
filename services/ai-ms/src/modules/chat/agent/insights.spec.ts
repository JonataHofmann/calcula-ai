import type { AuthenticatedUser } from '@finance/contracts';
import { done, FakeAIChatProvider, text, toolCall } from '../__testing__/fake-ai-provider';
import { buildSystemPrompt } from '../prompts/finance-agent.prompt';
import { buildChatTools } from '../tools';
import type { FinanceApiClient } from '../tools/finance-api.client';
import { ToolRegistry } from '../tools/tool-registry';
import { AgentState, FinanceAgent } from './finance-agent';

const user = { id: 'u1' } as AuthenticatedUser;
const summary = (from: string, income: string, expense: string, groups: Array<[string, string, string]>) => ({
  period: { from, to: from }, groupBy: 'category',
  totals: { income, expense, net: '0.00' },
  groups: groups.map(([key, label, total]) => ({ key, label, total, share: '25.0', count: 3 })), truncated: false,
});

function api(responses: Record<string, unknown>): FinanceApiClient {
  return { get: jest.fn(async (path: string) => responses[path]) } as unknown as FinanceApiClient;
}

describe('US2 — insights behavior (fake model, real tools)', () => {
  it('an insights request runs summary + comparison + forecast and the data reaches the model as tool results', async () => {
    const fake = api({
      '/transactions/summary': summary('2026-11', '8200.00', '6310.45', [['k1', 'Mercado', '1820.10']]),
      '/transactions/forecast': { months: ['2026-12'], rows: [], totals: [] },
    });
    const provider = new FakeAIChatProvider([
      [
        toolCall('get_spending_summary', { from: '2026-09', to: '2026-11' }, 'c1'),
        toolCall('compare_periods', { current: { from: '2026-11', to: '2026-11' }, previous: { from: '2026-10', to: '2026-10' } }, 'c2'),
        toolCall('get_forecast', { from: '2026-12', months: 3 }, 'c3'),
        done('tool_calls'),
      ],
      [text('Seu maior gasto é Mercado (R$ 1.820,10). Dica: …'), done()],
    ]);
    const agent = new FinanceAgent(provider, new ToolRegistry(buildChatTools(fake)));
    const state = new AgentState();
    await agent.run({ history: [{ role: 'user', content: 'me dê insights dos últimos 3 meses' }], ctx: { user, bearer: 'jwt' }, model: 'm' }, state, () => undefined);

    expect(state.toolsUsed.map((t) => t.name)).toEqual(['get_spending_summary', 'compare_periods', 'get_forecast']);
    expect(state.toolsUsed.every((t) => t.ok)).toBe(true);
    const toolMsgs = provider.calls[1]!.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse((m as { content: string }).content));
    expect(toolMsgs.map((m) => m.tool)).toEqual(['get_spending_summary', 'compare_periods', 'get_forecast']);
    expect(toolMsgs[0].data.totals.expense).toBe('6310.45');
  });

  it('system prompt instructs to admit insufficient history instead of inventing conclusions', () => {
    const p = buildSystemPrompt();
    expect(p).toMatch(/dados são insuficientes para uma conclusão confiável/);
    expect(p).toMatch(/Cada dica DEVE citar o dado concreto/);
  });

  it('empty data reaches the model as `empty:true` so it can orient the user (US1.4/US2.4)', async () => {
    const fake = api({ '/transactions/summary': summary('2026-11', '0.00', '0.00', []) });
    const provider = new FakeAIChatProvider([
      [toolCall('get_spending_summary', { from: '2026-11', to: '2026-11' }), done('tool_calls')],
      [text('Ainda não há dados.'), done()],
    ]);
    const agent = new FinanceAgent(provider, new ToolRegistry(buildChatTools(fake)));
    await agent.run({ history: [{ role: 'user', content: 'como foram meus gastos?' }], ctx: { user, bearer: 'jwt' }, model: 'm' }, new AgentState(), () => undefined);
    const toolMsg = provider.calls[1]!.messages.find((m) => m.role === 'tool') as { content: string };
    expect(JSON.parse(toolMsg.content).data.empty).toBe(true);
  });
});
