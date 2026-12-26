import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Schema `ai`: flags de ações do assistente por usuário e o registro das ações propostas/
 * executadas (criar despesa/receita/categoria/conta/cartão). `payload` é a requisição ao api já
 * montada pelo servidor (nunca vem do cliente) — por isso o endpoint de confirmar só recebe o id.
 */
export class AddAssistantActions1767000000000 implements MigrationInterface {
  name = 'AddAssistantActions1767000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "ai"."assistant_settings" ADD COLUMN "actions_enabled" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "ai"."assistant_settings" ADD COLUMN "confirm_before_action" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(`
      CREATE TABLE "ai"."assistant_actions" (
        "id" uuid PRIMARY KEY,
        "user_id" varchar NOT NULL,
        "conversation_id" uuid NOT NULL REFERENCES "ai"."conversations" ("id") ON DELETE CASCADE,
        "message_id" uuid NOT NULL,
        "kind" varchar NOT NULL,
        "status" varchar NOT NULL,
        "title" varchar NOT NULL,
        "fields" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "payload" jsonb NOT NULL,
        "result_message" varchar NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "resolved_at" timestamptz NULL
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_assistant_actions_conversation" ON "ai"."assistant_actions" ("conversation_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ai"."assistant_actions"`);
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" DROP COLUMN "confirm_before_action"`);
    await queryRunner.query(`ALTER TABLE "ai"."assistant_settings" DROP COLUMN "actions_enabled"`);
  }
}
