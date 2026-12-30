import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('pluggy_sync_config')
@Index('idx_pluggy_sync_config_due', ['enabled', 'nextRunAt'])
@Index('uq_pluggy_sync_config_user', ['userId'], { unique: true })
export class PluggySyncConfigEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'client_id', type: 'varchar', length: 128 })
  clientId!: string;

  @Column({ name: 'client_secret_ciphertext', type: 'bytea' })
  clientSecretCiphertext!: Buffer;

  @Column({ name: 'client_secret_iv', type: 'bytea' })
  clientSecretIv!: Buffer;

  @Column({ name: 'client_secret_tag', type: 'bytea' })
  clientSecretTag!: Buffer;

  @Column({ name: 'key_version', type: 'smallint', default: 1 })
  keyVersion!: number;

  @Column({ name: 'interval_hours', type: 'smallint', default: 24 })
  intervalHours!: number;

  @Column({ name: 'refresh_on_schedule', type: 'boolean', default: false })
  refreshOnSchedule!: boolean;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ type: 'varchar', length: 24, default: 'active' })
  status!: 'active' | 'needs_attention';

  @Column({ name: 'status_reason', type: 'varchar', length: 64, nullable: true })
  statusReason!: string | null;

  @Column({ name: 'next_run_at', type: 'timestamptz' })
  nextRunAt!: Date;

  @Column({ name: 'running_run_id', type: 'uuid', nullable: true })
  runningRunId!: string | null;

  @Column({ name: 'running_since', type: 'timestamptz', nullable: true })
  runningSince!: Date | null;

  @Column({ name: 'last_run_at', type: 'timestamptz', nullable: true })
  lastRunAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
