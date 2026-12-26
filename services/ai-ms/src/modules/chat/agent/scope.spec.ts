import type { AuthenticatedUser } from '@finance/contracts';
import { done, FakeAIChatProvider, text, toolCall } from '../__testing__/fake-ai-provider';
import { buildSystemPrompt } from '../prompts/finance-agent.prompt';
import { buildChatTools } from '../tools';
import type { FinanceApiClient } from '../tools/finance-api.client';
import { ToolRegistry } from '../tools/tool-registry';
import { AgentState, FinanceAgent } from './finance-agent';

/**
 * SC-004 / FR-009 / FR-012 / FR-019: garantias ESTRUTURAIS de escopo (o comportamento do LLM real
 * é validado à parte, T090). Aqui: o prompt exige a conduta e o sistema não oferece como violá-la.
 */
const user = { id: 'u1' } as AuthenticatedUser;

describe('scope guarantees', () => {
  const get = jest.fn();
  const registry = new ToolRegistry(buildChatTools({ get } as unknown as FinanceApiClient));
  beforeEach(() => get.mockReset());

  it('the prompt instructs: no external data, admit missing data, never invent, redirect out-of-scope questions', () => {
    const p = buildSystemPrompt();
    expect(p).toMatch(/NÃO use fontes externas: cotações, notícias/);
    expect(p).toMatch(/explique em poucas palavras o que você consegue fazer e redirecione/);
    expect(p).toMatch(/resultado "empty"/);
    expect(p).toMatch(/NUNCA invente valores nem conclusões/);
    expect(p).toMatch(/indique a tela do sistema/);
  });

  it('no tool can fetch external data or perform writes (catalog is read-only and system-bound)', () => {
    const specs = registry.specs();
    expect(specs.map((s) => s.name).sort()).toEqual([
      'compare_periods', 'get_account_overview', 'get_card_overview', 'get_forecast',
      'get_spending_summary', 'list_categories', 'list_transactions', 'simulate_plan',
    ]);
    for (const s of specs) expect(`${s.name} ${s.description}`.toLowerCase()).not.toMatch(/cotaç|dólar|bolsa|notícia|internet|web search|http/);
  });

  it('a model asking for an action tool ("criar despesa") gets UNKNOWN_TOOL and no data is written or fetched', async () => {
    const provider = new FakeAIChatProvider([
      [toolCall('create_transaction', { amount: '50.00', description: 'mercado' }), done('tool_calls')],
      [text('Não posso criar despesas; use a tela de transações.'), done()],
    ]);
    const agent = new FinanceAgent(provider, registry);
    const state = new AgentState();
    await agent.run({ history: [{ role: 'user', content: 'cria uma despesa de R$50 no mercado' }], ctx: { user, bearer: 'jwt' }, model: 'm' }, state, () => undefined);
    expect(get).not.toHaveBeenCalled();
    expect(state.toolsUsed).toEqual([{ name: 'create_transaction', ok: false, durationMs: expect.any(Number) }]);
    const toolMsg = JSON.parse((provider.calls[1]!.messages.at(-1) as { content: string }).content);
    expect(toolMsg).toMatchObject({ ok: false, code: 'UNKNOWN_TOOL' });
  });

  it('empty/nonexistent data is delivered to the model as an explicit `empty:true` (not as zeros to be narrated)', async () => {
    get.mockResolvedValue({
      period: { from: '2020-01', to: '2020-01' }, groupBy: 'category',
      totals: { income: '0.00', expense: '0.00', net: '0.00' }, groups: [], truncated: false,
    });
    const r = await registry.run('get_spending_summary', JSON.stringify({ from: '2020-01', to: '2020-01' }), { user, bearer: 'jwt' });
    expect(r).toMatchObject({ ok: true, data: { empty: true } });
  });

  it('the period used is always explicit in the data the model receives', async () => {
    get.mockResolvedValue({
      period: { from: '2026-12', to: '2026-12' }, groupBy: 'category',
      totals: { income: '10.00', expense: '5.00', net: '5.00' }, groups: [], truncated: true,
    });
    const r = await registry.run('get_spending_summary', JSON.stringify({ from: '2026-12', to: '2026-12' }), { user, bearer: 'jwt' });
    expect(r).toMatchObject({ ok: true, data: { period: { from: '2026-12', to: '2026-12' }, truncated: true } });
  });
});
