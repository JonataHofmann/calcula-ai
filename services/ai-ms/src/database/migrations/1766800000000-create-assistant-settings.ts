import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Schema `ai`: persona editável do assistente por usuário (texto do próprio usuário). */
export class CreateAssistantSettings1766800000000 implements MigrationInterface {
  name = 'CreateAssistantSettings1766800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "ai"."assistant_settings" (
        "user_id" varchar PRIMARY KEY,
        "persona" text NOT NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ai"."assistant_settings"`);
  }
}
