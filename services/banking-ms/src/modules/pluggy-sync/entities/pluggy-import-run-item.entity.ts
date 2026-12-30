import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('pluggy_import_run_item')
@Index('idx_pluggy_run_item_run', ['runId'])
export class PluggyImportRunItemEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'run_id', type: 'uuid' })
  runId!: string;

  @Column({ name: 'item_id', type: 'uuid' })
  itemId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: 'success' | 'failed' | 'skipped';

  @Column({ name: 'refresh_requested', type: 'boolean', default: false })
  refreshRequested!: boolean;

  @Column({ name: 'refresh_outcome', type: 'varchar', length: 24, nullable: true })
  refreshOutcome!: string | null;

  @Column({ name: 'window_from', type: 'date' })
  windowFrom!: string;

  @Column({ name: 'window_to', type: 'date' })
  windowTo!: string;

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

  @Column({ name: 'error_code', type: 'varchar', length: 64, nullable: true })
  errorCode!: string | null;

  @Column({ name: 'error_message', type: 'varchar', length: 500, nullable: true })
  errorMessage!: string | null;

  /** Technical detail (HTTP status, Pluggy message, network cause); sanitized, never holds secrets. */
  @Column({ name: 'error_detail', type: 'varchar', length: 1000, nullable: true })
  errorDetail!: string | null;
}
