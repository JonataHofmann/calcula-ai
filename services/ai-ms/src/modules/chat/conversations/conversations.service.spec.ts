import type { Repository } from 'typeorm';
import type { ConversationEntity } from '../../../database/entities/conversation.entity';
import type { MessageEntity } from '../../../database/entities/message.entity';
import { InMemoryRepo } from '../__testing__/in-memory-repos';
import { ConversationsService, DEFAULT_TITLE, deriveTitle } from './conversations.service';

const cid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function setup() {
  const convs = new InMemoryRepo<ConversationEntity & Record<string, unknown>>();
  const msgs = new InMemoryRepo<MessageEntity & Record<string, unknown>>();
  const service = new ConversationsService(convs as unknown as Repository<ConversationEntity>, msgs as unknown as Repository<MessageEntity>);
  // Simula ON DELETE CASCADE de messages.conversation_id.
  convs.onDelete = (removed) => {
    msgs.rows = msgs.rows.filter((m) => !removed.some((c) => c.id === m.conversationId));
  };
  return { service, convs, msgs };
}

const saveAnswer = (service: ConversationsService, id: string, conversationId: string, status: 'complete' | 'failed' | 'interrupted', content = 'resposta') =>
  service.saveAssistantMessage({ id, conversationId, content, status, toolsUsed: [], model: 'm', promptTokens: 1, completionTokens: 1, errorCode: status === 'failed' ? 'MODEL_UNAVAILABLE' : null });

describe('deriveTitle', () => {
  it('uses the first non-empty line, collapses spaces and truncates to 60 chars', () => {
    expect(deriveTitle('  Quanto   gastei\nsegunda linha')).toBe('Quanto gastei');
    const t = deriveTitle('x'.repeat(100));
    expect(t).toHaveLength(60);
    expect(t.endsWith('…')).toBe(true);
    expect(deriveTitle('   \n ')).toBe(DEFAULT_TITLE);
  });
});

