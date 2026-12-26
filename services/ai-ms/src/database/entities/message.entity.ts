import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, Unique } from 'typeorm';
import type { ChatErrorCode, MessageStatus, ToolUsage } from '@finance/contracts';
import { ConversationEntity } from './conversation.entity';

/**
 * Mensagem de uma conversa. Só `user` e `assistant` são persistidos (nunca `tool`/`system`).
 * `tools_used` guarda apenas nome/ok/duração — NUNCA args nem resultados das tools.
 */
@Entity('messages')
@Unique('uq_messages_conversation_client_message', ['conversationId', 'clientMessageId'])
@Index('idx_messages_conversation_created', ['conversationId', 'createdAt'])
export class MessageEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'conversation_id', type: 'uuid' })
  conversationId!: string;

  @ManyToOne(() => ConversationEntity, (c) => c.messages, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversation_id' })
  conversation?: ConversationEntity;

  @Column({ type: 'enum', enum: ['user', 'assistant'], enumName: 'message_role' })
  role!: 'user' | 'assistant';

  @Column({ type: 'text' })
  content!: string;

  @Column({ type: 'enum', enum: ['complete', 'interrupted', 'failed'], enumName: 'message_status' })
  status!: MessageStatus;

  /** Só mensagens do usuário; deduplica reenvios (FR-022). */
  @Column({ name: 'client_message_id', type: 'uuid', nullable: true })
  clientMessageId!: string | null;

  @Column({ name: 'tools_used', type: 'jsonb', default: () => "'[]'::jsonb" })
  toolsUsed!: ToolUsage[];

  @Column({ type: 'varchar', nullable: true })
  model!: string | null;

  @Column({ name: 'prompt_tokens', type: 'int', nullable: true })
  promptTokens!: number | null;

  @Column({ name: 'completion_tokens', type: 'int', nullable: true })
  completionTokens!: number | null;

  @Column({ name: 'error_code', type: 'varchar', nullable: true })
  errorCode!: ChatErrorCode | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
