import { z } from 'zod';
import type { AuthenticatedUser } from '@finance/contracts';
import { done, FakeAIChatProvider, text, toolCall } from '../__testing__/fake-ai-provider';
import type { ActionsPort } from '../actions/chat-actions.service';
import { ToolRegistry } from '../tools/tool-registry';
import type { ChatTool, ChatWriteTool, ToolContext } from '../tools/tool.types';
import { AgentState, FinanceAgent, type AgentEvent } from './finance-agent';

const ctx: ToolContext = { user: { id: 'u1' } as AuthenticatedUser, bearer: 'jwt' };
const history = [{ role: 'user' as const, content: 'adiciona uma despesa de 10 reais' }];

const readTool: ChatTool = { name: 'list_categories', description: 'x', input: z.object({}), execute: async () => ({ categories: [] }) };
const prepare = jest.fn(async () => ({
  title: 'Criar despesa',
  fields: [{ label: 'Valor', value: 'R$ 10,00' }],
  request: { method: 'POST' as const, path: '/transactions', body: {}, successMessage: 'ok' },
}));
const writeTool: ChatWriteTool<{ description: string }> = {
  name: 'create_transaction',
  description: 'cria',
  input: z.object({ description: z.string().min(1) }),
  prepare,
};

function port(confirmBefore: boolean): ActionsPort & { submit: jest.Mock } {
  return {
    confirmBefore,
    submit: jest.fn(async () => ({
      view: {
        id: '00000000-0000-4000-8000-000000000001',
        kind: 'create_transaction' as const,
        status: (confirmBefore ? 'pending' : 'confirmed') as 'pending' | 'confirmed',
        title: 'Criar despesa',
        fields: [{ label: 'Valor', value: 'R$ 10,00' }],
        resultMessage: null,
        createdAt: new Date().toISOString(),
      },
      result: confirmBefore
        ? ({ ok: true, data: { status: 'awaiting_user_confirmation' } } as const)
        : ({ ok: true, data: { status: 'done' } } as const),
    })),
  };
}

async function run(provider: FakeAIChatProvider, actions?: ActionsPort | null) {
  const agent = new FinanceAgent(provider, new ToolRegistry([readTool, writeTool as unknown as ChatWriteTool]));
  const state = new AgentState();
  const events: AgentEvent[] = [];
  await agent.run({ history, ctx, model: 'm', actions }, state, (e) => events.push(e));
  return { state, events };
}

describe('FinanceAgent write actions', () => {
  beforeEach(() => prepare.mockClear());

  it('does not offer write tools (nor the actions prompt) when actions are off', async () => {
    const provider = new FakeAIChatProvider([[text('Não posso criar.'), done()]]);
    await run(provider, null);
    const call = provider.calls[0]!;
    expect(call.tools!.map((t) => t.name)).toEqual(['list_categories']);
    expect((call.messages[0] as { content: string }).content).toContain('## Somente leitura');
  });

  it('offers write tools and the actions prompt when actions are on', async () => {
    const provider = new FakeAIChatProvider([[text('ok'), done()]]);
    await run(provider, port(true));
    const call = provider.calls[0]!;
    expect(call.tools!.map((t) => t.name)).toEqual(['list_categories', 'create_transaction']);
    const system = (call.messages[0] as { content: string }).content;
    expect(system).toContain('## Ações (criar dados)');
    expect(system).toContain('PERGUNTE ao usuário');
    expect(system).not.toContain('## Somente leitura');
  });

  it('with confirmation: emits action_proposal, tells the model it is pending, executes nothing itself', async () => {
    const actions = port(true);
    const provider = new FakeAIChatProvider([
      [toolCall('create_transaction', { description: 'Café' }, 'w1'), done('tool_calls')],
      [text('Preparei a despesa, confirme no cartão.'), done()],
    ]);
    const { events, state } = await run(provider, actions);
    expect(events.map((e) => e.type)).toEqual(['tool_status', 'action_proposal', 'tool_status', 'text_delta']);
    expect(events.find((e) => e.type === 'action_proposal')).toMatchObject({ action: { status: 'pending' } });
    expect(actions.submit).toHaveBeenCalledTimes(1);
    const toolMsg = provider.calls[1]!.messages.at(-1) as { content: string };
    expect(JSON.parse(toolMsg.content)).toMatchObject({ ok: true, data: { status: 'awaiting_user_confirmation' } });
    expect(state.toolsUsed[0]).toMatchObject({ name: 'create_transaction', ok: true });
  });

  it('without confirmation prompt: tells the model to execute right away', async () => {
    const provider = new FakeAIChatProvider([[text('ok'), done()]]);
    await run(provider, port(false));
    const system = (provider.calls[0]!.messages[0] as { content: string }).content;
    expect(system).toContain('executada na hora');
    expect(system).not.toContain('A confirmação é obrigatória');
  });

  it('invalid args never reach prepare/submit; the model gets the validation error to ask the user', async () => {
    const actions = port(true);
    const provider = new FakeAIChatProvider([
      [toolCall('create_transaction', {}, 'w1'), done('tool_calls')],
      [text('Qual a descrição?'), done()],
    ]);
    const { events } = await run(provider, actions);
    expect(actions.submit).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(events.some((e) => e.type === 'action_proposal')).toBe(false);
    const toolMsg = provider.calls[1]!.messages.at(-1) as { content: string };
    expect(JSON.parse(toolMsg.content)).toMatchObject({ ok: false, code: 'VALIDATION' });
  });

  it('defense in depth: a write call without a port is rejected even if the model forces it', async () => {
    const provider = new FakeAIChatProvider([
      [toolCall('create_transaction', { description: 'Café' }, 'w1'), done('tool_calls')],
      [text('Não posso.'), done()],
    ]);
    await run(provider, null);
    expect(prepare).not.toHaveBeenCalled();
    const toolMsg = provider.calls[1]!.messages.at(-1) as { content: string };
    expect(JSON.parse(toolMsg.content)).toMatchObject({ ok: false, code: 'UNKNOWN_TOOL' });
  });

  it('the same action twice in one turn is proposed once', async () => {
    const actions = port(true);
    const provider = new FakeAIChatProvider([
      [toolCall('create_transaction', { description: 'Café' }, 'w1'), toolCall('create_transaction', { description: 'Café' }, 'w2'), done('tool_calls')],
      [text('ok'), done()],
    ]);
    await run(provider, actions);
    expect(actions.submit).toHaveBeenCalledTimes(1);
  });
});
