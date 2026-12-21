import 'reflect-metadata';

import { loadDotEnv } from '@finance/config';
import { DataSource } from 'typeorm';

// Usado pelo CLI do TypeORM (migrations) e pelo seed. O app em runtime configura
// a conexão no AppModule. Sem credencial embutida: tudo vem de DATABASE_URL.
loadDotEnv();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required (set it in the environment or in .env)');
}

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: databaseUrl,
  entities: ['src/modules/**/entities/*.entity.ts'],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: false,
  schema: 'api',
  logging: process.env.NODE_ENV === 'development',
});
