import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { ConversationEntity } from '../../../database/entities/conversation.entity';
import { MessageEntity } from '../../../database/entities/message.entity';
import { ConversationsService } from './conversations.service';

/**
 * Integration test against a real Postgres (ON DELETE CASCADE, ordenação por updated_at,
 * isolamento por user_id). Gated behind TEST_DATABASE_URL so `pnpm test` stays green without a
 * database. Usa `synchronize` + `dropSchema` em banco descartável — NUNCA aponte para dados reais.
 */
const url = process.env.TEST_DATABASE_URL;
const maybe = url ? describe : describe.skip;

const USER_A = '11111111-1111-1111-1111-111111111111';
const USER_B = '22222222-2222-2222-2222-222222222222';
// Token com role admin tem o mesmo userId-do-JWT semântico: não existe rota/serviço cross-user.
const ADMIN = '33333333-3333-3333-3333-333333333333';

maybe('ConversationsService (integration)', () => {
  let dataSource: DataSource;
  let service: ConversationsService;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      url,
      schema: 'ai',
      entities: [ConversationEntity, MessageEntity],
      synchronize: true,
      dropSchema: true,
    });
    await dataSource.initialize();
    service = new ConversationsService(
      dataSource.getRepository(ConversationEntity),
      dataSource.getRepository(MessageEntity),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE "ai"."messages", "ai"."conversations" CASCADE');
  });

  async function withMessage(userId: string, text = 'oi') {
    const c = await service.create(userId);
    const conv = (await service.findForUser(userId, c.id))!;
    await service.beginTurn(conv, randomUUID(), text);
    await service.saveAssistantMessage({
      id: randomUUID(),
      conversationId: c.id,
      content: 'resposta',
      status: 'complete',
      toolsUsed: [],
      model: 'm',
      promptTokens: 1,
      completionTokens: 1,
      errorCode: null,
    });
    return c;
  }

  it('lists by updated_at desc, only for the user', async () => {
    const a = await service.create(USER_A);
    const b = await service.create(USER_A);
    await service.create(USER_B);
    await dataSource.query(`UPDATE "ai"."conversations" SET updated_at = '2026-01-01' WHERE id = $1`, [a.id]);
    await dataSource.query(`UPDATE "ai"."conversations" SET updated_at = '2026-02-01' WHERE id = $1`, [b.id]);
    expect((await service.list(USER_A)).map((c) => c.id)).toEqual([b.id, a.id]);
  });

  it('DELETE cascades the messages (definitive removal, FR-024)', async () => {
    const c = await withMessage(USER_A);
    const count = () => dataSource.getRepository(MessageEntity).count({ where: { conversationId: c.id } });
    expect(await count()).toBe(2);
    expect(await service.deleteForUser(USER_A, c.id)).toBe(true);
    expect(await count()).toBe(0);
    expect(await service.getDetail(USER_A, c.id)).toBeNull();
  });

  it.each([
    ['another user', USER_B],
    ['an admin-role token', ADMIN],
  ])('%s cannot list, read or delete a conversation that is not theirs', async (_label, intruder) => {
    const c = await withMessage(USER_A);
    expect(await service.list(intruder)).toEqual([]);
    expect(await service.getDetail(intruder, c.id)).toBeNull();
    expect(await service.deleteForUser(intruder, c.id)).toBe(false);
    expect(await service.getDetail(USER_A, c.id)).toMatchObject({ id: c.id });
  });

  it('a new conversation does not load history from another (FR-004)', async () => {
    await withMessage(USER_A, 'pergunta antiga');
    const fresh = await service.create(USER_A);
    expect(await service.historyForModel(fresh.id)).toEqual([]);
    expect((await service.getDetail(USER_A, fresh.id))!.messages).toEqual([]);
  });
});
