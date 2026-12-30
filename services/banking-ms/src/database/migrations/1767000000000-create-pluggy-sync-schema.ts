import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePluggySyncSchema1767000000000 implements MigrationInterface {
  name = 'CreatePluggySyncSchema1767000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_sync_config" (
        "id" uuid PRIMARY KEY,
        "user_id" uuid NOT NULL,
        "client_id" varchar(128) NOT NULL,
        "client_secret_ciphertext" bytea NOT NULL,
        "client_secret_iv" bytea NOT NULL,
        "client_secret_tag" bytea NOT NULL,
        "key_version" smallint NOT NULL DEFAULT 1,
        "interval_hours" smallint NOT NULL DEFAULT 24,
        "refresh_on_schedule" boolean NOT NULL DEFAULT false,
        "enabled" boolean NOT NULL DEFAULT true,
        "status" varchar(24) NOT NULL DEFAULT 'active',
        "status_reason" varchar(64),
        "next_run_at" timestamptz NOT NULL DEFAULT now(),
        "running_run_id" uuid,
        "running_since" timestamptz,
        "last_run_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_pluggy_sync_config_user" UNIQUE ("user_id"),
        CONSTRAINT "chk_pluggy_sync_config_interval" CHECK ("interval_hours" IN (1, 6, 12, 24)),
        CONSTRAINT "chk_pluggy_sync_config_status" CHECK ("status" IN ('active', 'needs_attention'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_sync_config_due" ON "banking"."pluggy_sync_config" ("enabled", "next_run_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_sync_item" (
        "id" uuid PRIMARY KEY,
        "user_id" uuid NOT NULL,
        "config_id" uuid NOT NULL REFERENCES "banking"."pluggy_sync_config" ("id"),
        "pluggy_item_id" uuid NOT NULL,
        "institution_name" varchar(120) NOT NULL,
        "status" varchar(24) NOT NULL DEFAULT 'active',
        "status_reason" varchar(64),
        "last_success_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "removed_at" timestamptz,
        CONSTRAINT "chk_pluggy_sync_item_status" CHECK ("status" IN ('active', 'needs_attention', 'removed'))
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pluggy_sync_item_user_item" ON "banking"."pluggy_sync_item" ("user_id", "pluggy_item_id") WHERE "status" <> 'removed'`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_sync_item_config" ON "banking"."pluggy_sync_item" ("config_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_sync_account_link" (
        "id" uuid PRIMARY KEY,
        "user_id" uuid NOT NULL,
        "item_id" uuid NOT NULL REFERENCES "banking"."pluggy_sync_item" ("id"),
        "pluggy_account_id" uuid NOT NULL,
        "pluggy_account_type" varchar(8) NOT NULL,
        "name" varchar(120) NOT NULL,
        "masked_number" varchar(32),
        "currency_code" char(3) NOT NULL,
        "target_kind" varchar(16) NOT NULL,
        "api_account_id" uuid,
        "api_credit_card_id" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_pluggy_link_account_type" CHECK ("pluggy_account_type" IN ('BANK', 'CREDIT')),
        CONSTRAINT "chk_pluggy_link_target_kind" CHECK ("target_kind" IN ('account', 'credit_card', 'ignored')),
        CONSTRAINT "chk_pluggy_link_target" CHECK (
          ("target_kind" = 'account' AND "api_account_id" IS NOT NULL AND "api_credit_card_id" IS NULL AND "pluggy_account_type" = 'BANK')
          OR ("target_kind" = 'credit_card' AND "api_credit_card_id" IS NOT NULL AND "api_account_id" IS NULL AND "pluggy_account_type" = 'CREDIT')
          OR ("target_kind" = 'ignored' AND "api_account_id" IS NULL AND "api_credit_card_id" IS NULL)
        )
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pluggy_link_user_pluggy_account" ON "banking"."pluggy_sync_account_link" ("user_id", "pluggy_account_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pluggy_link_user_api_account" ON "banking"."pluggy_sync_account_link" ("user_id", "api_account_id") WHERE "api_account_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pluggy_link_user_api_card" ON "banking"."pluggy_sync_account_link" ("user_id", "api_credit_card_id") WHERE "api_credit_card_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_link_item" ON "banking"."pluggy_sync_account_link" ("item_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_imported_transaction" (
        "id" uuid PRIMARY KEY,
        "user_id" uuid NOT NULL,
        "link_id" uuid NOT NULL REFERENCES "banking"."pluggy_sync_account_link" ("id"),
        "pluggy_transaction_id" uuid NOT NULL,
        "transactions_ms_id" uuid NOT NULL,
        "transaction_date" date NOT NULL,
        "fingerprint" char(64) NOT NULL,
        "description" varchar(120),
        "amount" numeric(18, 2),
        "type" varchar(8),
        "state" varchar(16) NOT NULL DEFAULT 'active',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_pluggy_imported_state" CHECK ("state" IN ('active', 'removed', 'diverged', 'deleted_by_user'))
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_pluggy_imported_user_tx" ON "banking"."pluggy_imported_transaction" ("user_id", "pluggy_transaction_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_imported_link" ON "banking"."pluggy_imported_transaction" ("link_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_import_run" (
        "id" uuid PRIMARY KEY,
        "user_id" uuid NOT NULL,
        "trigger" varchar(16) NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'running',
        "started_at" timestamptz NOT NULL DEFAULT now(),
        "finished_at" timestamptz,
        "imported_count" int NOT NULL DEFAULT 0,
        "updated_count" int NOT NULL DEFAULT 0,
        "removed_count" int NOT NULL DEFAULT 0,
        "duplicate_count" int NOT NULL DEFAULT 0,
        "error_count" int NOT NULL DEFAULT 0,
        "error_code" varchar(64),
        "error_message" varchar(500),
        CONSTRAINT "chk_pluggy_run_trigger" CHECK ("trigger" IN ('scheduled', 'manual')),
        CONSTRAINT "chk_pluggy_run_status" CHECK ("status" IN ('running', 'success', 'partial', 'failed'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_run_user_started" ON "banking"."pluggy_import_run" ("user_id", "started_at" DESC)`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_import_run_item" (
        "id" uuid PRIMARY KEY,
        "run_id" uuid NOT NULL REFERENCES "banking"."pluggy_import_run" ("id") ON DELETE CASCADE,
        "item_id" uuid NOT NULL REFERENCES "banking"."pluggy_sync_item" ("id"),
        "user_id" uuid NOT NULL,
        "status" varchar(16) NOT NULL,
        "refresh_requested" boolean NOT NULL DEFAULT false,
        "refresh_outcome" varchar(24),
        "window_from" date NOT NULL,
        "window_to" date NOT NULL,
        "imported_count" int NOT NULL DEFAULT 0,
        "updated_count" int NOT NULL DEFAULT 0,
        "removed_count" int NOT NULL DEFAULT 0,
        "duplicate_count" int NOT NULL DEFAULT 0,
        "error_count" int NOT NULL DEFAULT 0,
        "error_code" varchar(64),
        "error_message" varchar(500),
        CONSTRAINT "chk_pluggy_run_item_status" CHECK ("status" IN ('success', 'failed', 'skipped'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_run_item_run" ON "banking"."pluggy_import_run_item" ("run_id")`,
    );

    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_import_run_entry" (
        "id" uuid PRIMARY KEY,
        "run_id" uuid NOT NULL REFERENCES "banking"."pluggy_import_run" ("id") ON DELETE CASCADE,
        "run_item_id" uuid NOT NULL REFERENCES "banking"."pluggy_import_run_item" ("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL,
        "action" varchar(24) NOT NULL,
        "pluggy_transaction_id" uuid,
        "transactions_ms_id" uuid,
        "description" varchar(120) NOT NULL,
        "amount" numeric(18,2) NOT NULL,
        "transaction_date" date NOT NULL,
        "type" varchar(8) NOT NULL,
        "category_id" uuid,
        "account_id" uuid,
        "credit_card_id" uuid,
        "reason" varchar(64),
        "installment_number" int,
        "installment_count" int,
        CONSTRAINT "chk_pluggy_entry_action" CHECK ("action" IN ('created', 'updated', 'removed', 'duplicate', 'skipped_user_edited', 'error')),
        CONSTRAINT "chk_pluggy_entry_type" CHECK ("type" IN ('expense', 'income'))
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_entry_run_action" ON "banking"."pluggy_import_run_entry" ("run_id", "action")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_import_run_entry"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_import_run_item"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_import_run"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_imported_transaction"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_sync_account_link"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_sync_item"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "banking"."pluggy_sync_config"`);
  }
}
