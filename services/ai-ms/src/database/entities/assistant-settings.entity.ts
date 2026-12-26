import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Personalização do assistente por usuário (hoje só a persona: tom/comportamento). `user_id` =
 * `sub` do JWT Keycloak; toda consulta MUST filtrar por ele. Sem linha = padrão.
 */
@Entity('assistant_settings')
export class AssistantSettingsEntity {
  @PrimaryColumn({ name: 'user_id', type: 'varchar' })
  userId!: string;

  @Column({ type: 'text' })
  persona!: string;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;
}
