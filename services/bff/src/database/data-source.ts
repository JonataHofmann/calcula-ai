import 'reflect-metadata';

import { DataSource } from 'typeorm';
import { SessionEntity } from './session.entity';

export const BffDataSource = new DataSource({
  type: 'postgres',
  url: 'postgresql://finance:finance@localhost:5432/finance',
  schema: 'bff',
  entities: [SessionEntity],
  migrations: ['src/database/migrations/*.ts'],
  synchronize: true,
  logging: process.env.NODE_ENV === 'development',
});
