import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/** What the Pluggy API returned for one item of one run, exactly as received (JSON), for auditing/debugging. */
export interface PluggyReceivedAccount {
  pluggyAccountId: string;
  type: 'BANK' | 'CREDIT';
  name: string;
  /** Window requested from Pluggy (inclusive, YYYY-MM-DD). */
  windowFrom: string;
  windowTo: string;
  /** Technical reason when reading the transactions failed (no secrets); transactions is empty then. */
  error: string | null;
  /** Raw transaction objects as returned by `GET /v2/transactions`. */
  transactions: unknown[];
}

@Entity('pluggy_import_run_item_payload')
@Index('idx_pluggy_payload_user_created', ['userId', 'createdAt'])
export class PluggyImportRunItemPayloadEntity {
  /** One payload per run item. */
  @PrimaryColumn({ name: 'run_item_id', type: 'uuid' })
  id!: string;

  @Column({ name: 'run_id', type: 'uuid' })
  runId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'jsonb' })
  accounts!: PluggyReceivedAccount[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
