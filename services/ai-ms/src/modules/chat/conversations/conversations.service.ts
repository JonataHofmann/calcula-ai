import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import type {
  ChatErrorCode,
  ChatMessage,
  ConversationDetail,
  ConversationSummary,
  MessageStatus,
  ToolUsage,
} from '@finance/contracts';
import { ConversationEntity } from '../../../database/entities/conversation.entity';
import { MessageEntity } from '../../../database/entities/message.entity';

export const DEFAULT_TITLE = 'Nova conversa';
const TITLE_MAX = 60;

/** Título derivado da 1ª mensagem: 1ª linha, espaços colapsados, ≤60 chars. */
export function deriveTitle(content: string): string {
  const firstLine = content.split('\n').find((l) => l.trim()) ?? '';
  const clean = firstLine.replace(/\s+/g, ' ').trim();
  if (!clean) return DEFAULT_TITLE;
  return clean.length > TITLE_MAX ? `${clean.slice(0, TITLE_MAX - 1)}…` : clean;
}

export type TurnStart =
  /** Mensagem nova: gerar resposta (id do assistente pré-gerado). */
  | { kind: 'new'; userMessage: MessageEntity; assistantMessageId: string; titleUpdate: string | null }
  /** Mesmo clientMessageId com resposta `complete`: reenviar texto salvo (sem chamar o modelo). */
  | { kind: 'replay'; userMessage: MessageEntity; assistantMessage: MessageEntity }
  /** Mesmo clientMessageId com resposta ausente/failed/interrupted: regenerar. */
  | { kind: 'regenerate'; userMessage: MessageEntity; assistantMessageId: string };

export interface SaveAssistantInput {
  id: string;
  conversationId: string;
  content: string;
  status: MessageStatus;
  toolsUsed: ToolUsage[];
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  errorCode: ChatErrorCode | null;
}

type TextMessage = { role: 'user' | 'assistant'; content: string };

/** Anotações do sistema (por id de mensagem) anexadas ao texto da mensagem no histórico do modelo. */
export type HistoryNotes = ReadonlyMap<string, string>;

/**
 * Conversas e mensagens do assistente (schema `ai`). TODA consulta filtra por `userId` —
 * conversa de outro usuário é indistinguível de inexistente (404). Sem *.repository.ts.
 */
@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    @InjectRepository(ConversationEntity) private readonly conversations: Repository<ConversationEntity>,
    @InjectRepository(MessageEntity) private readonly messages: Repository<MessageEntity>,
  ) {}

  async create(userId: string): Promise<ConversationSummary> {
    const entity = await this.conversations.save(
      this.conversations.create({ id: uuidv4(), userId, title: DEFAULT_TITLE }),
    );
    this.logger.log('conversation created');
    return toSummary(entity);
  }

  /** Conversa do usuário ou `null` (inexistente OU de outro usuário). */
  findForUser(userId: string, id: string): Promise<ConversationEntity | null> {
    return this.conversations.findOne({ where: { id, userId } });
  }

  /** Conversas do usuário, mais recentemente atualizada primeiro. */
  async list(userId: string): Promise<ConversationSummary[]> {
    const rows = await this.conversations.find({ where: { userId }, order: { updatedAt: 'DESC' } });
    return rows.map(toSummary);
  }

  /** Exclusão definitiva (FR-024; mensagens somem por ON DELETE CASCADE). `false` se não for do usuário. */
  async deleteForUser(userId: string, id: string): Promise<boolean> {
    const result = await this.conversations.delete({ id, userId });
    const deleted = (result.affected ?? 0) > 0;
    if (deleted) this.logger.log('conversation deleted');
    return deleted;
  }

  async getDetail(userId: string, id: string): Promise<ConversationDetail | null> {
    const conv = await this.findForUser(userId, id);
    if (!conv) return null;
    const msgs = await this.messages.find({ where: { conversationId: id }, order: { createdAt: 'ASC' } });
    return { ...toSummary(conv), messages: msgs.map(toChatMessage) };
  }

  /** Histórico em texto para o modelo (só user/assistant; ignora respostas `failed`/vazias). */
  async historyForModel(conversationId: string, notes?: HistoryNotes): Promise<TextMessage[]> {
    const msgs = await this.messages.find({ where: { conversationId }, order: { createdAt: 'ASC' } });
    return msgs
      .map((m) => {
        const note = notes?.get(m.id);
        return note ? { ...m, content: m.content.trim() ? `${m.content}\n\n${note}` : note } : m;
      })
      .filter((m) => m.role === 'user' || (m.status !== 'failed' && m.content.trim().length > 0))
      .map((m) => ({ role: m.role, content: m.content }));
  }

  /**
   * Início de turno (idempotente por `clientMessageId`, FR-022): grava a mensagem do usuário
   * ANTES de chamar o modelo; reenvio do mesmo id nunca cria 2ª mensagem do usuário.
   */
  async beginTurn(conv: ConversationEntity, clientMessageId: string, content: string): Promise<TurnStart> {
    const existing = await this.messages.findOne({
      where: { conversationId: conv.id, clientMessageId },
    });
    if (existing) return this.resolveDuplicate(conv.id, existing);

    const userMessage = await this.messages.save(
      this.messages.create({
        id: uuidv4(),
        conversationId: conv.id,
        role: 'user',
        content,
        status: 'complete',
        clientMessageId,
        toolsUsed: [],
        model: null,
        promptTokens: null,
        completionTokens: null,
        errorCode: null,
      }),
    );

    const titleUpdate = conv.title === DEFAULT_TITLE ? deriveTitle(content) : null;
    conv.updatedAt = new Date();
    if (titleUpdate) conv.title = titleUpdate;
    await this.conversations.save(conv);

    return { kind: 'new', userMessage, assistantMessageId: uuidv4(), titleUpdate };
  }

  private async resolveDuplicate(conversationId: string, userMessage: MessageEntity): Promise<TurnStart> {
    const assistants = await this.messages.find({
      where: { conversationId, role: 'assistant' },
      order: { createdAt: 'ASC' },
    });
    const answer = assistants.find((a) => a.createdAt.getTime() >= userMessage.createdAt.getTime());
    if (answer?.status === 'complete') return { kind: 'replay', userMessage, assistantMessage: answer };
    if (answer) {
      // failed/interrupted: apaga a antiga e regenera reutilizando o MESMO id.
      this.logger.log(`regenerating ${answer.status} answer`);
      await this.messages.delete({ id: answer.id });
      return { kind: 'regenerate', userMessage, assistantMessageId: answer.id };
    }
    return { kind: 'regenerate', userMessage, assistantMessageId: uuidv4() };
  }

  async saveAssistantMessage(input: SaveAssistantInput): Promise<MessageEntity> {
    const saved = await this.messages.save(
      this.messages.create({ ...input, role: 'assistant', clientMessageId: null }),
    );
    await this.conversations.update({ id: input.conversationId }, { updatedAt: new Date() });
    return saved;
  }
}

function toSummary(c: ConversationEntity): ConversationSummary {
  return { id: c.id, title: c.title, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() };
}

function toChatMessage(m: MessageEntity): ChatMessage {
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    errorCode: m.errorCode,
    toolsUsed: m.toolsUsed ?? [],
    actions: [],
    createdAt: m.createdAt.toISOString(),
  };
}
