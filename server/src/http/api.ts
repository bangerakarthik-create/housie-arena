import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { Router, type Request } from 'express';
import { buildGameExport, historySummary } from './export.js';
import { RateLimiter } from '../realtime/rateLimit.js';

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  const alt = req.headers['x-session-token'];
  if (typeof alt === 'string' && alt.trim()) return alt.trim();
  return null;
}

/** REST endpoints for history and JSON exports. All require a player token. */
export function createApiRouter(prisma: PrismaClient): Router {
  const router = Router();
  const apiLimiter = new RateLimiter(240, 60_000);

  router.use((req, res, next) => {
    const key = req.ip ?? 'unknown';
    if (!apiLimiter.consume(key)) {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests.' } });
      return;
    }
    next();
  });

  const playerForToken = async (token: string | null) => {
    if (!token) return null;
    return prisma.player.findUnique({ where: { tokenHash: hashToken(token) } });
  };

  // List games accessible through the supplied player tokens.
  router.get('/history', async (req, res, next) => {
    try {
      const raw = typeof req.query.tokens === 'string' ? req.query.tokens : '';
      const tokens = raw
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length >= 16 && t.length <= 200)
        .slice(0, 30);
      const summaries = [];
      for (const token of tokens) {
        const player = await playerForToken(token);
        if (!player) continue;
        const exported = await buildGameExport(prisma, player.gameId, 'summary');
        if (!exported) continue;
        summaries.push({
          ...historySummary(exported),
          myPlayerId: player.id,
          myNickname: player.nickname,
          status: exported.status,
        });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ games: summaries });
    } catch (err) {
      next(err);
    }
  });

  // Full / summary export for one game.
  router.get('/games/:gameId/export', async (req, res, next) => {
    try {
      const player = await playerForToken(extractToken(req));
      if (!player || player.gameId !== req.params.gameId) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this game.' } });
        return;
      }
      const scopeParam = req.query.scope;
      const scope = scopeParam === 'summary' || scopeParam === 'round' ? scopeParam : 'full';
      let roundNumber: number | undefined;
      if (scope === 'round') {
        roundNumber = Number(req.query.round);
        if (!Number.isInteger(roundNumber) || roundNumber < 1) {
          res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'round is required for round export.' } });
          return;
        }
      }
      const exported = await buildGameExport(prisma, player.gameId, scope, roundNumber);
      if (!exported) {
        res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Game not found.' } });
        return;
      }
      if (scope === 'round' && exported.rounds.length === 0) {
        res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Round not found.' } });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(exported);
    } catch (err) {
      next(err);
    }
  });

  // Round export helper: /api/games/:gameId/rounds/:roundNumber/export
  router.get('/games/:gameId/rounds/:roundNumber/export', async (req, res, next) => {
    try {
      const player = await playerForToken(extractToken(req));
      if (!player || player.gameId !== req.params.gameId) {
        res.status(403).json({ error: { code: 'FORBIDDEN', message: 'You do not have access to this game.' } });
        return;
      }
      const roundNumber = Number(req.params.roundNumber);
      if (!Number.isInteger(roundNumber) || roundNumber < 1) {
        res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid round number.' } });
        return;
      }
      const exported = await buildGameExport(prisma, player.gameId, 'round', roundNumber);
      if (!exported || exported.rounds.length === 0) {
        res.status(404).json({ error: { code: 'ROOM_NOT_FOUND', message: 'Round not found.' } });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(exported);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
