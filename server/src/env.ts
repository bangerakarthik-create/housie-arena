import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
/** server/ directory (works from src/ and dist/). */
export const serverRoot = path.resolve(here, '..');
export const repoRoot = path.resolve(serverRoot, '..');

// Load server/.env then repo/.env without overriding real environment variables.
for (const candidate of [path.join(serverRoot, '.env'), path.join(repoRoot, '.env')]) {
  if (fs.existsSync(candidate)) dotenv.config({ path: candidate, override: false });
}

export interface AppEnv {
  nodeEnv: string;
  port: number;
  logLevel: string;
  databaseUrl: string;
  corsOrigins: string[];
  serveWeb: boolean;
  webDist: string;
  autoPauseOnHostDisconnect: boolean;
}

export function loadEnv(overrides: Partial<AppEnv> = {}): AppEnv {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const corsRaw = process.env.CORS_ORIGIN ?? '*';
  const env: AppEnv = {
    nodeEnv,
    port: Number(process.env.PORT ?? 3000),
    logLevel: process.env.LOG_LEVEL ?? 'info',
    databaseUrl: process.env.DATABASE_URL ?? '',
    corsOrigins: corsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    serveWeb: (process.env.SERVE_WEB ?? 'false').toLowerCase() === 'true',
    webDist: process.env.WEB_DIST
      ? path.resolve(repoRoot, process.env.WEB_DIST)
      : path.join(repoRoot, 'web', 'dist'),
    autoPauseOnHostDisconnect:
      (process.env.AUTO_PAUSE_ON_HOST_DISCONNECT ?? 'true').toLowerCase() !== 'false',
    ...overrides,
  };
  return env;
}
