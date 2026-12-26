import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Schema `ai`: somente conversas e mensagens do assistente (nenhum dado financeiro). */
export class CreateChatTables1766700000000 implements MigrationInterface {
  name = 'CreateChatTables1766700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS "ai"`);
    await queryRunner.query(`CREATE TYPE "ai"."message_role" AS ENUM ('user', 'assistant')`);
    await queryRunner.query(
      `CREATE TYPE "ai"."message_status" AS ENUM ('complete', 'interrupted', 'failed')`,
    );
    await queryRunner.query(`
      CREATE TABLE "ai"."conversations" (
        "id" uuid PRIMARY KEY,
        "user_id" varchar NOT NULL,
        "title" varchar(80) NOT NULL DEFAULT 'Nova conversa',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_conversations_user_updated" ON "ai"."conversations" ("user_id", "updated_at" DESC)`,
    );
    await queryRunner.query(`
      CREATE TABLE "ai"."messages" (
        "id" uuid PRIMARY KEY,
        "conversation_id" uuid NOT NULL REFERENCES "ai"."conversations" ("id") ON DELETE CASCADE,
        "role" "ai"."message_role" NOT NULL,
        "content" text NOT NULL,
        "status" "ai"."message_status" NOT NULL,
        "client_message_id" uuid NULL,
        "tools_used" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "model" varchar NULL,
        "prompt_tokens" int NULL,
        "completion_tokens" int NULL,
        "error_code" varchar NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "uq_messages_conversation_client_message" UNIQUE ("conversation_id", "client_message_id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_messages_conversation_created" ON "ai"."messages" ("conversation_id", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ai"."messages"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai"."conversations"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "ai"."message_status"`);
    await queryRunner.query(`DROP TYPE IF EXISTS "ai"."message_role"`);
  }
}
