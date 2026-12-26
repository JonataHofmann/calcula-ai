import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';
import type { AssistantActionKind, AssistantActionStatus } from '@finance/contracts';

/** Requisição ao api montada pelo servidor (ai-ms) — nunca vem do cliente nem do modelo cru. */
export interface ActionPayload {
  method: 'POST';
  path: string;
  body: unknown;
  /** Texto exibido quando a ação é executada com sucesso. */
  successMessage: string;
}

/**
 * Ação de escrita proposta/executada pelo assistente. Pertence a UM usuário (`user_id` = `sub` do
 * JWT) e toda consulta MUST filtrar por ele. `payload` guarda o corpo que será enviado ao api.
 */
@Entity('assistant_actions')
@Index('idx_assistant_actions_conversation', ['conversationId', 'createdAt'])
export class AssistantActionEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'varchar' })
  userId!: string;

  @Column({ name: 'conversation_id', type: 'uuid' })
  conversationId!: string;

  /** Id (pré-gerado) da mensagem do assistente que contém a ação. */
  @Column({ name: 'message_id', type: 'uuid' })
  messageId!: string;

  @Column({ type: 'varchar' })
  kind!: AssistantActionKind;

  @Column({ type: 'varchar' })
  status!: AssistantActionStatus;

  @Column({ type: 'varchar' })
  title!: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  fields!: Array<{ label: string; value: string }>;

  @Column({ type: 'jsonb' })
  payload!: ActionPayload;

  @Column({ name: 'result_message', type: 'varchar', nullable: true })
  resultMessage!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;
}
