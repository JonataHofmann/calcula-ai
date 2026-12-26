import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Schema `ai`: modelo do chat por usuário; persona passa a ser opcional (null = padrão). */
export class AddAssistantModel1766900000000 implements MigrationInterface {
  name = 'AddAssistantModel1766900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" ADD COLUMN "model" varchar`);
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" ALTER COLUMN "persona" DROP NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM "ai"."assistant_settings" WHERE "persona" IS NULL`);
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" ALTER COLUMN "persona" SET NOT NULL`);
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" DROP COLUMN "model"`);
  }
}
