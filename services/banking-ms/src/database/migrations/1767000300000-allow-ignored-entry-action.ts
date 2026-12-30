import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Import log entries gain the `ignored` action (invoice payments are logged, never imported as income). */
export class AllowIgnoredEntryAction1767000300000 implements MigrationInterface {
  name = 'AllowIgnoredEntryAction1767000300000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run_entry" DROP CONSTRAINT "chk_pluggy_entry_action"`);
    await queryRunner.query(
      `ALTER TABLE "banking"."pluggy_import_run_entry" ADD CONSTRAINT "chk_pluggy_entry_action" CHECK ("action" IN ('created', 'updated', 'removed', 'duplicate', 'skipped_user_edited', 'ignored', 'error'))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Rows logged as `ignored` cannot satisfy the old constraint: drop them (log-only, re-created on the next run).
    await queryRunner.query(`DELETE FROM "banking"."pluggy_import_run_entry" WHERE "action" = 'ignored'`);
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run_entry" DROP CONSTRAINT "chk_pluggy_entry_action"`);
    await queryRunner.query(
      `ALTER TABLE "banking"."pluggy_import_run_entry" ADD CONSTRAINT "chk_pluggy_entry_action" CHECK ("action" IN ('created', 'updated', 'removed', 'duplicate', 'skipped_user_edited', 'error'))`,
    );
  }
}
