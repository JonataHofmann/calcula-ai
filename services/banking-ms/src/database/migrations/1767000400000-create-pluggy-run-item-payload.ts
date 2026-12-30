import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Raw Pluggy response of each run item (kept 14 days; see PluggyImportRunner). */
export class CreatePluggyRunItemPayload1767000400000 implements MigrationInterface {
  name = 'CreatePluggyRunItemPayload1767000400000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "banking"."pluggy_import_run_item_payload" (
        "run_item_id" uuid PRIMARY KEY REFERENCES "banking"."pluggy_import_run_item" ("id") ON DELETE CASCADE,
        "run_id" uuid NOT NULL REFERENCES "banking"."pluggy_import_run" ("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL,
        "accounts" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_pluggy_payload_user_created" ON "banking"."pluggy_import_run_item_payload" ("user_id", "created_at")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "banking"."pluggy_import_run_item_payload"`);
  }
}
