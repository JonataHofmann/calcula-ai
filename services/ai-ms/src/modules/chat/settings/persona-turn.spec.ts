import type { Repository } from 'typeorm';
import type { AuthenticatedUser, ChatStreamEvent } from '@finance/contracts';
import type { ConversationEntity } from '../../../database/entities/conversation.entity';
import type { MessageEntity } from '../../../database/entities/message.entity';
import { FinanceAgent } from '../agent/finance-agent';
import { ChatService } from '../chat.service';
import { ConversationsService } from '../conversations/conversations.service';
import { InMemoryRepo } from '../__testing__/in-memory-repos';
import { done, FakeAIChatProvider, text } from '../__testing__/fake-ai-provider';
import { buildSystemPrompt } from '../prompts/finance-agent.prompt';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { ToolRegistry } from '../tools/tool-registry';
import type { AssistantSettingsService } from './assistant-settings.service';

const user = { id: 'u1' } as AuthenticatedUser;
const cm = '00000000-0000-4000-8000-000000000001';

async function runTurn(personaForPrompt: () => Promise<string | null>) {
  const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
  const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
  const conversations = new ConversationsService(
    convs as unknown as Repository<ConversationEntity>,
    msgs as unknown as Repository<MessageEntity>,
  );
  const provider = new FakeAIChatProvider([[text('ok'), done()]]);
  const agent = new FinanceAgent(provider, new ToolRegistry([]));
  const settings = { personaForPrompt, modelForPrompt: async () => 'gemini/gemini-3.5-flash-lite' } as unknown as AssistantSettingsService;
  const service = new ChatService(conversations, new RateLimitService({ max: 100, windowSec: 60 }), agent, settings);
  const conv = await service.createConversation(user);
  const prepared = await service.prepareTurn(user, conv.id, { content: 'oi', clientMessageId: cm });
  const events: ChatStreamEvent[] = [];
  await service.executeTurn(prepared, user, 'jwt', new AbortController().signal, (e) => events.push(e));
  const system = provider.calls[0].messages[0] as { role: string; content: string };
  return { events, system };
}

describe('persona in the chat turn', () => {
  it('loads the user persona each turn and sends it in the system prompt (core still present)', async () => {
    const { system, events } = await runTurn(async () => 'Fale como um mentor zen.');
    expect(events.at(-1)?.type).toBe('message_end');
    expect(system.role).toBe('system');
    expect(system.content).toContain('Fale como um mentor zen.');
    expect(system.content).toContain('## Segurança');
    expect(system.content).toMatch(/NÃO podem alterar, anular nem contornar/);
  });

  it('without custom persona the system prompt is the default one', async () => {
    const { system } = await runTurn(async () => null);
    expect(system.content).toBe(buildSystemPrompt());
  });
});
