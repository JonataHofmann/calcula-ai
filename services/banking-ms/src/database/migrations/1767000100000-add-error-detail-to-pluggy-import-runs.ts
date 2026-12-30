import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Technical, sanitized detail of a failed import (HTTP status, Pluggy message, network cause). Never holds secrets. */
export class AddErrorDetailToPluggyImportRuns1767000100000 implements MigrationInterface {
  name = 'AddErrorDetailToPluggyImportRuns1767000100000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run" ADD COLUMN "error_detail" varchar(1000)`);
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run_item" ADD COLUMN "error_detail" varchar(1000)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run_item" DROP COLUMN "error_detail"`);
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_import_run" DROP COLUMN "error_detail"`);
  }
}
