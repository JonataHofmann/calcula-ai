import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Personalização do assistente por usuário (persona: tom/comportamento; modelo do chat; permissão de ações). `user_id` =
 * `sub` do JWT Keycloak; toda consulta MUST filtrar por ele. Sem linha = padrão.
 */
@Entity('assistant_settings')
export class AssistantSettingsEntity {
  @PrimaryColumn({ name: 'user_id', type: 'varchar' })
  userId!: string;

  /** null = persona padrão. */
  @Column({ type: 'text', nullable: true })
  persona!: string | null;

  /** Modelo escolhido (allowlist `AI_CHAT_MODELS`); null = padrão do servidor. */
  @Column({ type: 'varchar', nullable: true })
  model!: string | null;

  /** "Permitir assistente realizar ações" (ferramentas de escrita). Padrão: desligado. */
  @Column({ name: 'actions_enabled', type: 'boolean', default: false })
  actionsEnabled!: boolean;

  /** "Confirmar antes de realizar a ação". Padrão: ligado (mais seguro). */
  @Column({ name: 'confirm_before_action', type: 'boolean', default: true })
  confirmBeforeAction!: boolean;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}
