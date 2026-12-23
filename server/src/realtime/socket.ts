import type { Server as IOServer, Socket } from 'socket.io';
import { z } from 'zod';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  type ErrorPayload,
} from '@housie/shared';
import type { Logger } from '../logger.js';
import { errorPayload, ServiceError } from '../service/errors.js';
import type { RoomService } from '../service/roomService.js';
import { playerChannel, roomChannel, type Broadcaster } from './broadcaster.js';
import { RateLimiter } from './rateLimit.js';

interface SocketAuth {
  gameId: string;
  playerId: string;
}

type AckFn = (response: unknown) => void;

const schemas = {
  create: z.object({ nickname: z.unknown() }),
  join: z.object({ roomCode: z.unknown(), nickname: z.unknown() }),
  config: z.object({ config: z.unknown() }),
  ready: z.object({ ready: z.boolean() }),
  call: z.object({ idempotencyKey: z.string().min(8).max(100).optional() }),
  mode: z.object({ mode: z.string(), intervalSec: z.number() }),
  mark: z.object({ number: z.number().int() }),
  claim: z.object({
    prizeType: z.string(),
    idempotencyKey: z.string().min(8).max(100).optional(),
  }),
  chat: z.object({
    content: z.unknown(),
    idempotencyKey: z.string().min(8).max(100).optional(),
  }),
  mute: z.object({ playerId: z.string(), muted: z.boolean() }),
  kick: z.object({ playerId: z.string() }),
};

function parse<T>(schema: z.ZodType<T>, payload: unknown): T {
  const result = schema.safeParse(payload ?? {});
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ServiceError('VALIDATION_ERROR', issue ? `${issue.path.join('.') || 'Input'}: ${issue.message}` : 'Invalid input');
  }
  return result.data;
}

