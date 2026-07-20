import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { config } from '../config.mjs';
import * as schema from './schema.mjs';

const queryClient = postgres(config.databaseUrl, {
  max: config.isProduction ? 10 : 5,
});

export const db = drizzle(queryClient, { schema });

export async function checkDatabaseConnection() {
  await queryClient`select 1`;
}

export async function closeDatabaseConnection() {
  await queryClient.end({ timeout: 5 });
}
