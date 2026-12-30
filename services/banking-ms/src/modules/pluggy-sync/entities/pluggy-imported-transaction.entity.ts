import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('pluggy_imported_transaction')
@Index('uq_pluggy_imported_user_tx', ['userId', 'pluggyTransactionId'], { unique: true })
@Index('idx_pluggy_imported_link', ['linkId'])
export class PluggyImportedTransactionEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'link_id', type: 'uuid' })
  linkId!: string;

  @Column({ name: 'pluggy_transaction_id', type: 'uuid' })
  pluggyTransactionId!: string;

  @Column({ name: 'transactions_ms_id', type: 'uuid' })
  transactionsMsId!: string;

  @Column({ name: 'transaction_date', type: 'date' })
  transactionDate!: string;

  @Column({ type: 'char', length: 64 })
  fingerprint!: string;

  /** Snapshot of what was imported, so a removal can be logged without the API-MS echo. Null on legacy rows. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  description!: string | null;

  @Column({ type: 'numeric', precision: 18, scale: 2, nullable: true })
  amount!: string | null;

  @Column({ type: 'varchar', length: 8, nullable: true })
  type!: 'expense' | 'income' | null;

  /** `deleted_by_user` is terminal: the user deleted the app transaction, so it is never recreated. */
  @Column({ type: 'varchar', length: 16, default: 'active' })
  state!: 'active' | 'removed' | 'diverged' | 'deleted_by_user';

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
