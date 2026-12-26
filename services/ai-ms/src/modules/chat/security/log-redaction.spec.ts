import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { AuthenticatedUser, ChatStreamEvent } from '@finance/contracts';
import { AIProviderError } from '../../../common/ai-provider';
import type { ConversationEntity } from '../../../database/entities/conversation.entity';
import type { MessageEntity } from '../../../database/entities/message.entity';
import { RouterAiProvider } from '../../../providers/router-ai.provider';
import { InMemoryRepo } from '../__testing__/in-memory-repos';
import { done, FakeAIChatProvider, text, toolCall } from '../__testing__/fake-ai-provider';
import { FinanceAgent } from '../agent/finance-agent';
import { ChatService } from '../chat.service';
import { ConversationsService } from '../conversations/conversations.service';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { buildChatTools } from '../tools';
import { FinanceApiClient } from '../tools/finance-api.client';
import { ToolRegistry } from '../tools/tool-registry';

/** FR-021: nenhum log contém mensagens, respostas, dados de tools, prompts ou o JWT — só metadados de uso. */
const MARK_USER = 'MARCADOR-MENSAGEM-USUARIO';
const MARK_DATA = 'MARCADOR-DADO-FINANCEIRO';
const MARK_ANSWER = 'MARCADOR-RESPOSTA-IA';
const MARK_JWT = 'MARCADOR-JWT-SECRETO';
const MARKERS = [MARK_USER, MARK_DATA, MARK_ANSWER, MARK_JWT];

const user = { id: 'u1' } as AuthenticatedUser;
const cm = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('log redaction (FR-021)', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  function captureLogs() {
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation());
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m).mockImplementation());
    return () => JSON.stringify([...spies, ...consoleSpies].flatMap((s) => s.mock.calls));
  }

  it('a full turn with tools, an upstream failure and a retry logs only usage metadata', async () => {
    const logs = captureLogs();
    const get = jest.fn().mockResolvedValue([
      { description: MARK_DATA, dueDate: '2026-11-10T00:00:00.000Z', purchaseDate: null, amount: '10.00', type: 'expense', status: 'paid', recurrence: 'single', installmentNumber: null, installmentCount: null, categoryId: 'c', accountId: null, creditCardId: null },
    ]);
    const provider = new FakeAIChatProvider([
      [toolCall('list_transactions', { from: '2026-11', to: '2026-11', search: MARK_USER }), done('tool_calls')],
      [text(`resposta ${MARK_ANSWER}`), done()],
      new AIProviderError('MODEL_UNAVAILABLE', `upstream ecoou ${MARK_USER}`),
    ]);
    const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
    const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
    const service = new ChatService(
      new ConversationsService(convs as unknown as Repository<ConversationEntity>, msgs as unknown as Repository<MessageEntity>),
      new RateLimitService({ max: 100, windowSec: 60 }),
      new FinanceAgent(provider, new ToolRegistry(buildChatTools({ get } as unknown as FinanceApiClient))),
    );
    const conv = await service.createConversation(user);
    for (const n of [1, 2]) {
      const p = await service.prepareTurn(user, conv.id, { content: `pergunta ${MARK_USER}`, clientMessageId: cm(n) });
      await service.executeTurn(p, user, MARK_JWT, new AbortController().signal, (_e: ChatStreamEvent) => undefined);
    }
    const out = logs();
    for (const m of MARKERS) expect(out).not.toContain(m);
    expect(out).toContain('AI chat turn');
  });

  it('the streaming provider never logs request/response content, even on HTTP errors', async () => {
    const logs = captureLogs();
    process.env.AI_ROUTER_URL = 'http://router.test/v1';
    process.env.AI_ROUTER_API_KEY = MARK_JWT;
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response(`erro ecoando ${MARK_USER}`, { status: 500 }))
      .mockResolvedValueOnce(new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: MARK_ANSWER } }] })}\n\ndata: [DONE]\n\n`, { status: 200 })) as unknown as typeof fetch;
    const provider = new RouterAiProvider();
    const drain = async () => { for await (const e of provider.chat({ model: 'm', messages: [{ role: 'user', content: MARK_USER }] })) void e; };
    await drain().catch(() => undefined);
    await drain();
    const out = logs();
    for (const m of MARKERS) expect(out).not.toContain(m);
  });

  it('the api client logs only the path (never the query, filters or bearer) when the api fails', async () => {
    const logs = captureLogs();
    global.fetch = jest.fn().mockRejectedValue(new Error(`down ${MARK_USER}`)) as unknown as typeof fetch;
    await new FinanceApiClient().get('/transactions', { bearer: MARK_JWT, query: { search: MARK_USER } }).catch(() => undefined);
    const out = logs();
    for (const m of MARKERS) expect(out).not.toContain(m);
  });
});
