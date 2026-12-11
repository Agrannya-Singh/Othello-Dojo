import { z } from 'zod';

const optionalIntFromEnv = (min: number, max: number, fallback: string) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().transform(Number).pipe(z.number().min(min).max(max)).default(fallback)
  );

export const DatabaseConfigSchema = z.object({
  MONGODB_URI: z.string().min(1, 'MongoDB URI is required'),
  MONGODB_DB_NAME: z.string().min(1, 'Database name is required'),
  MONGODB_MAX_POOL_SIZE: optionalIntFromEnv(1, 100, '10'),
  MONGODB_MIN_POOL_SIZE: optionalIntFromEnv(0, 50, '1'),
  MONGODB_MAX_IDLE_TIME_MS: optionalIntFromEnv(1000, 300000, '30000'),
  MONGODB_CONNECT_TIMEOUT_MS: optionalIntFromEnv(1000, 60000, '10000'),
  MONGODB_SOCKET_TIMEOUT_MS: optionalIntFromEnv(1000, 120000, '45000'),
});

export type DatabaseConfig = z.infer<typeof DatabaseConfigSchema>;

function inferDbNameFromUri(uri?: string): string {
  if (!uri) return 'othello_dojo';
  try {
    const parsed = new URL(
      uri.replace(/^mongodb\+srv:\/\//, 'https://').replace(/^mongodb:\/\//, 'http://')
    );
    const pathDb = parsed.pathname.replace(/^\//, '').trim();
    return pathDb || 'othello_dojo';
  } catch {
    return 'othello_dojo';
  }
}

export function getDatabaseConfig(): DatabaseConfig {
  try {
    const rawUri = process.env.MONGODB_URI?.trim();
    const rawDbName = process.env.MONGODB_DB_NAME?.trim();
    return DatabaseConfigSchema.parse({
      MONGODB_URI: rawUri,
      MONGODB_DB_NAME: rawDbName || inferDbNameFromUri(rawUri),
      MONGODB_MAX_POOL_SIZE: process.env.MONGODB_MAX_POOL_SIZE,
      MONGODB_MIN_POOL_SIZE: process.env.MONGODB_MIN_POOL_SIZE,
      MONGODB_MAX_IDLE_TIME_MS: process.env.MONGODB_MAX_IDLE_TIME_MS,
      MONGODB_CONNECT_TIMEOUT_MS: process.env.MONGODB_CONNECT_TIMEOUT_MS,
      MONGODB_SOCKET_TIMEOUT_MS: process.env.MONGODB_SOCKET_TIMEOUT_MS,
    });
  } catch (error) {
    console.error('Database configuration error:', error);
    throw new Error('Invalid database configuration. Please check your environment variables.');
  }
}
