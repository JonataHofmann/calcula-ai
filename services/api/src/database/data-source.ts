import 'reflect-metadata';

import { DataSource } from 'typeorm';

export const AppDataSource = new DataSource({
  type: 'postgres',
  // url: process.env.DATABASE_URL,
  url: 'postgresql://finance:finance@localhost:5432/finance',
  entities: ['src/modules/**/entities/*.entity.ts'],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: false,
  schema: 'api',
  logging: process.env.NODE_ENV === 'development',
});
