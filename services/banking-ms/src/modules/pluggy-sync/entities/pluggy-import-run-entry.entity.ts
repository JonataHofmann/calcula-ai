import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('pluggy_import_run_entry')
@Index('idx_pluggy_entry_run_action', ['runId', 'action'])
export class PluggyImportRunEntryEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'run_id', type: 'uuid' })
  runId!: string;

  @Column({ name: 'run_item_id', type: 'uuid' })
  runItemId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 24 })
  action!: 'created' | 'updated' | 'removed' | 'duplicate' | 'skipped_user_edited' | 'ignored' | 'error';

  /** Nulo em parcelas futuras geradas (`reason = projected_installment`). */
  @Column({ name: 'pluggy_transaction_id', type: 'uuid', nullable: true })
  pluggyTransactionId!: string | null;

  @Column({ name: 'transactions_ms_id', type: 'uuid', nullable: true })
  transactionsMsId!: string | null;

  @Column({ type: 'varchar', length: 120 })
  description!: string;

  @Column({ type: 'numeric', precision: 18, scale: 2 })
  amount!: string;

  @Column({ name: 'transaction_date', type: 'date' })
  transactionDate!: string;

  @Column({ type: 'varchar', length: 8 })
  type!: 'expense' | 'income';

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId!: string | null;

  @Column({ name: 'account_id', type: 'uuid', nullable: true })
  accountId!: string | null;

  @Column({ name: 'credit_card_id', type: 'uuid', nullable: true })
  creditCardId!: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  reason!: string | null;

  @Column({ name: 'installment_number', type: 'int', nullable: true })
  installmentNumber!: number | null;

  @Column({ name: 'installment_count', type: 'int', nullable: true })
  installmentCount!: number | null;
}
