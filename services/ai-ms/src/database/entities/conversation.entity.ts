import { Column, CreateDateColumn, Entity, Index, OneToMany, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { MessageEntity } from './message.entity';

/**
 * Conversa do assistente. Pertence a UM usuário (`user_id` = `sub` do JWT Keycloak) e toda
 * consulta MUST filtrar por ele. Schema `ai` — nunca contém dados financeiros.
 */
@Entity('conversations')
@Index('idx_conversations_user_updated', ['userId', 'updatedAt'])
export class ConversationEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'varchar' })
  userId!: string;

  @Column({ type: 'varchar', length: 80, default: 'Nova conversa' })
  title!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @OneToMany('MessageEntity', (m: MessageEntity) => m.conversation)
  messages?: MessageEntity[];
}
