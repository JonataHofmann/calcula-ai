import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('pluggy_sync_account_link')
@Index('uq_pluggy_link_user_pluggy_account', ['userId', 'pluggyAccountId'], { unique: true })
@Index('idx_pluggy_link_item', ['itemId'])
export class PluggySyncAccountLinkEntity {
  @PrimaryColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'item_id', type: 'uuid' })
  itemId!: string;

  @Column({ name: 'pluggy_account_id', type: 'uuid' })
  pluggyAccountId!: string;

  @Column({ name: 'pluggy_account_type', type: 'varchar', length: 8 })
  pluggyAccountType!: 'BANK' | 'CREDIT';

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'masked_number', type: 'varchar', length: 32, nullable: true })
  maskedNumber!: string | null;

  @Column({ name: 'currency_code', type: 'char', length: 3 })
  currencyCode!: string;

  @Column({ name: 'target_kind', type: 'varchar', length: 16 })
  targetKind!: 'account' | 'credit_card' | 'ignored';

  @Column({ name: 'api_account_id', type: 'uuid', nullable: true })
  apiAccountId!: string | null;

  @Column({ name: 'api_credit_card_id', type: 'uuid', nullable: true })
  apiCreditCardId!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
