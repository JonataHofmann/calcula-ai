import { HttpException, Logger, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { Repository } from 'typeorm';
import type { AuthenticatedUser, ChatStreamEvent } from '@finance/contracts';
import { AIProviderError } from '../../common/ai-provider';
import type { ConversationEntity } from '../../database/entities/conversation.entity';
import type { MessageEntity } from '../../database/entities/message.entity';
import { FinanceAgent } from './agent/finance-agent';
import { ChatService } from './chat.service';
import { ConversationsService } from './conversations/conversations.service';
import { InMemoryRepo } from './__testing__/in-memory-repos';
import { done, FakeAIChatProvider, text, toolCall, type ScriptStep } from './__testing__/fake-ai-provider';
import { RateLimitService } from './rate-limit/rate-limit.service';
import { FinanceApiError } from './tools/finance-api.client';
import { ToolRegistry } from './tools/tool-registry';
import type { ChatTool } from './tools/tool.types';

const u1 = { id: 'u1' } as AuthenticatedUser;
const u2 = { id: 'u2' } as AuthenticatedUser;
const cm = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup(script: ScriptStep[], opts: { toolExec?: ChatTool['execute']; rateMax?: number; delay?: number } = {}) {
  const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
  const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
  convs.onDelete = (removed) => {
    msgs.rows = msgs.rows.filter((m) => !removed.some((c) => c.id === m.conversationId));
  };
  const conversations = new ConversationsService(convs as unknown as Repository<ConversationEntity>, msgs as unknown as Repository<MessageEntity>);
  const tool: ChatTool = {
    name: 'get_spending_summary',
    description: 'x',
    input: z.object({ from: z.string() }),
    execute: opts.toolExec ?? (async () => ({ total: '6310.45' })),
  };
  const provider = new FakeAIChatProvider(script, { eventDelayMs: opts.delay });
  const agent = new FinanceAgent(provider, new ToolRegistry([tool]));
  const rateLimit = new RateLimitService({ max: opts.rateMax ?? 100, windowSec: 60 });
  const service = new ChatService(conversations, rateLimit, agent);
  return { service, conversations, msgs, provider, rateLimit };
}

async function turn(service: ChatService, user: AuthenticatedUser, conversationId: string, n: number, content = 'quanto gastei em novembro?', signal = new AbortController().signal) {
  const prepared = await service.prepareTurn(user, conversationId, { content, clientMessageId: cm(n) });
  const events: ChatStreamEvent[] = [];
  await service.executeTurn(prepared, user, 'user-jwt', signal, (e) => events.push(e));
  return events;
}

describe('ChatService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('streams message_start → tool_status → text_delta → message_end and persists both messages', async () => {
    const { service, msgs } = setup([
      [toolCall('get_spending_summary', { from: '2026-11' }), done('tool_calls')],
      [text('Você gastou R$ 6.310,45.'), done()],
    ]);
    const conv = await service.createConversation(u1);
    const events = await turn(service, u1, conv.id, 1);

    expect(events.map((e) => e.type)).toEqual(['message_start', 'tool_status', 'tool_status', 'text_delta', 'message_end']);
    expect(events[0]).toMatchObject({ type: 'message_start', conversationId: conv.id, duplicate: false });
    expect(events[4]).toMatchObject({ type: 'message_end', status: 'complete', titleUpdate: 'quanto gastei em novembro?' });

    expect(msgs.rows.map((r) => r.role)).toEqual(['user', 'assistant']);
    const assistant = msgs.rows[1]!;
    expect(assistant).toMatchObject({ status: 'complete', content: 'Você gastou R$ 6.310,45.', errorCode: null });
    expect(assistant.id).toBe((events[0] as { assistantMessageId: string }).assistantMessageId);
    // só nome/ok/duração — nunca args nem resultados
    expect(JSON.stringify(assistant.toolsUsed)).not.toContain('2026-11');
    expect(JSON.stringify(assistant.toolsUsed)).not.toContain('6310');
    expect(assistant.toolsUsed).toEqual([{ name: 'get_spending_summary', ok: true, durationMs: expect.any(Number) }]);
  });

  it('answers 404 for a conversation of another user (no existence leak) and does not take the lock', async () => {
    const { service, rateLimit } = setup([]);
    const conv = await service.createConversation(u1);
    await expect(service.prepareTurn(u2, conv.id, { content: 'oi', clientMessageId: cm(1) })).rejects.toBeInstanceOf(NotFoundException);
    expect(rateLimit.acquireTurn('u2').ok).toBe(true);
    await expect(service.getConversation(u2, conv.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 429 with retryAfterSeconds when the user exceeds the limit', async () => {
    const { service } = setup([[text('a'), done()], [text('b'), done()]], { rateMax: 1 });
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1);
    const err = await service.prepareTurn(u1, conv.id, { content: 'de novo', clientMessageId: cm(2) }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.getResponse()).toMatchObject({ code: 'RATE_LIMITED', retryAfterSeconds: expect.any(Number) });
  });

  it('answers 409 while another turn is in progress and releases the lock afterwards', async () => {
    const { service } = setup([[text('a'), done()], [text('b'), done()]]);
    const conv = await service.createConversation(u1);
    const prepared = await service.prepareTurn(u1, conv.id, { content: 'um', clientMessageId: cm(1) });
    const err = await service.prepareTurn(u1, conv.id, { content: 'dois', clientMessageId: cm(2) }).catch((e) => e);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({ code: 'TURN_IN_PROGRESS' });
    await service.executeTurn(prepared, u1, 'jwt', new AbortController().signal, () => undefined);
    await expect(service.prepareTurn(u1, conv.id, { content: 'dois', clientMessageId: cm(2) })).resolves.toBeDefined();
  });

  it('replays a complete answer for a duplicate clientMessageId without calling the model again', async () => {
    const { service, provider, msgs } = setup([[text('Olá!'), done()]]);
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1, 'oi');
    const events = await turn(service, u1, conv.id, 1, 'oi');
    expect(events.map((e) => e.type)).toEqual(['message_start', 'text_delta', 'message_end']);
    expect(events[0]).toMatchObject({ duplicate: true });
    expect(events[1]).toEqual({ type: 'text_delta', delta: 'Olá!' });
    expect(provider.calls).toHaveLength(1);
    expect(msgs.rows).toHaveLength(2);
  });

  it('on model failure: emits error, keeps the user message, saves a failed answer; retry with the same clientMessageId regenerates with the same assistant id', async () => {
    const { service, msgs } = setup([new AIProviderError('MODEL_UNAVAILABLE', 'down'), [text('Agora foi.'), done()]]);
    const conv = await service.createConversation(u1);
    const first = await turn(service, u1, conv.id, 1, 'oi');
    expect(first.map((e) => e.type)).toEqual(['message_start', 'error']);
    expect(first[1]).toMatchObject({ type: 'error', code: 'MODEL_UNAVAILABLE', message: expect.stringContaining('indisponível') });
    expect(msgs.rows.map((r) => [r.role, r.status])).toEqual([['user', 'complete'], ['assistant', 'failed']]);
    expect(msgs.rows[1]!.errorCode).toBe('MODEL_UNAVAILABLE');
    const failedId = msgs.rows[1]!.id;

    const retry = await turn(service, u1, conv.id, 1, 'oi');
    expect(retry[0]).toMatchObject({ type: 'message_start', duplicate: true, assistantMessageId: failedId });
    expect(retry.at(-1)).toMatchObject({ type: 'message_end', status: 'complete' });
    expect(msgs.rows.map((r) => r.role)).toEqual(['user', 'assistant']);
    expect(msgs.rows[1]).toMatchObject({ id: failedId, status: 'complete', content: 'Agora foi.' });
  });

  it('on client abort: saves the partial text as interrupted and emits message_end(interrupted)', async () => {
    const controller = new AbortController();
    const { service, msgs } = setup([[text('par'), text('cial'), text(' longo'), done()]], { delay: 10 });
    const conv = await service.createConversation(u1);
    const prepared = await service.prepareTurn(u1, conv.id, { content: 'oi', clientMessageId: cm(1) });
    const events: ChatStreamEvent[] = [];
    const running = service.executeTurn(prepared, u1, 'jwt', controller.signal, (e) => events.push(e));
    setTimeout(() => controller.abort(), 15);
    await running;
    expect(events.at(-1)).toMatchObject({ type: 'message_end', status: 'interrupted' });
    const assistant = msgs.rows.find((r) => r.role === 'assistant')!;
    expect(assistant.status).toBe('interrupted');
    expect(assistant.content.length).toBeGreaterThan(0);
    expect(assistant.content.length).toBeLessThan('parcial longo'.length + 1);
  });

  it('maps a tool-side session expiry to the UNAUTHENTICATED error event', async () => {
    const { service } = setup(
      [[toolCall('get_spending_summary', { from: '2026-11' }), done('tool_calls')]],
      { toolExec: async () => { throw new FinanceApiError('UNAUTHENTICATED', 401); } },
    );
    const conv = await service.createConversation(u1);
    const events = await turn(service, u1, conv.id, 1);
    expect(events.at(-1)).toMatchObject({ type: 'error', code: 'UNAUTHENTICATED' });
  });

  it('sends the persisted history (text only) to the model so follow-ups keep context', async () => {
    const { service, provider } = setup([[text('Em novembro: R$ 100,00'), done()], [text('Em outubro: R$ 80,00'), done()]]);
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1, 'quanto gastei em novembro?');
    await turn(service, u1, conv.id, 2, 'e no mês anterior?');
    const second = provider.calls[1]!.messages.filter((m) => m.role !== 'system');
    expect(second).toEqual([
      { role: 'user', content: 'quanto gastei em novembro?' },
      { role: 'assistant', content: 'Em novembro: R$ 100,00' },
      { role: 'user', content: 'e no mês anterior?' },
    ]);
  });

  it('never logs message content, answers or tool data (only usage metadata)', async () => {
    const spies = [jest.spyOn(Logger.prototype, 'log'), jest.spyOn(Logger.prototype, 'warn'), jest.spyOn(Logger.prototype, 'error')];
    const { service } = setup([new AIProviderError('MODEL_UNAVAILABLE', 'upstream echoed MARCADOR-SECRETO'), [text('resposta MARCADOR-RESP'), done()]]);
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1, 'pergunta MARCADOR-SECRETO');
    await turn(service, u1, conv.id, 2, 'outra MARCADOR-SECRETO');
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    expect(logged).not.toContain('MARCADOR');
    expect(logged).toContain('AI chat turn');
  });

  describe('list / delete (US4)', () => {
    const admin = { id: 'admin1', roles: ['admin'] } as unknown as AuthenticatedUser;

    it('listConversations returns only the caller conversations', async () => {
      const { service } = setup([]);
      const a = await service.createConversation(u1);
      await service.createConversation(u2);
      expect((await service.listConversations(u1)).map((c) => c.id)).toEqual([a.id]);
      expect(await service.listConversations(admin)).toEqual([]);
    });

    it('deleteConversation removes it with its messages; a second delete is 404', async () => {
      const { service, msgs } = setup([[text('ok'), done()]]);
      const conv = await service.createConversation(u1);
      await turn(service, u1, conv.id, 1);
      expect(msgs.rows.length).toBe(2);
      await service.deleteConversation(u1, conv.id);
      expect(msgs.rows).toHaveLength(0);
      await expect(service.getConversation(u1, conv.id)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.deleteConversation(u1, conv.id)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('another user and an admin-role token get 404 and the conversation survives', async () => {
      const { service } = setup([]);
      const conv = await service.createConversation(u1);
      for (const intruder of [u2, admin]) {
        await expect(service.deleteConversation(intruder, conv.id)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.getConversation(intruder, conv.id)).rejects.toBeInstanceOf(NotFoundException);
      }
      expect(await service.getConversation(u1, conv.id)).toMatchObject({ id: conv.id });
    });
  });
});

describe('ChatService actions integration', () => {
  it('feeds action records to the model as history notes and returns cards in the conversation detail', async () => {
    const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
    const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
    const conversations = new ConversationsService(convs as unknown as Repository<ConversationEntity>, msgs as unknown as Repository<MessageEntity>);
    const view = {
      id: '00000000-0000-4000-8000-0000000000f1',
      kind: 'create_transaction' as const,
      status: 'pending' as const,
      title: 'Criar despesa',
      fields: [{ label: 'Valor', value: 'R$ 10,00' }],
      resultMessage: null,
      createdAt: new Date().toISOString(),
    };
    const rows: Array<{ messageId: string }> = [];
    const actions = {
      listForConversation: jest.fn(async () => rows),
      toView: jest.fn(() => view),
      forTurn: jest.fn(),
    };
    const settings = {
      personaForPrompt: async () => null,
      modelForPrompt: async () => 'm',
      actionsForTurn: async () => ({ enabled: false, confirmBefore: true }),
    };
    const provider = new FakeAIChatProvider([[text('1ª'), done()], [text('2ª'), done()]]);
    const service = new ChatService(
      conversations,
      new RateLimitService({ max: 100, windowSec: 60 }),
      new FinanceAgent(provider, new ToolRegistry([])),
      settings as never,
      actions as never,
    );
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1, 'cria uma despesa');
    const assistantId = msgs.rows.find((m) => m.role === 'assistant')!.id;
    rows.push({ messageId: assistantId });

    const detail = await service.getConversation(u1, conv.id);
    expect(detail.messages.find((m) => m.id === assistantId)!.actions).toEqual([view]);
    expect(detail.messages.find((m) => m.role === 'user')!.actions).toEqual([]);

    await turn(service, u1, conv.id, 2, 'e agora?');
    const history = provider.calls[1]!.messages.filter((m) => m.role === 'assistant');
    expect((history[0] as { content: string }).content).toContain('[Registro do sistema: ação "Criar despesa"');
    expect(actions.forTurn).not.toHaveBeenCalled(); // ações desligadas: nenhuma porta de escrita
  });

  it('only builds the write port when actions are enabled', async () => {
    const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
    const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
    const conversations = new ConversationsService(convs as unknown as Repository<ConversationEntity>, msgs as unknown as Repository<MessageEntity>);
    const port = { confirmBefore: false, submit: jest.fn() };
    const actions = { listForConversation: async () => [], toView: jest.fn(), forTurn: jest.fn(() => port) };
    const settings = { personaForPrompt: async () => null, modelForPrompt: async () => 'm', actionsForTurn: async () => ({ enabled: true, confirmBefore: false }) };
    const provider = new FakeAIChatProvider([[text('ok'), done()]]);
    const service = new ChatService(conversations, new RateLimitService({ max: 100, windowSec: 60 }), new FinanceAgent(provider, new ToolRegistry([])), settings as never, actions as never);
    const conv = await service.createConversation(u1);
    await turn(service, u1, conv.id, 1, 'oi');
    const assistantId = msgs.rows.find((m) => m.role === 'assistant')!.id;
    expect(actions.forTurn).toHaveBeenCalledWith('u1', conv.id, assistantId, false);
    expect((provider.calls[0]!.messages[0] as { content: string }).content).toContain('executada na hora');
  });
});
