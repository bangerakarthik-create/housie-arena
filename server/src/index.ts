import { loadEnv } from './env.js';
import { createLogger } from './logger.js';
import { createHousieServer } from './server.js';

async function main() {
  const env = loadEnv();
  const logger = createLogger(env.logLevel);
  if (!env.databaseUrl) {
    logger.fatal('DATABASE_URL is not set');
    process.exit(1);
  }
  const server = await createHousieServer({
    databaseUrl: env.databaseUrl,
    corsOrigins: env.corsOrigins.includes('*') ? '*' : env.corsOrigins,
    serveWeb: env.serveWeb,
    webDist: env.webDist,
    logger,
    autoPauseOnHostDisconnect: env.autoPauseOnHostDisconnect,
  });
  const port = await server.listen(env.port);
  logger.info(
    { port, nodeEnv: env.nodeEnv, serveWeb: env.serveWeb, cors: env.corsOrigins.join(',') || '*' },
    'Housie Arena server listening',
  );

  const stop = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Fatal startup error', err);
  process.exit(1);
});
