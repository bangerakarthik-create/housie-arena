/**
 * Starts a persistent local PostgreSQL for development using embedded
 * binaries. In production use a managed PostgreSQL and DATABASE_URL instead.
 *
 *   npm run db:dev        (keeps running until Ctrl+C)
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { repoRoot } from '../src/env.js';

const port = Number(process.env.PG_PORT ?? 5433);
const databaseDir = path.join(repoRoot, '.pgdata');

async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    user: 'housie',
    password: 'housie',
    persistent: true,
    autoRehydrateSymlinks: true,
    onLog: (message) => process.stdout.write(`[pg] ${message}\n`),
    onError: (message) => process.stderr.write(`[pg:err] ${String(message)}\n`),
  });

  if (!existsSync(path.join(databaseDir, 'PG_VERSION'))) {
    console.log('[dev-db] initialising cluster at', databaseDir);
    await pg.initialise();
  }
  console.log('[dev-db] starting PostgreSQL on port', port);
  await pg.start();
  try {
    await pg.createDatabase('housie');
    console.log('[dev-db] created database "housie"');
  } catch {
    // already exists
  }
  console.log(`[dev-db] ready: postgresql://housie:housie@localhost:${port}/housie`);

  const stop = async () => {
    console.log('[dev-db] stopping');
    try {
      await pg.stop();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  setInterval(() => undefined, 1 << 30);
}

main().catch((err) => {
  console.error('[dev-db] failed', err);
  process.exit(1);
});
