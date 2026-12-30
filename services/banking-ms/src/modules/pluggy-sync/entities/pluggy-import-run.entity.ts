import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('pluggy_import_run')
@Index('idx_pluggy_run_user_started', ['userId', 'startedAt'])
export class PluggyImportRunEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 16 })
  trigger!: 'scheduled' | 'manual';

  @Column({ type: 'varchar', length: 16, default: 'running' })
  status!: 'running' | 'success' | 'partial' | 'failed';

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt!: Date;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;

  @Column({ name: 'imported_count', type: 'int', default: 0 })
  importedCount!: number;

  @Column({ name: 'updated_count', type: 'int', default: 0 })
  updatedCount!: number;

  @Column({ name: 'removed_count', type: 'int', default: 0 })
  removedCount!: number;

  @Column({ name: 'duplicate_count', type: 'int', default: 0 })
  duplicateCount!: number;

  @Column({ name: 'error_count', type: 'int', default: 0 })
  errorCount!: number;

  /** Ex.: `invalid_credentials`, `pluggy_unavailable`, `interrupted`. */
  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'error_message', type: 'varchar', length: 500, nullable: true })
  errorMessage!: string | null;

  /** Technical detail (HTTP status, Pluggy message, network cause); sanitized, never holds secrets. */
  @Column({ name: 'error_detail', type: 'varchar', length: 1000, nullable: true })
  errorDetail!: string | null;
}