export function registerSocketHandlers(io: IOServer, service: RoomService, logger: Logger): void {
  const broadcaster: Broadcaster = {
    toRoom(gameId, event, payload) {
      io.to(roomChannel(gameId)).emit(event, payload);
    },
    toPlayer(_gameId, playerId, event, payload) {
      io.to(playerChannel(playerId)).emit(event, payload);
    },
    disconnectPlayer(_gameId, playerId, payload: ErrorPayload) {
      io.to(playerChannel(playerId)).emit(SERVER_EVENTS.ERROR_NOTIFICATION, payload);
      io.in(playerChannel(playerId)).disconnectSockets(true);
    },
  };
  service.setBroadcaster(broadcaster);

  io.on('connection', (socket: Socket) => {
    const generalLimiter = new RateLimiter(400, 10_000);
    const callLimiter = new RateLimiter(200, 5_000);
    const claimLimiter = new RateLimiter(30, 10_000);

    const fail = (ack: AckFn | undefined, err: unknown, eventName: string) => {
      const payload = errorPayload(err);
      if (!(err instanceof ServiceError)) {
        logger.error({ err, eventName }, 'unhandled socket handler error');
      }
      if (ack) ack({ ok: false, error: payload });
      else socket.emit(SERVER_EVENTS.ERROR_NOTIFICATION, payload);
    };

    const guard = (eventName: string, limiter: RateLimiter | null = generalLimiter) => {
      if (!generalLimiter.consume('all')) {
        throw new ServiceError('RATE_LIMITED', 'Too many requests. Slow down.');
      }
      if (limiter && !limiter.consume('event')) {
        throw new ServiceError('RATE_LIMITED', 'Too many requests. Slow down.');
      }
      void eventName;
    };

    const auth = (): SocketAuth => {
      const a = socket.data.auth as SocketAuth | undefined;
      if (!a) throw new ServiceError('NOT_AUTHENTICATED', 'Join or create a room first.');
      return a;
    };

    const attach = async (gameId: string, playerId: string): Promise<Record<string, unknown>> => {
      if (socket.data.auth) {
        const prev = socket.data.auth as SocketAuth;
        if (prev.gameId !== gameId || prev.playerId !== playerId) {
          throw new ServiceError('INVALID_STATE', 'This connection is already in another room.');
        }
      }
      socket.data.auth = { gameId, playerId } satisfies SocketAuth;
      await socket.join(roomChannel(gameId));
      await socket.join(playerChannel(playerId));
      const state = await service.attachSocket(gameId, playerId, socket.id);
      socket.emit(SERVER_EVENTS.ROOM_STATE_UPDATE, { state });
      return { state };
    };

    // Automatic session restore when the client connects with a stored token.
    const handshakeToken = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof handshakeToken === 'string' && handshakeToken.length > 0) {
      void (async () => {
        try {
          const session = await service.authenticateToken(handshakeToken);
          if (!session) {
            socket.emit(SERVER_EVENTS.ERROR_NOTIFICATION, {
              code: 'NOT_AUTHENTICATED',
              message: 'Your session is no longer valid. Please join the room again.',
            } satisfies ErrorPayload);
            return;
          }
          await attach(session.gameId, session.playerId);
        } catch (err) {
          if (!(err instanceof ServiceError) || err.code !== 'INVALID_STATE') {
            logger.error({ err }, 'session restore failed');
          }
          socket.emit(SERVER_EVENTS.ERROR_NOTIFICATION, errorPayload(err));
        }
      })();
    }

    socket.on(CLIENT_EVENTS.ROOM_CREATE, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('room:create');
        const data = parse(schemas.create, payload);
        if (socket.data.auth) throw new ServiceError('INVALID_STATE', 'You are already in a room.');
        const session = await service.createRoom(data.nickname);
        const { state } = await attach(session.gameId, session.playerId);
        socket.emit(SERVER_EVENTS.ROOM_CREATED, { state });
        ack?.({ ok: true, token: session.token, playerId: session.playerId, state });
      } catch (err) {
        fail(ack, err, 'room:create');
      }
    });

    socket.on(CLIENT_EVENTS.ROOM_JOIN, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('room:join');
        const data = parse(schemas.join, payload);
        if (socket.data.auth) throw new ServiceError('INVALID_STATE', 'You are already in a room.');
        const session = await service.joinRoom(data.roomCode, data.nickname);
        const { state } = await attach(session.gameId, session.playerId);
        socket.emit(SERVER_EVENTS.ROOM_JOINED, { state });
        ack?.({ ok: true, token: session.token, playerId: session.playerId, state });
      } catch (err) {
        fail(ack, err, 'room:join');
      }
    });

    socket.on(CLIENT_EVENTS.ROOM_LEAVE, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('room:leave');
        const a = auth();
        await service.leaveRoom(a.gameId, a.playerId);
        socket.emit(SERVER_EVENTS.ROOM_STATE_UPDATE, { state: await service.sync(a.gameId, a.playerId) });
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'room:leave');
      }
    });

    socket.on(CLIENT_EVENTS.PLAYER_READY, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('player:ready');
        const a = auth();
        const data = parse(schemas.ready, payload);
        await service.setReady(a.gameId, a.playerId, data.ready);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'player:ready');
      }
    });

    socket.on(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('room:update-config');
        const a = auth();
        const data = parse(schemas.config, payload);
        const config = await service.updateConfig(a.gameId, a.playerId, data.config);
        ack?.({ ok: true, config });
      } catch (err) {
        fail(ack, err, 'room:update-config');
      }
    });

    socket.on(CLIENT_EVENTS.GAME_START, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('game:start');
        const a = auth();
        await service.startGame(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'game:start');
      }
    });

    socket.on(CLIENT_EVENTS.NUMBER_CALL, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('number:call', callLimiter);
        const a = auth();
        const data = parse(schemas.call, payload);
        const result = await service.callNumber(a.gameId, a.playerId, data.idempotencyKey);
        ack?.(result);
      } catch (err) {
        fail(ack, err, 'number:call');
      }
    });

    socket.on(CLIENT_EVENTS.NUMBER_MODE_CHANGE, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('number:mode-change');
        const a = auth();
        const data = parse(schemas.mode, payload);
        await service.setCallMode(a.gameId, a.playerId, data.mode, data.intervalSec);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'number:mode-change');
      }
    });

    socket.on(CLIENT_EVENTS.GAME_PAUSE, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('game:pause');
        const a = auth();
        await service.pauseGame(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'game:pause');
      }
    });

    socket.on(CLIENT_EVENTS.GAME_RESUME, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('game:resume');
        const a = auth();
        await service.resumeGame(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'game:resume');
      }
    });

    const handleMark = async (payload: unknown, ack: AckFn | undefined, marked: boolean) => {
      try {
        guard(marked ? 'ticket:mark' : 'ticket:unmark');
        const a = auth();
        const data = parse(schemas.mark, payload);
        const ticket = await service.setMark(a.gameId, a.playerId, data.number, marked);
        ack?.({ ok: true, ticket });
      } catch (err) {
        fail(ack, err, marked ? 'ticket:mark' : 'ticket:unmark');
      }
    };
    socket.on(CLIENT_EVENTS.TICKET_MARK, (p: unknown, ack?: AckFn) => void handleMark(p, ack, true));
    socket.on(CLIENT_EVENTS.TICKET_UNMARK, (p: unknown, ack?: AckFn) => void handleMark(p, ack, false));

    socket.on(CLIENT_EVENTS.PRIZE_CLAIM, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('prize:claim', claimLimiter);
        const a = auth();
        const data = parse(schemas.claim, payload);
        const result = await service.claimPrize(a.gameId, a.playerId, data.prizeType, data.idempotencyKey);
        ack?.({ ok: true, ...result });
      } catch (err) {
        fail(ack, err, 'prize:claim');
      }
    });

    socket.on(CLIENT_EVENTS.ROUND_END, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('round:end');
        const a = auth();
        await service.endRound(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'round:end');
      }
    });

    socket.on(CLIENT_EVENTS.ROUND_START, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('round:start');
        const a = auth();
        await service.startNextRound(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'round:start');
      }
    });

    socket.on(CLIENT_EVENTS.GAME_END, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('game:end');
        const a = auth();
        await service.endGame(a.gameId, a.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'game:end');
      }
    });

    socket.on(CLIENT_EVENTS.CHAT_SEND, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('chat:send');
        const a = auth();
        const data = parse(schemas.chat, payload);
        const message = await service.sendChat(a.gameId, a.playerId, data.content, data.idempotencyKey);
        ack?.({ ok: true, message });
      } catch (err) {
        fail(ack, err, 'chat:send');
      }
    });

    socket.on(CLIENT_EVENTS.HOST_MUTE, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('host:mute');
        const a = auth();
        const data = parse(schemas.mute, payload);
        await service.setMuted(a.gameId, a.playerId, data.playerId, data.muted);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'host:mute');
      }
    });

    socket.on(CLIENT_EVENTS.HOST_KICK, async (payload: unknown, ack?: AckFn) => {
      try {
        guard('host:kick');
        const a = auth();
        const data = parse(schemas.kick, payload);
        await service.kickPlayer(a.gameId, a.playerId, data.playerId);
        ack?.({ ok: true });
      } catch (err) {
        fail(ack, err, 'host:kick');
      }
    });

    socket.on(CLIENT_EVENTS.GAME_SYNC_REQUEST, async (_payload: unknown, ack?: AckFn) => {
      try {
        guard('game:sync-request');
        const a = auth();
        const state = await service.sync(a.gameId, a.playerId);
        socket.emit(SERVER_EVENTS.ROOM_STATE_UPDATE, { state });
        ack?.({ ok: true, state });
      } catch (err) {
        fail(ack, err, 'game:sync-request');
      }
    });

    socket.on('disconnect', (reason) => {
      const a = socket.data.auth as SocketAuth | undefined;
      if (!a) return;
      service.detachSocket(a.gameId, a.playerId, socket.id).catch((err) => {
        logger.error({ err, reason }, 'socket detach failed');
      });
    });
  });
}
