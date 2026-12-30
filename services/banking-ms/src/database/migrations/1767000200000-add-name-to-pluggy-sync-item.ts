import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Optional user-given label for a Pluggy item (falls back to the institution name when null). */
export class AddNameToPluggySyncItem1767000200000 implements MigrationInterface {
  name = 'AddNameToPluggySyncItem1767000200000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_sync_item" ADD COLUMN "name" varchar(80)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "banking"."pluggy_sync_item" DROP COLUMN "name"`);
  }
}