describe('ConversationsService', () => {
  it('creates a conversation owned by the user with the default title', async () => {
    const { service } = setup();
    const c = await service.create('u1');
    expect(c.title).toBe(DEFAULT_TITLE);
    expect(await service.findForUser('u1', c.id)).not.toBeNull();
  });

  it('isolates users: another user gets null (404) for detail and lookup', async () => {
    const { service } = setup();
    const c = await service.create('u1');
    expect(await service.findForUser('u2', c.id)).toBeNull();
    expect(await service.getDetail('u2', c.id)).toBeNull();
    expect(await service.getDetail('u1', c.id)).toMatchObject({ id: c.id, messages: [] });
  });

  it('beginTurn stores the user message first, sets the title from the first message and pre-generates the assistant id', async () => {
    const { service } = setup();
    const c = await service.create('u1');
    const conv = (await service.findForUser('u1', c.id))!;
    const t = await service.beginTurn(conv, cid(1), 'Quanto gastei em novembro?');
    expect(t.kind).toBe('new');
    if (t.kind !== 'new') return;
    expect(t.titleUpdate).toBe('Quanto gastei em novembro?');
    expect(t.assistantMessageId).toMatch(/^[0-9a-f-]{36}$/);
    const detail = await service.getDetail('u1', c.id);
    expect(detail!.title).toBe('Quanto gastei em novembro?');
    expect(detail!.messages).toHaveLength(1);
    expect(detail!.messages[0]).toMatchObject({ role: 'user', status: 'complete' });
    // second message does not retitle
    const t2 = await service.beginTurn((await service.findForUser('u1', c.id))!, cid(2), 'outra');
    expect(t2.kind === 'new' && t2.titleUpdate).toBeNull();
  });

  it('duplicate clientMessageId with a complete answer → replay (no new user message)', async () => {
    const { service, msgs } = setup();
    const conv = (await service.findForUser('u1', (await service.create('u1')).id))!;
    const first = await service.beginTurn(conv, cid(1), 'oi');
    if (first.kind !== 'new') throw new Error('x');
    await saveAnswer(service, first.assistantMessageId, conv.id, 'complete', 'Olá!');
    const again = await service.beginTurn(conv, cid(1), 'oi');
    expect(again.kind).toBe('replay');
    if (again.kind === 'replay') expect(again.assistantMessage.content).toBe('Olá!');
    expect(msgs.rows.filter((r) => r.role === 'user')).toHaveLength(1);
  });

  it.each(['failed', 'interrupted'] as const)('duplicate clientMessageId with a %s answer → deletes it and regenerates reusing the same assistant id', async (status) => {
    const { service, msgs } = setup();
    const conv = (await service.findForUser('u1', (await service.create('u1')).id))!;
    const first = await service.beginTurn(conv, cid(1), 'oi');
    if (first.kind !== 'new') throw new Error('x');
    await saveAnswer(service, first.assistantMessageId, conv.id, status, 'parcial');
    const again = await service.beginTurn(conv, cid(1), 'oi');
    expect(again.kind).toBe('regenerate');
    if (again.kind === 'regenerate') expect(again.assistantMessageId).toBe(first.assistantMessageId);
    expect(msgs.rows.filter((r) => r.role === 'assistant')).toHaveLength(0);
    expect(msgs.rows.filter((r) => r.role === 'user')).toHaveLength(1);
  });

  it('duplicate clientMessageId with no answer yet → regenerate with a fresh assistant id', async () => {
    const { service } = setup();
    const conv = (await service.findForUser('u1', (await service.create('u1')).id))!;
    await service.beginTurn(conv, cid(1), 'oi');
    const again = await service.beginTurn(conv, cid(1), 'oi');
    expect(again.kind).toBe('regenerate');
  });

  it('historyForModel returns user/assistant text only, skipping failed and empty answers', async () => {
    const { service } = setup();
    const conv = (await service.findForUser('u1', (await service.create('u1')).id))!;
    const t1 = await service.beginTurn(conv, cid(1), 'pergunta 1');
    if (t1.kind !== 'new') throw new Error('x');
    await saveAnswer(service, t1.assistantMessageId, conv.id, 'complete', 'resposta 1');
    const t2 = await service.beginTurn(conv, cid(2), 'pergunta 2');
    if (t2.kind !== 'new') throw new Error('x');
    await saveAnswer(service, t2.assistantMessageId, conv.id, 'failed', '');
    expect(await service.historyForModel(conv.id)).toEqual([
      { role: 'user', content: 'pergunta 1' },
      { role: 'assistant', content: 'resposta 1' },
      { role: 'user', content: 'pergunta 2' },
    ]);
  });

  describe('list / deleteForUser (US4)', () => {
    it('lists only the user conversations ordered by updatedAt desc', async () => {
      const { service, convs } = setup();
      const a = await service.create('u1');
      const b = await service.create('u1');
      const c = await service.create('u1');
      await service.create('u2');
      const at = (id: string, day: number) => {
        (convs.rows.find((r) => r.id === id) as { updatedAt: Date }).updatedAt = new Date(Date.UTC(2026, 0, day));
      };
      at(a.id, 3);
      at(b.id, 1);
      at(c.id, 2);
      const list = await service.list('u1');
      expect(list.map((x) => x.id)).toEqual([a.id, c.id, b.id]);
      expect(list[0]).toMatchObject({ title: DEFAULT_TITLE, updatedAt: '2026-01-03T00:00:00.000Z' });
      expect(await service.list('nobody')).toEqual([]);
    });

    it('deleteForUser removes the conversation and cascades its messages', async () => {
      const { service, msgs } = setup();
      const c1 = await service.create('u1');
      const c2 = await service.create('u1');
      for (const c of [c1, c2]) {
        const conv = (await service.findForUser('u1', c.id))!;
        const t = await service.beginTurn(conv, cid(1), 'oi');
        if (t.kind !== 'new') throw new Error('x');
        await saveAnswer(service, t.assistantMessageId, c.id, 'complete');
      }
      expect(msgs.rows).toHaveLength(4);
      expect(await service.deleteForUser('u1', c1.id)).toBe(true);
      expect(await service.getDetail('u1', c1.id)).toBeNull();
      expect(msgs.rows.every((m) => m.conversationId === c2.id)).toBe(true);
      expect(msgs.rows).toHaveLength(2);
      expect(await service.deleteForUser('u1', c1.id)).toBe(false);
    });

    it("another user (even an admin role, which the service never sees) cannot list, read or delete someone else's conversation", async () => {
      const { service, msgs } = setup();
      const c = await service.create('owner');
      const conv = (await service.findForUser('owner', c.id))!;
      await service.beginTurn(conv, cid(1), 'segredo');
      // roles não existem na camada de serviço: só o userId do JWT conta.
      expect(await service.list('admin-user')).toEqual([]);
      expect(await service.getDetail('admin-user', c.id)).toBeNull();
      expect(await service.deleteForUser('admin-user', c.id)).toBe(false);
      expect(await service.list('owner')).toHaveLength(1);
      expect(msgs.rows).toHaveLength(1);
    });

    it('a new conversation never carries history from another (FR-004)', async () => {
      const { service } = setup();
      const old = await service.create('u1');
      const oldConv = (await service.findForUser('u1', old.id))!;
      await service.beginTurn(oldConv, cid(1), 'pergunta antiga');
      const fresh = await service.create('u1');
      expect((await service.getDetail('u1', fresh.id))!.messages).toEqual([]);
      expect(await service.historyForModel(fresh.id)).toEqual([]);
    });
  });
});
