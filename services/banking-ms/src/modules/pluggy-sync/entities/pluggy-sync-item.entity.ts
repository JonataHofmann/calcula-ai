import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('pluggy_sync_item')
@Index('idx_pluggy_sync_item_config', ['configId'])
export class PluggySyncItemEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'config_id', type: 'uuid' })
  configId!: string;

  @Column({ name: 'pluggy_item_id', type: 'uuid' })
  pluggyItemId!: string;

  @Column({ name: 'institution_name', type: 'varchar', length: 120 })
  institutionName!: string;

  /** User-given label; null falls back to `institutionName`. */
  @Column({ type: 'varchar', length: 80, nullable: true })
  name!: string | null;

  @Column({ type: 'varchar', length: 24, default: 'active' })
  status!: 'active' | 'needs_attention' | 'removed';

  @Column({ name: 'status_reason', type: 'varchar', length: 64, nullable: true })
  statusReason!: string | null;

  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ name: 'removed_at', type: 'timestamptz', nullable: true })
  removedAt!: Date | null;
}
