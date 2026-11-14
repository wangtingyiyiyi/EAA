import { PrismaClient } from '@prisma/client';

// Explicit lifetime: callers own $disconnect(); importing this module never connects.
export function createDatabaseClient(databaseUrl: string): PrismaClient {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use PostgreSQL');
  }
  return new PrismaClient({ datasources: { db: { url: databaseUrl } } });
}
