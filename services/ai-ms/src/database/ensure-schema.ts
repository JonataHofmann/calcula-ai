import { Client } from 'pg';

/**
 * O TypeORM cria a tabela `migrations` DENTRO do schema configurado antes de rodar a 1ª migration
 * (que é quem cria o schema) — num banco sem o schema `ai` isso falha. Por isso o schema é
 * garantido aqui, antes de o DataSource conectar. Idempotente.
 */
export async function ensureSchema(url: string | undefined, schema: string): Promise<void> {
  if (!url) throw new Error('DATABASE_URL não configurada para o ai-ms');
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error(`schema inválido: ${schema}`);
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  } finally {
    await client.end();
  }
}
