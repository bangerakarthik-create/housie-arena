import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { Server as IOServer } from 'socket.io';
import { PrismaClient } from '@prisma/client';
import type { Logger } from './logger.js';
import { createLogger } from './logger.js';
import { createApiRouter } from './http/api.js';
import { registerSocketHandlers } from './realtime/socket.js';
import { RoomService } from './service/roomService.js';

export interface CreateServerOptions {
  databaseUrl: string;
  corsOrigins?: string[] | '*';
  serveWeb?: boolean;
  webDist?: string;
  logger?: Logger;
  autoPauseOnHostDisconnect?: boolean;
  autoIntervals?: readonly number[];
  prisma?: PrismaClient;
}

export interface HousieServer {
  app: express.Express;
  httpServer: http.Server;
  io: IOServer;
  service: RoomService;
  prisma: PrismaClient;
  logger: Logger;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

function originAllowed(origin: string | undefined, allowed: string[] | '*'): boolean {
  if (!origin) return true; // same-origin, curl, native apps
  if (allowed === '*') return true;
  return allowed.includes(origin);
}

export async function createHousieServer(options: CreateServerOptions): Promise<HousieServer> {
  const logger = options.logger ?? createLogger();
  const prisma =
    options.prisma ?? new PrismaClient({ datasourceUrl: options.databaseUrl, log: ['warn', 'error'] });
  const ownsPrisma = !options.prisma;
  const corsOrigins: string[] | '*' = options.corsOrigins ?? '*';
  const allowedList = corsOrigins === '*' ? '*' : corsOrigins;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  app.use(
    cors({
      origin(origin, cb) {
        cb(null, originAllowed(origin, allowedList));
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-Token'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  const startedAt = Date.now();
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'housie-arena',
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ready', database: 'up' });
    } catch {
      res.status(503).json({ status: 'not-ready', database: 'down' });
    }
  });

  const service = new RoomService({
    prisma,
    logger,
    autoPauseOnHostDisconnect: options.autoPauseOnHostDisconnect,
    autoIntervals: options.autoIntervals,
  });

  app.use('/api', createApiRouter(prisma));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Endpoint not found.' } });
  });

  const httpServer = http.createServer(app);
  const io = new IOServer(httpServer, {
    path: '/socket.io',
    serveClient: false,
    transports: ['websocket', 'polling'],
    httpCompression: false,
    maxHttpBufferSize: 100_000,
    pingInterval: 20_000,
    pingTimeout: 15_000,
    connectionStateRecovery: {
      maxDisconnectionDuration: 2 * 60 * 1000,
      skipMiddlewares: true,
    },
    cors: {
      origin(origin, cb) {
        cb(null, originAllowed(origin, allowedList));
      },
      methods: ['GET', 'POST'],
    },
  });

  // Validate the Origin header for WebSocket upgrades as well.
  io.engine.on('initial_headers', (headers, req) => {
    const origin = req.headers.origin;
    if (origin && !originAllowed(origin, allowedList)) {
      // Engine.IO already applied the CORS callback; this is a second layer
      // for transports that skip CORS checks.
      delete headers['access-control-allow-origin'];
    }
  });

  registerSocketHandlers(io, service, logger);

  // Serve the built web client (single-service deployment).
  if (options.serveWeb && options.webDist && fs.existsSync(path.join(options.webDist, 'index.html'))) {
    const webDist = options.webDist;
    app.use(
      express.static(webDist, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
          else if (/\/assets\//.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/socket.io') ||
        req.path === '/health' ||
        req.path === '/ready'
      ) {
        next();
        return;
      }
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    logger.error({ err }, 'http request failed');
    if (res.headersSent) return;
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' } });
  });

  const server: HousieServer = {
    app,
    httpServer,
    io,
    service,
    prisma,
    logger,
    listen(port: number, host = '0.0.0.0') {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, () => {
          const addr = httpServer.address();
          resolve(typeof addr === 'object' && addr ? addr.port : port);
        });
      });
    },
    async close() {
      await service.shutdown();
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
      });
      if (httpServer.listening) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      if (ownsPrisma) await prisma.$disconnect();
    },
  };
  return server;
}
