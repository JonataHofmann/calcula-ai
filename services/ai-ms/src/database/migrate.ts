import 'reflect-metadata';
import { AiMsDataSource } from './data-source';
import { ensureSchema } from './ensure-schema';

/** CLI: `pnpm --filter @finance/ai-ms migration:run` (garante o schema `ai` e roda as pendentes). */
async function main(): Promise<void> {
  await ensureSchema(process.env.DATABASE_URL, 'ai');
  await AiMsDataSource.initialize();
  const ran = await AiMsDataSource.runMigrations();
  console.log(`migrations aplicadas: ${ran.map((m) => m.name).join(', ') || '(nenhuma pendente)'}`);
  await AiMsDataSource.destroy();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
