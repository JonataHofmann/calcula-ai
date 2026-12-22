import 'reflect-metadata';

import { loadDotEnv } from '@finance/config';
import { DataSource } from 'typeorm';
import { SessionEntity } from './session.entity';

// Usado pelo CLI do TypeORM (migrations). O app em runtime configura a conexão
// no AppModule. Sem credencial embutida: tudo vem de DATABASE_URL.
loadDotEnv();

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is required (set it in the environment or in .env)');
}

export const BffDataSource = new DataSource({
  type: 'postgres',
  url: databaseUrl,
  schema: 'bff',
  entities: [SessionEntity],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: true,
  logging: process.env.NODE_ENV === 'development',
});
