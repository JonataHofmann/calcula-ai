import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adiciona `user_edited_at` às transações: preenchida só por ações do usuário (editar, efetivar,
 * desefetivar, recategorizar). A importação agendada do Pluggy usa a coluna para não sobrescrever
 * nem remover linhas que o usuário mexeu (FR-022a). Linhas existentes ficam NULL (sem backfill).
 */
export class AddUserEditedAtToTransactions9200000000000 implements MigrationInterface {
  name = 'AddUserEditedAtToTransactions9200000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD COLUMN "user_edited_at" timestamptz NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "transactions" DROP COLUMN "user_edited_at"`);
  }
}
