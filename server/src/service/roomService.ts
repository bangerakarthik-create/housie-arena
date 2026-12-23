import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  AUTO_INTERVALS,
  CHAT_HISTORY_LIMIT,
  CHAT_HISTORY_PAGE,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  NUMBER_MAX,
  ROOM_CODE_LENGTH,
  SERVER_EVENTS,
  defaultGameConfig,
  type BroadcastState,
  type CallMode,
  type ChatCategory,
  type ChatMessageView,
  type ClaimAck,
  type ErrorCode,
  type GameCompletedPayload,
  type GameConfig,
  type GameInfoView,
  type GameState,
  type GameStatus,
  type NumberAnnouncedPayload,
  type NumberCallAck,
  type PauseReason,
  type PlayerView,
  type PrizeAwardedPayload,
  type PrizeType,
  type PrizeView,
  type Role,
  type RoundCompletedPayload,
  type RoundEndReason,
  type RoundResults,
  type RoundStartedPayload,
  type RoundStatus,
  type RoundView,
  type SelfView,
  type StateUpdatePayload,
  type TicketGrid,
  type TicketStateUpdatePayload,
  type TicketView,
  type WinnerView,
} from '@housie/shared';
import {
  normalizeNickname,
  normalizeRoomCode,
  normalizeStoredConfig,
  parseGameConfig,
  sanitizeChatContent,
} from '../game/config.js';
import { pickUncalledNumber } from '../game/numbers.js';
import { evaluatePrize } from '../game/prizes.js';
import { generateTicket, ticketNumbers, validateTicket } from '../game/tickets.js';
import { buildFinalResults, loadGameForExport } from '../http/export.js';
import { noopBroadcaster, type Broadcaster } from '../realtime/broadcaster.js';
import { Mutex, RateLimiter } from '../realtime/rateLimit.js';
import type { Logger } from '../logger.js';
import { ServiceError } from './errors.js';

/* ------------------------------------------------------------------ */
/* Runtime state                                                       */
/* ------------------------------------------------------------------ */

type RuntimePlayer = {
  id: string;
  label: string;
  nickname: string;
  role: Role;
  isReady: boolean;
  isConnected: boolean;
  isMuted: boolean;
  isRemoved: boolean;
  joinedAt: Date;
  lastSeenAt: Date;
};

type RuntimeTicket = {
  id: string;
  playerId: string;
  grid: TicketGrid;
  marks: Set<number>;
};

type RuntimeWinner = WinnerView;

type RuntimePrize = {
  id: string;
  type: PrizeType;
  name: string;
  enabled: boolean;
  maxWinners: number;
  sharedWinners: boolean;
  mandatory: boolean;
  winningSeq: number | null;
  awardedAt: string | null;
  winners: RuntimeWinner[];
  winnerPlayerIds: Set<string>;
};

type RuntimeCalled = { number: number; sequence: number; calledAt: string };

type RuntimeRound = {
  id: string;
  roundNumber: number;
  status: RoundStatus;
  pauseReason: PauseReason | null;
  endReason: RoundEndReason | null;
  callMode: CallMode;
  autoIntervalSec: number;
  startedAt: string;
  endedAt: string | null;
  called: RuntimeCalled[];
  calledSet: Set<number>;
  seqByNumber: Map<number, number>;
  prizes: RuntimePrize[];
  prizeByType: Map<string, RuntimePrize>;
  tickets: Map<string, RuntimeTicket>;
};

interface RuntimeState {
  id: string;
  code: string;
  status: GameStatus;
  hostPlayerId: string | null;
  config: GameConfig;
  stateVersion: number;
  eventSequence: number;
  chatSequence: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  players: RuntimePlayer[];
  round: RuntimeRound | null;
  roundCount: number;
  chat: ChatMessageView[];
}

interface RoomHandle {
  state: RuntimeState;
  sockets: Map<string, Set<string>>;
  timer: NodeJS.Timeout | null;
  mutex: Mutex;
  loadedAt: number;
}

export interface NewSession {
  token: string;
  playerId: string;
  gameId: string;
  code: string;
}

export interface AuthenticatedSession {
  gameId: string;
  playerId: string;
  role: Role;
}

export interface RoomServiceOptions {
  prisma: PrismaClient;
  logger: Logger;
  autoPauseOnHostDisconnect?: boolean;
  autoIntervals?: readonly number[];
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  }
  return out;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function newToken(): string {
  return randomBytes(32).toString('base64url');
}

function iso(d: Date): string;
function iso(d: Date | null): string | null;
function iso(d: Date | null): string | null {
  return d ? d.toISOString() : null;
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

/* ------------------------------------------------------------------ */
/* Service                                                             */
/* ------------------------------------------------------------------ */

export class RoomService {
  private readonly prisma: PrismaClient;
  private readonly logger: Logger;
  private readonly autoPauseOnHostDisconnect: boolean;
  private readonly autoIntervals: readonly number[];
  private broadcaster: Broadcaster = noopBroadcaster;
  private handles = new Map<string, Promise<RoomHandle>>();
  private readonly chatLimiter = new RateLimiter(5, 5000);
  private sweepTimer: NodeJS.Timeout;
  private shuttingDown = false;

  constructor(options: RoomServiceOptions) {
    this.prisma = options.prisma;
    this.logger = options.logger;
    this.autoPauseOnHostDisconnect = options.autoPauseOnHostDisconnect ?? true;
    this.autoIntervals = options.autoIntervals ?? AUTO_INTERVALS;
    this.sweepTimer = setInterval(() => this.chatLimiter.sweep(), 60_000);
    this.sweepTimer.unref?.();
  }

  setBroadcaster(broadcaster: Broadcaster): void {
    this.broadcaster = broadcaster;
  }

  /* ---------------------------- lifecycle --------------------------- */

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    clearInterval(this.sweepTimer);
    for (const p of this.handles.values()) {
      try {
        const h = await p;
        this.clearTimer(h);
      } catch {
        /* ignore */
      }
    }
    this.handles.clear();
  }

  private clearTimer(handle: RoomHandle): void {
    if (handle.timer) {
      clearTimeout(handle.timer);
      handle.timer = null;
    }
  }

  private scheduleAuto(handle: RoomHandle): void {
    this.clearTimer(handle);
    if (this.shuttingDown) return;
    const { state } = handle;
    const round = state.round;
    if (state.status !== 'IN_PROGRESS' || !round) return;
    if (round.status !== 'ACTIVE' || round.callMode !== 'AUTO') return;
    if (!this.autoIntervals.includes(round.autoIntervalSec)) return;
    const delay = round.autoIntervalSec * 1000;
    handle.timer = setTimeout(() => {
      handle.timer = null;
      void handle.mutex
        .run(async () => {
          try {
            const r = handle.state.round;
            if (handle.state.status !== 'IN_PROGRESS' || !r) return;
            if (r.status !== 'ACTIVE' || r.callMode !== 'AUTO') return;
            if (this.autoPauseOnHostDisconnect) {
              const host = handle.state.players.find((p) => p.id === handle.state.hostPlayerId);
              if (!host || !host.isConnected) {
                await this.pauseLocked(handle, 'HOST_DISCONNECTED', false);
                return;
              }
            }
            await this.announceNextLocked(handle, null);
          } catch (err) {
            this.logger.error({ err, gameId: handle.state.id }, 'auto number call failed');
            this.scheduleAuto(handle);
          }
        })
        .catch(() => undefined);
    }, delay);
    handle.timer.unref?.();
  }

  private maybeEvict(handle: RoomHandle): void {
    if (handle.state.status !== 'COMPLETED' || handle.sockets.size > 0) return;
    const gameId = handle.state.id;
    const t = setTimeout(() => {
      handle.mutex
        .run(async () => {
          if (handle.state.status === 'COMPLETED' && handle.sockets.size === 0) {
            this.clearTimer(handle);
            this.handles.delete(gameId);
          }
        })
        .catch(() => undefined);
    }, 60_000);
    t.unref?.();
  }

  /* --------------------------- handle load -------------------------- */

  private async getHandle(gameId: string): Promise<RoomHandle> {
    let promise = this.handles.get(gameId);
    if (!promise) {
      promise = this.loadHandle(gameId);
      this.handles.set(gameId, promise);
      promise.catch(() => {
        if (this.handles.get(gameId) === promise) this.handles.delete(gameId);
      });
    }
    return promise;
  }

  private async loadHandle(gameId: string): Promise<RoomHandle> {
    const game = await this.prisma.game.findUnique({
      where: { id: gameId },
      include: {
        players: { orderBy: { label: 'asc' } },
        rounds: {
          orderBy: { roundNumber: 'desc' },
          take: 1,
          include: {
            prizes: {
              include: {
                claims: {
                  where: { status: 'WON' },
                  include: { player: true },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
            tickets: true,
            calledNumbers: { orderBy: { sequence: 'asc' } },
          },
        },
        chatMessages: { orderBy: { sequence: 'desc' }, take: CHAT_HISTORY_LIMIT },
      },
    });
    if (!game) throw new ServiceError('ROOM_NOT_FOUND', 'Room not found.');

    let round: RuntimeRound | null = null;
    const r = game.rounds[0];
    if (r) {
      const prizes: RuntimePrize[] = r.prizes.map((p) => {
        const winners: RuntimeWinner[] = p.claims.map((c) => ({
          playerId: c.playerId,
          nickname: c.player.nickname,
          label: c.player.label,
          completedAtSeq: c.completedAtSeq ?? 0,
          awardedAt: iso(c.createdAt),
        }));
        return {
          id: p.id,
          type: p.type as PrizeType,
          name: p.name,
          enabled: p.enabled,
          maxWinners: p.maxWinners,
          sharedWinners: p.sharedWinners,
          mandatory: p.mandatory,
          winningSeq: p.winningSeq,
          awardedAt: iso(p.awardedAt),
          winners,
          winnerPlayerIds: new Set(winners.map((w) => w.playerId)),
        };
      });
      const called: RuntimeCalled[] = r.calledNumbers.map((c) => ({
        number: c.number,
        sequence: c.sequence,
        calledAt: iso(c.calledAt),
      }));
      const tickets = new Map<string, RuntimeTicket>();
      for (const t of r.tickets) {
        const grid = t.grid as unknown as TicketGrid;
        tickets.set(t.playerId, { id: t.id, playerId: t.playerId, grid, marks: new Set(t.marks) });
      }
      round = {
        id: r.id,
        roundNumber: r.roundNumber,
        status: r.status as RoundStatus,
        pauseReason: (r.pauseReason as PauseReason | null) ?? null,
        endReason: (r.endReason as RoundEndReason | null) ?? null,
        callMode: r.callMode as CallMode,
        autoIntervalSec: r.autoIntervalSec,
        startedAt: iso(r.startedAt),
        endedAt: iso(r.endedAt),
        called,
        calledSet: new Set(called.map((c) => c.number)),
        seqByNumber: new Map(called.map((c) => [c.number, c.sequence])),
        prizes,
        prizeByType: new Map(prizes.map((p) => [p.type, p])),
        tickets,
      };
    }

    const state: RuntimeState = {
      id: game.id,
      code: game.code,
      status: game.status as GameStatus,
      hostPlayerId: game.hostPlayerId,
      config: normalizeStoredConfig(game.config),
      stateVersion: game.stateVersion,
      eventSequence: game.eventSequence,
      chatSequence: game.chatSequence,
      createdAt: iso(game.createdAt),
      startedAt: iso(game.startedAt),
      endedAt: iso(game.endedAt),
      players: game.players.map((p) => ({
        id: p.id,
        label: p.label,
        nickname: p.nickname,
        role: p.role as Role,
        isReady: p.isReady,
        isConnected: false, // connections are re-established when sockets attach
        isMuted: p.isMuted,
        isRemoved: p.isRemoved,
        joinedAt: p.joinedAt,
        lastSeenAt: p.lastSeenAt,
      })),
      round,
      roundCount: game.rounds[0]?.roundNumber ?? 0,
      chat: game.chatMessages
        .slice()
        .reverse()
        .map((m) => ({
          id: m.id,
          playerId: m.playerId,
          nickname: m.nickname,
          category: m.category as ChatCategory,
          content: m.content,
          sequence: m.sequence,
          createdAt: iso(m.createdAt),
        })),
    };

    const handle: RoomHandle = {
      state,
      sockets: new Map(),
      timer: null,
      mutex: new Mutex(),
      loadedAt: Date.now(),
    };

    // After a process restart everyone is disconnected. Persist that fact so
    // the host-disconnect policy is consistent, and reset stale connection flags.
    if (state.status === 'IN_PROGRESS' && game.players.some((p) => p.isConnected)) {
      await this.prisma.player.updateMany({ where: { gameId, isConnected: true }, data: { isConnected: false } });
    }
    return handle;
  }

  /* ---------------------------- auth/views -------------------------- */

  async authenticateToken(token: unknown): Promise<AuthenticatedSession | null> {
    if (typeof token !== 'string' || token.length < 16 || token.length > 200) return null;
    const player = await this.prisma.player.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!player || player.isRemoved) return null;
    try {
      await this.getHandle(player.gameId);
    } catch {
      return null;
    }
    return { gameId: player.gameId, playerId: player.id, role: player.role as Role };
  }

  private selfView(state: RuntimeState, player: RuntimePlayer): SelfView {
    return { playerId: player.id, label: player.label, nickname: player.nickname, role: player.role };
  }

  private playerView(state: RuntimeState, p: RuntimePlayer): PlayerView {
    return {
      id: p.id,
      label: p.label,
      nickname: p.nickname,
      role: p.role,
      isReady: p.isReady,
      isConnected: p.isConnected,
      isMuted: p.isMuted,
      isHost: p.id === state.hostPlayerId,
    };
  }

  private prizeView(p: RuntimePrize): PrizeView {
    return {
      id: p.id,
      type: p.type,
      name: p.name,
      enabled: p.enabled,
      maxWinners: p.maxWinners,
      sharedWinners: p.sharedWinners,
      mandatory: p.mandatory,
      winningSeq: p.winningSeq,
      awardedAt: p.awardedAt,
      winners: p.winners.map((w) => ({ ...w })),
    };
  }

  private roundView(round: RuntimeRound): RoundView {
    return {
      id: round.id,
      roundNumber: round.roundNumber,
      status: round.status,
      pauseReason: round.pauseReason,
      callMode: round.callMode,
      autoIntervalSec: round.autoIntervalSec,
      startedAt: round.startedAt,
      endedAt: round.endedAt,
      endReason: round.endReason,
      calledCount: round.called.length,
      prizes: round.prizes.map((p) => this.prizeView(p)),
      calledNumbers: round.called.map((c) => ({ ...c })),
    };
  }

  private ticketView(t: RuntimeTicket): TicketView {
    return {
      id: t.id,
      playerId: t.playerId,
      grid: t.grid,
      marks: [...t.marks].sort((a, b) => a - b),
      numbers: ticketNumbers(t.grid),
    };
  }

  private gameInfoView(state: RuntimeState): GameInfoView {
    return {
      id: state.id,
      code: state.code,
      status: state.status,
      hostPlayerId: state.hostPlayerId,
      config: state.config,
      stateVersion: state.stateVersion,
      roundCount: state.roundCount,
      createdAt: state.createdAt,
      startedAt: state.startedAt,
      endedAt: state.endedAt,
    };
  }

  private buildBroadcastState(state: RuntimeState): BroadcastState {
    return {
      game: this.gameInfoView(state),
      players: state.players.filter((p) => !p.isRemoved).map((p) => this.playerView(state, p)),
      round: state.round ? this.roundView(state.round) : null,
      chat: state.chat.slice(-CHAT_HISTORY_PAGE),
      serverTime: new Date().toISOString(),
    };
  }

  getState(handle: RoomHandle, playerId: string): GameState {
    const { state } = handle;
    const player = state.players.find((p) => p.id === playerId && !p.isRemoved);
    if (!player) throw new ServiceError('NOT_AUTHENTICATED', 'Session is no longer valid.');
    const ticket = state.round?.tickets.get(playerId);
    return {
      ...this.buildBroadcastState(state),
      you: this.selfView(state, player),
      myTicket: ticket ? this.ticketView(ticket) : null,
    };
  }

  private broadcastState(handle: RoomHandle): void {
    const payload: StateUpdatePayload = { state: this.buildBroadcastState(handle.state) };
    this.broadcaster.toRoom(handle.state.id, SERVER_EVENTS.ROOM_STATE_UPDATE, payload);
  }

  async sync(gameId: string, playerId: string): Promise<GameState> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => this.getState(handle, playerId));
  }

  /* --------------------------- guards/utils ------------------------- */

  private assertHost(handle: RoomHandle, playerId: string): RuntimePlayer {
    const { state } = handle;
    const player = state.players.find((p) => p.id === playerId && !p.isRemoved);
    if (!player) throw new ServiceError('NOT_AUTHENTICATED', 'Session is no longer valid.');
    if (player.role !== 'HOST' || state.hostPlayerId !== playerId) {
      throw new ServiceError('FORBIDDEN', 'Only the host can do that.');
    }
    return player;
  }

  private assertParticipant(handle: RoomHandle, playerId: string): RuntimePlayer {
    const player = handle.state.players.find((p) => p.id === playerId && !p.isRemoved);
    if (!player) throw new ServiceError('NOT_AUTHENTICATED', 'Session is no longer valid.');
    return player;
  }

  private async writeEvent(
    tx: Prisma.TransactionClient,
    gameId: string,
    opts: {
      roundId?: string | null;
      type: string;
      payload: Prisma.InputJsonValue;
      idempotencyKey?: string | null;
      gameData?: Prisma.GameUpdateInput;
    },
  ): Promise<number> {
    const g = await tx.game.update({
      where: { id: gameId },
      data: { ...(opts.gameData ?? {}), eventSequence: { increment: 1 } },
      select: { eventSequence: true },
    });
    await tx.gameEvent.create({
      data: {
        gameId,
        roundId: opts.roundId ?? null,
        type: opts.type,
        payload: opts.payload,
        sequence: g.eventSequence,
        idempotencyKey: opts.idempotencyKey ?? null,
      },
    });
    return g.eventSequence;
  }

  private async systemChatLocked(
    handle: RoomHandle,
    content: string,
    category: ChatCategory = 'SYSTEM_MESSAGE',
    nickname = 'Housie Arena',
  ): Promise<ChatMessageView> {
    const { state } = handle;
    const { message } = await this.prisma.$transaction(async (tx) => {
      const g = await tx.game.update({
        where: { id: state.id },
        data: { chatSequence: { increment: 1 } },
        select: { chatSequence: true },
      });
      const msg = await tx.chatMessage.create({
        data: {
          gameId: state.id,
          playerId: null,
          nickname,
          category,
          content,
          sequence: g.chatSequence,
        },
      });
      return { message: msg };
    });
    state.chatSequence += 1;
    const view: ChatMessageView = {
      id: message.id,
      playerId: null,
      nickname: message.nickname,
      category: message.category as ChatCategory,
      content: message.content,
      sequence: message.sequence,
      createdAt: iso(message.createdAt),
    };
    state.chat.push(view);
    if (state.chat.length > CHAT_HISTORY_LIMIT) state.chat.splice(0, state.chat.length - CHAT_HISTORY_LIMIT);
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.CHAT_MESSAGE, { message: view });
    return view;
  }

  /* ---------------------------- room create ------------------------- */

  async createRoom(rawNickname: unknown): Promise<NewSession> {
    let nickname: string;
    try {
      nickname = normalizeNickname(rawNickname);
    } catch (e) {
      throw new ServiceError('VALIDATION_ERROR', (e as Error).message);
    }
    const config = defaultGameConfig();

    for (let attempt = 0; attempt < 12; attempt++) {
      const code = generateRoomCode();
      const token = newToken();
      try {
        const result = await this.prisma.$transaction(async (tx) => {
          const game = await tx.game.create({
            data: {
              code,
              config: config as unknown as Prisma.InputJsonValue,
              stateVersion: 0,
            },
          });
          const player = await tx.player.create({
            data: {
              gameId: game.id,
              label: 'PLAYER-001',
              nickname,
              role: 'HOST',
              tokenHash: hashToken(token),
            },
          });
          await tx.game.update({ where: { id: game.id }, data: { hostPlayerId: player.id } });
          await this.writeEvent(tx, game.id, {
            type: 'ROOM_CREATED',
            payload: { code },
          });
          return { gameId: game.id, playerId: player.id, code: game.code };
        });
        // Load the new room into memory so sockets can attach immediately.
        await this.getHandle(result.gameId);
        this.logger.info({ gameId: result.gameId, code: result.code }, 'room created');
        return { token, playerId: result.playerId, gameId: result.gameId, code: result.code };
      } catch (err) {
        if (isUniqueViolation(err) && attempt < 11) continue;
        throw err;
      }
    }
    throw new ServiceError('INTERNAL_ERROR', 'Could not allocate a room code. Please retry.');
  }

  /* ----------------------------- room join -------------------------- */

  async joinRoom(rawCode: unknown, rawNickname: unknown): Promise<NewSession> {
    let code: string;
    let nickname: string;
    try {
      code = normalizeRoomCode(rawCode);
      nickname = normalizeNickname(rawNickname);
    } catch (e) {
      throw new ServiceError('VALIDATION_ERROR', (e as Error).message);
    }
    const game = await this.prisma.game.findUnique({ where: { code } });
    if (!game) throw new ServiceError('ROOM_NOT_FOUND', 'No room exists with that code.');
    const handle = await this.getHandle(game.id);

    return handle.mutex.run(async () => {
      const { state } = handle;
      if (state.status !== 'LOBBY') {
        throw new ServiceError('ROOM_ALREADY_STARTED', 'This game has already started.');
      }
      const active = state.players.filter((p) => !p.isRemoved);
      if (active.some((p) => p.nickname.toLowerCase() === nickname.toLowerCase())) {
        throw new ServiceError('NICKNAME_TAKEN', 'That nickname is already used in this room.');
      }
      if (active.length >= MAX_PLAYERS) {
        throw new ServiceError('ROOM_FULL', `This room is full (${MAX_PLAYERS} players).`);
      }
      const maxNum = active.reduce((max, p) => {
        const n = Number.parseInt(p.label.replace(/\D/g, ''), 10);
        return Number.isFinite(n) && n > max ? n : max;
      }, 0);
      const label = `PLAYER-${String(maxNum + 1).padStart(3, '0')}`;
      const token = newToken();
      const newVersion = state.stateVersion + 1;

      const player = await this.prisma.$transaction(async (tx) => {
        const p = await tx.player.create({
          data: {
            gameId: state.id,
            label,
            nickname,
            role: 'PLAYER',
            tokenHash: hashToken(token),
          },
        });
        await this.writeEvent(tx, state.id, {
          type: 'PLAYER_JOINED',
          payload: { playerId: p.id, label, nickname },
          gameData: { stateVersion: newVersion },
        });
        return p;
      });

      state.players.push({
        id: player.id,
        label: player.label,
        nickname: player.nickname,
        role: 'PLAYER',
        isReady: false,
        isConnected: false,
        isMuted: false,
        isRemoved: false,
        joinedAt: player.joinedAt,
        lastSeenAt: player.lastSeenAt,
      });
      state.stateVersion = newVersion;

      await this.systemChatLocked(handle, `${nickname} joined the room.`, 'SYSTEM_MESSAGE');
      this.broadcastState(handle);

      return { token, playerId: player.id, gameId: state.id, code: state.code };
    });
  }

  /* ----------------------- socket attach / detach ------------------- */

  async attachSocket(gameId: string, playerId: string, socketId: string): Promise<GameState> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => {
      const { state } = handle;
      const p = state.players.find((x) => x.id === playerId && !x.isRemoved);
      if (!p) throw new ServiceError('NOT_AUTHENTICATED', 'Session is no longer valid.');
      let set = handle.sockets.get(playerId);
      if (!set) {
        set = new Set();
        handle.sockets.set(playerId, set);
      }
      set.add(socketId);

      if (!p.isConnected) {
        p.isConnected = true;
        p.lastSeenAt = new Date();
        await this.prisma.player.update({
          where: { id: playerId },
          data: { isConnected: true, lastSeenAt: p.lastSeenAt },
        });
        if (state.status === 'IN_PROGRESS') {
          this.broadcaster.toRoom(state.id, SERVER_EVENTS.PLAYER_RECONNECTED, {
            playerId,
            nickname: p.nickname,
          });
        }
      }

      const round = state.round;
      const isHost = state.hostPlayerId === playerId;
      if (state.status === 'IN_PROGRESS' && round && isHost) {
        if (
          round.status === 'PAUSED' &&
          round.pauseReason === 'HOST_DISCONNECTED' &&
          round.callMode === 'AUTO'
        ) {
          await this.resumeLocked(handle, 'host_returned');
        } else if (round.status === 'ACTIVE' && round.callMode === 'AUTO' && !handle.timer) {
          this.scheduleAuto(handle);
        }
      }

      this.broadcastState(handle);
      this.maybeEvict(handle);
      return this.getState(handle, playerId);
    });
  }

  async detachSocket(gameId: string, playerId: string, socketId: string): Promise<void> {
    let handle: RoomHandle;
    try {
      handle = await this.getHandle(gameId);
    } catch {
      return;
    }
    await handle.mutex.run(async () => {
      const set = handle.sockets.get(playerId);
      if (!set) return;
      set.delete(socketId);
      const { state } = handle;
      if (set.size === 0) handle.sockets.delete(playerId);
      if (handle.sockets.has(playerId)) return; // other tabs still connected

      const p = state.players.find((x) => x.id === playerId);
      if (!p || !p.isConnected) return;
      p.isConnected = false;
      p.lastSeenAt = new Date();
      await this.prisma.player.update({
        where: { id: playerId },
        data: { isConnected: false, lastSeenAt: p.lastSeenAt },
      });
      this.broadcaster.toRoom(state.id, SERVER_EVENTS.PLAYER_DISCONNECTED, {
        playerId,
        nickname: p.nickname,
      });

      const round = state.round;
      const isHost = state.hostPlayerId === playerId;
      if (
        isHost &&
        state.status === 'IN_PROGRESS' &&
        round &&
        round.status === 'ACTIVE' &&
        round.callMode === 'AUTO' &&
        this.autoPauseOnHostDisconnect
      ) {
        await this.pauseLocked(handle, 'HOST_DISCONNECTED', true);
      } else {
        this.broadcastState(handle);
      }
      this.maybeEvict(handle);
    });
  }

  /* ------------------------ ready / config -------------------------- */

  async setReady(gameId: string, playerId: string, ready: unknown): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      const p = this.assertParticipant(handle, playerId);
      if (state.status !== 'LOBBY') throw new ServiceError('INVALID_STATE', 'The game has already started.');
      if (typeof ready !== 'boolean') throw new ServiceError('VALIDATION_ERROR', 'Ready must be true or false.');
      const newVersion = state.stateVersion + 1;
      await this.prisma.$transaction(async (tx) => {
        await tx.player.update({ where: { id: p.id }, data: { isReady: ready } });
        await this.writeEvent(tx, state.id, {
          type: 'PLAYER_READY',
          payload: { playerId: p.id, ready },
          gameData: { stateVersion: newVersion },
        });
      });
      p.isReady = ready;
      state.stateVersion = newVersion;
      this.broadcastState(handle);
    });
  }

  async updateConfig(gameId: string, playerId: string, configInput: unknown): Promise<GameConfig> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      const editable =
        state.status === 'LOBBY' ||
        (state.status === 'IN_PROGRESS' && state.round?.status === 'COMPLETED');
      if (!editable) {
        throw new ServiceError('INVALID_STATE', 'Settings can only change in the lobby or between rounds.');
      }
      let config: GameConfig;
      try {
        config = parseGameConfig(configInput);
      } catch (e) {
        const issue = (e as { issues?: Array<{ message: string }> }).issues?.[0]?.message ?? 'Invalid settings.';
        throw new ServiceError('VALIDATION_ERROR', issue);
      }
      const newVersion = state.stateVersion + 1;
      await this.prisma.$transaction(async (tx) => {
        await tx.game.update({
          where: { id: state.id },
          data: {
            config: config as unknown as Prisma.InputJsonValue,
            stateVersion: newVersion,
          },
        });
        await this.writeEvent(tx, state.id, {
          type: 'CONFIG_UPDATED',
          payload: { callMode: config.callMode, autoIntervalSec: config.autoIntervalSec },
        });
      });
      state.config = config;
      state.stateVersion = newVersion;
      this.broadcastState(handle);
      return config;
    });
  }

  /* --------------------------- round creation ----------------------- */

  private async createRoundLocked(handle: RoomHandle, roundNumber: number): Promise<RuntimeRound> {
    const { state } = handle;
    const config = state.config;
    const startedAt = new Date();
    const participants = state.players.filter((p) => !p.isRemoved);
    const drafts = participants.map((p) => {
      const grid = generateTicket();
      const check = validateTicket(grid);
      if (!check.valid) throw new ServiceError('INTERNAL_ERROR', 'Ticket generation failed validation.');
      return { id: randomUUID(), playerId: p.id, grid };
    });

    const newVersion = state.stateVersion + 1;
    const created = await this.prisma.$transaction(async (tx) => {
      const round = await tx.round.create({
        data: {
          gameId: state.id,
          roundNumber,
          status: 'ACTIVE',
          callMode: config.callMode,
          autoIntervalSec: config.autoIntervalSec,
          startedAt,
          prizes: {
            create: config.prizes.map((p) => ({
              type: p.type,
              name: p.name,
              enabled: p.enabled,
              maxWinners: p.sharedWinners ? p.maxWinners : 1,
              sharedWinners: p.sharedWinners,
              mandatory: p.enabled && p.mandatory,
            })),
          },
        },
        include: { prizes: true },
      });
      await tx.ticket.createMany({
        data: drafts.map((d) => ({
          id: d.id,
          roundId: round.id,
          playerId: d.playerId,
          grid: d.grid as unknown as Prisma.InputJsonValue,
        })),
      });
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'ROUND_STARTED',
        payload: { roundNumber, callMode: config.callMode, autoIntervalSec: config.autoIntervalSec },
        gameData: {
          status: 'IN_PROGRESS',
          stateVersion: newVersion,
          ...(state.startedAt ? {} : { startedAt }),
        },
      });
      return { round, createdPrizes: round.prizes };
    });

    const tickets = new Map<string, RuntimeTicket>();
    for (const d of drafts) {
      tickets.set(d.playerId, { id: d.id, playerId: d.playerId, grid: d.grid, marks: new Set() });
    }
    const prizes: RuntimePrize[] = created.createdPrizes.map((p) => ({
      id: p.id,
      type: p.type as PrizeType,
      name: p.name,
      enabled: p.enabled,
      maxWinners: p.maxWinners,
      sharedWinners: p.sharedWinners,
      mandatory: p.mandatory,
      winningSeq: null,
      awardedAt: null,
      winners: [],
      winnerPlayerIds: new Set(),
    }));
    const runtimeRound: RuntimeRound = {
      id: created.round.id,
      roundNumber,
      status: 'ACTIVE',
      pauseReason: null,
      endReason: null,
      callMode: config.callMode,
      autoIntervalSec: config.autoIntervalSec,
      startedAt: iso(startedAt),
      endedAt: null,
      called: [],
      calledSet: new Set(),
      seqByNumber: new Map(),
      prizes,
      prizeByType: new Map(prizes.map((p) => [p.type, p])),
      tickets,
    };

    state.status = 'IN_PROGRESS';
    state.startedAt = state.startedAt ?? iso(startedAt);
    state.round = runtimeRound;
    state.roundCount = roundNumber;
    state.stateVersion = newVersion;
    return runtimeRound;
  }

  private async announceRound(handle: RoomHandle, round: RuntimeRound): Promise<void> {
    const { state } = handle;
    for (const [playerId, ticket] of round.tickets.entries()) {
      const payload: TicketStateUpdatePayload = { roundId: round.id, ticket: this.ticketView(ticket) };
      this.broadcaster.toPlayer(state.id, playerId, SERVER_EVENTS.TICKET_ASSIGNED, payload);
    }
    const startedPayload: RoundStartedPayload = { round: this.roundView(round), stateVersion: state.stateVersion };
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.ROUND_STARTED, startedPayload);
    this.broadcastState(handle);
    await this.systemChatLocked(handle, `Round ${round.roundNumber} started. Good luck!`, 'SYSTEM_MESSAGE');
    this.scheduleAuto(handle);
  }

  async startGame(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      if (state.status !== 'LOBBY') throw new ServiceError('INVALID_STATE', 'The game has already started.');
      const active = state.players.filter((p) => !p.isRemoved);
      if (active.length < MIN_PLAYERS_TO_START) {
        throw new ServiceError('NOT_ENOUGH_PLAYERS', `At least ${MIN_PLAYERS_TO_START} players are needed to start.`);
      }
      const round = await this.createRoundLocked(handle, 1);
      await this.announceRound(handle, round);
    });
  }

  async startNextRound(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      if (state.status !== 'IN_PROGRESS' || !state.round) {
        throw new ServiceError('INVALID_STATE', 'There is no active game.');
      }
      if (state.round.status !== 'COMPLETED') {
        throw new ServiceError('INVALID_STATE', 'Finish the current round first.');
      }
      const round = await this.createRoundLocked(handle, state.round.roundNumber + 1);
      await this.announceRound(handle, round);
    });
  }

  /* --------------------------- number calling ----------------------- */

  private async announceNextLocked(handle: RoomHandle, idempotencyKey: string | null): Promise<NumberCallAck> {
    const { state } = handle;
    const round = state.round;
    if (!round) throw new ServiceError('INVALID_STATE', 'There is no active round.');
    if (round.status === 'EXHAUSTED') throw new ServiceError('NO_NUMBERS_LEFT', 'All 90 numbers have been called.');
    if (round.status !== 'ACTIVE') throw new ServiceError('INVALID_STATE', 'The game is not running.');

    const number = pickUncalledNumber(round.calledSet);
    if (number === null) {
      await this.markExhaustedLocked(handle);
      return { ok: true, stateVersion: state.stateVersion, called: null };
    }
    const sequence = round.called.length + 1;
    const calledAt = new Date();
    const newStatus: RoundStatus = sequence === NUMBER_MAX ? 'EXHAUSTED' : round.status;
    const newVersion = state.stateVersion + 1;

    await this.prisma.$transaction(async (tx) => {
      await tx.calledNumber.create({
        data: { roundId: round.id, sequence, number, calledAt },
      });
      if (newStatus !== round.status) {
        await tx.round.update({ where: { id: round.id }, data: { status: newStatus } });
      }
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'NUMBER_CALLED',
        payload: { number, sequence },
        idempotencyKey,
        gameData: { stateVersion: newVersion },
      });
    });

    const called: RuntimeCalled = { number, sequence, calledAt: iso(calledAt) };
    state.stateVersion = newVersion;
    round.called.push(called);
    round.calledSet.add(number);
    round.seqByNumber.set(number, sequence);
    round.status = newStatus;

    const payload: NumberAnnouncedPayload = {
      roundId: round.id,
      called,
      roundStatus: round.status,
      stateVersion: state.stateVersion,
    };
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.NUMBER_ANNOUNCED, payload);

    if (round.status === 'ACTIVE') {
      this.scheduleAuto(handle);
    } else {
      this.clearTimer(handle);
    }
    return { ok: true, stateVersion: state.stateVersion, called };
  }

  private async markExhaustedLocked(handle: RoomHandle): Promise<void> {
    const { state } = handle;
    const round = state.round;
    if (!round || round.status === 'EXHAUSTED' || round.status === 'COMPLETED') return;
    round.status = 'EXHAUSTED';
    this.clearTimer(handle);
    const newVersion = state.stateVersion + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.round.update({ where: { id: round.id }, data: { status: 'EXHAUSTED' } });
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'ROUND_EXHAUSTED',
        payload: { roundNumber: round.roundNumber },
        gameData: { stateVersion: newVersion },
      });
    });
    state.stateVersion = newVersion;
    this.broadcastState(handle);
    await this.systemChatLocked(handle, 'All 90 numbers have been called. Waiting for claims.', 'SYSTEM_MESSAGE');
  }

  async callNumber(gameId: string, playerId: string, idempotencyKey?: string): Promise<NumberCallAck> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      if (state.status !== 'IN_PROGRESS' || !state.round) {
        throw new ServiceError('INVALID_STATE', 'The game is not running.');
      }
      const round = state.round;
      if (idempotencyKey) {
        const existing = await this.prisma.gameEvent.findUnique({ where: { idempotencyKey } });
        if (existing) {
          const payload = existing.payload as { number?: number; sequence?: number } | null;
          const called =
            payload && typeof payload.number === 'number'
              ? round.called.find((c) => c.number === payload.number) ?? null
              : null;
          return { ok: true, stateVersion: state.stateVersion, called, duplicate: true };
        }
      }
      if (round.callMode !== 'MANUAL') {
        throw new ServiceError('INVALID_STATE', 'Automatic calling is on. Switch to manual to call numbers yourself.');
      }
      if (round.status === 'EXHAUSTED') throw new ServiceError('NO_NUMBERS_LEFT', 'All 90 numbers have been called.');
      if (round.status !== 'ACTIVE') throw new ServiceError('INVALID_STATE', 'The game is paused. Resume it first.');
      return this.announceNextLocked(handle, idempotencyKey ?? null);
    });
  }

  async setCallMode(gameId: string, playerId: string, mode: unknown, intervalSec: unknown): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      if (mode !== 'MANUAL' && mode !== 'AUTO') {
        throw new ServiceError('VALIDATION_ERROR', 'Mode must be MANUAL or AUTO.');
      }
      if (typeof intervalSec !== 'number' || !this.autoIntervals.includes(intervalSec)) {
        throw new ServiceError(
          'VALIDATION_ERROR',
          `Interval must be one of ${this.autoIntervals.join(', ')} seconds.`,
        );
      }
      if (state.status !== 'IN_PROGRESS' || !state.round) {
        throw new ServiceError('INVALID_STATE', 'There is no active round.');
      }
      const round = state.round;
      if (round.status !== 'ACTIVE' && round.status !== 'PAUSED') {
        throw new ServiceError('INVALID_STATE', 'Calling mode cannot change now.');
      }
      const newVersion = state.stateVersion + 1;
      const newConfig: GameConfig = { ...state.config, callMode: mode, autoIntervalSec: intervalSec };
      await this.prisma.$transaction(async (tx) => {
        await tx.round.update({
          where: { id: round.id },
          data: { callMode: mode, autoIntervalSec: intervalSec },
        });
        await this.writeEvent(tx, state.id, {
          roundId: round.id,
          type: 'CALL_MODE_CHANGED',
          payload: { mode, intervalSec },
          gameData: {
            config: newConfig as unknown as Prisma.InputJsonValue,
            stateVersion: newVersion,
          },
        });
      });
      round.callMode = mode;
      round.autoIntervalSec = intervalSec;
      state.config = newConfig;
      state.stateVersion = newVersion;
      this.clearTimer(handle);
      this.broadcastState(handle);
      await this.systemChatLocked(
        handle,
        mode === 'AUTO'
          ? `Host switched calling to automatic (every ${intervalSec}s).`
          : 'Host switched calling to manual.',
        'SYSTEM_MESSAGE',
      );
      if (mode === 'AUTO' && round.status === 'ACTIVE') this.scheduleAuto(handle);
    });
  }

  /* ---------------------------- pause/resume ------------------------ */

  private async pauseLocked(handle: RoomHandle, reason: PauseReason, announce: boolean): Promise<void> {
    const { state } = handle;
    const round = state.round;
    if (!round || round.status !== 'ACTIVE') return;
    this.clearTimer(handle);
    round.status = 'PAUSED';
    round.pauseReason = reason;
    const newVersion = state.stateVersion + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.round.update({
        where: { id: round.id },
        data: { status: 'PAUSED', pauseReason: reason },
      });
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'GAME_PAUSED',
        payload: { reason },
        gameData: { stateVersion: newVersion },
      });
    });
    state.stateVersion = newVersion;
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.GAME_PAUSED, { reason, stateVersion: newVersion });
    this.broadcastState(handle);
    if (announce) {
      await this.systemChatLocked(
        handle,
        reason === 'HOST_DISCONNECTED'
          ? 'Host disconnected. Calling is paused until the host returns.'
          : 'Host paused the game.',
        'SYSTEM_MESSAGE',
      );
    }
  }

  private async resumeLocked(handle: RoomHandle, chatText: string | null): Promise<void> {
    const { state } = handle;
    const round = state.round;
    if (!round || round.status !== 'PAUSED') return;
    round.status = 'ACTIVE';
    round.pauseReason = null;
    const newVersion = state.stateVersion + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.round.update({ where: { id: round.id }, data: { status: 'ACTIVE', pauseReason: null } });
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'GAME_RESUMED',
        payload: { mode: round.callMode },
        gameData: { stateVersion: newVersion },
      });
    });
    state.stateVersion = newVersion;
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.GAME_RESUMED, { stateVersion: newVersion });
    this.broadcastState(handle);
    if (chatText) await this.systemChatLocked(handle, chatText, 'SYSTEM_MESSAGE');
    if (round.callMode === 'AUTO') this.scheduleAuto(handle);
  }

  async pauseGame(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      this.assertHost(handle, playerId);
      const round = handle.state.round;
      if (handle.state.status !== 'IN_PROGRESS' || !round || round.status !== 'ACTIVE') {
        throw new ServiceError('INVALID_STATE', 'The game is not running.');
      }
      await this.pauseLocked(handle, 'HOST', true);
    });
  }

  async resumeGame(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      this.assertHost(handle, playerId);
      const round = handle.state.round;
      if (handle.state.status !== 'IN_PROGRESS' || !round || round.status !== 'PAUSED') {
        throw new ServiceError('INVALID_STATE', 'The game is not paused.');
      }
      await this.resumeLocked(handle, 'Game resumed.');
    });
  }

  /* ----------------------------- ticket mark ------------------------ */

  private async setMarkInternal(
    handle: RoomHandle,
    playerId: string,
    number: unknown,
    marked: boolean,
  ): Promise<TicketView> {
    const { state } = handle;
    const player = this.assertParticipant(handle, playerId);
    const round = state.round;
    if (!round || state.status !== 'IN_PROGRESS') throw new ServiceError('INVALID_STATE', 'No round is running.');
    if (round.status === 'COMPLETED') throw new ServiceError('INVALID_STATE', 'This round has ended.');
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > NUMBER_MAX) {
      throw new ServiceError('VALIDATION_ERROR', 'Invalid number.');
    }
    const ticket = round.tickets.get(playerId);
    if (!ticket) throw new ServiceError('TICKET_NOT_FOUND', 'You have no ticket for this round.');
    const validNumbers = new Set(ticketNumbers(ticket.grid));
    if (!validNumbers.has(number)) throw new ServiceError('INVALID_MARK', 'That number is not on your ticket.');
    if (marked) {
      if (!round.calledSet.has(number)) throw new ServiceError('NOT_CALLED', 'That number has not been called yet.');
      ticket.marks.add(number);
    } else {
      ticket.marks.delete(number);
    }
    const marks = [...ticket.marks].sort((a, b) => a - b);
    await this.prisma.ticket.update({ where: { id: ticket.id }, data: { marks } });
    const view = this.ticketView(ticket);
    const payload: TicketStateUpdatePayload = { roundId: round.id, ticket: view };
    this.broadcaster.toPlayer(state.id, playerId, SERVER_EVENTS.TICKET_STATE_UPDATE, payload);
    void player;
    return view;
  }

  async setMark(gameId: string, playerId: string, number: unknown, marked: boolean): Promise<TicketView> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(() => this.setMarkInternal(handle, playerId, number, marked));
  }

  /* ---------------------------- prize claims ------------------------ */

  async claimPrize(
    gameId: string,
    playerId: string,
    prizeTypeInput: unknown,
    idempotencyKey?: string,
  ): Promise<ClaimAck> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => {
      const { state } = handle;
      const player = this.assertParticipant(handle, playerId);
      if (typeof prizeTypeInput !== 'string') throw new ServiceError('VALIDATION_ERROR', 'Prize type is required.');
      const prizeType = prizeTypeInput as PrizeType;
      const round = state.round;
      if (!round || state.status !== 'IN_PROGRESS') throw new ServiceError('INVALID_STATE', 'No round is running.');
      if (round.status !== 'ACTIVE' && round.status !== 'PAUSED' && round.status !== 'EXHAUSTED') {
        throw new ServiceError('INVALID_STATE', 'This round has ended.');
      }

      if (idempotencyKey) {
        const existing = await this.prisma.prizeClaim.findUnique({ where: { idempotencyKey } });
        if (existing) {
          if (existing.status === 'WON') {
            return {
              ok: true,
              claimId: existing.id,
              prizeType,
              won: true,
              stateVersion: state.stateVersion,
            };
          }
          throw new ServiceError('PRIZE_NOT_COMPLETED', existing.reason ?? 'This claim was already rejected.');
        }
      }

      const prize = round.prizeByType.get(prizeType);
      if (!prize) throw new ServiceError('PRIZE_NOT_FOUND', 'That prize is not part of this round.');
      if (!prize.enabled) throw new ServiceError('PRIZE_DISABLED', `${prize.name} is not enabled for this round.`);
      const ticket = round.tickets.get(playerId);
      if (!ticket) throw new ServiceError('TICKET_NOT_FOUND', 'You have no ticket for this round.');

      const reject = async (code: ErrorCode, message: string, completedAtSeq: number | null): Promise<never> => {
        await this.prisma.$transaction(async (tx) => {
          await tx.prizeClaim.create({
            data: {
              roundId: round.id,
              prizeId: prize.id,
              playerId,
              status: 'REJECTED',
              reason: message,
              completedAtSeq,
              idempotencyKey: idempotencyKey ?? null,
            },
          });
          await this.writeEvent(tx, state.id, {
            roundId: round.id,
            type: 'CLAIM_REJECTED',
            payload: { prizeType, playerId, code, reason: message },
          });
        });
        this.broadcaster.toPlayer(state.id, playerId, SERVER_EVENTS.PRIZE_CLAIM_RESULT, {
          prizeType,
          won: false,
          code,
          message,
          stateVersion: state.stateVersion,
        });
        throw new ServiceError(code, message);
      };

      if (prize.winnerPlayerIds.has(playerId)) {
        return reject('DUPLICATE_CLAIM', `You already won ${prize.name}.`, null);
      }

      // Server-side validation only: ticket + official called sequence.
      const check = evaluatePrize(prizeType, ticket.grid, round.seqByNumber);
      if (!check.satisfied || check.completedAtSeq === null) {
        return reject('PRIZE_NOT_COMPLETED', `Your ticket does not complete ${prize.name} yet.`, null);
      }
      const completedAtSeq = check.completedAtSeq;

      if (prizeType === 'SECOND_FULL_HOUSE') {
        const fullHouse = round.prizeByType.get('FULL_HOUSE');
        if (!fullHouse || fullHouse.winners.length === 0) {
          return reject('PRIZE_NOT_COMPLETED', 'Second Full House opens after Full House is won.', completedAtSeq);
        } else if (fullHouse.winnerPlayerIds.has(playerId)) {
          return reject('PRIZE_ALREADY_WON', 'The Full House winner cannot also win Second Full House.', completedAtSeq);
        }
      }

      if (prize.winners.length > 0) {
        if (!prize.sharedWinners || prize.maxWinners <= 1) {
          return reject('PRIZE_ALREADY_WON', `${prize.name} has already been won.`, completedAtSeq);
        }
        if (prize.winningSeq !== completedAtSeq) {
          return reject(
            'PRIZE_ALREADY_WON',
            `${prize.name} was won on announcement ${prize.winningSeq}. Only players completing it on that same announcement can share.`,
            completedAtSeq,
          );
        }
        if (prize.winners.length >= prize.maxWinners) {
          return reject('PRIZE_FULL', `All ${prize.maxWinners} winner slots for ${prize.name} are filled.`, completedAtSeq);
        }
      }

      const now = new Date();
      const newVersion = state.stateVersion + 1;
      const claimId = randomUUID();
      try {
        await this.prisma.$transaction(async (tx) => {
          // Lock the prize row so concurrent claim attempts serialise in the DB.
          await tx.$queryRaw`SELECT id FROM "Prize" WHERE id = ${prize.id} FOR UPDATE`;
          await tx.prizeClaim.create({
            data: {
              id: claimId,
              roundId: round.id,
              prizeId: prize.id,
              playerId,
              status: 'WON',
              completedAtSeq,
              idempotencyKey: idempotencyKey ?? null,
            },
          });
          await tx.prize.update({
            where: { id: prize.id },
            data: {
              ...(prize.winningSeq === null ? { winningSeq: completedAtSeq } : {}),
              ...(prize.awardedAt === null ? { awardedAt: now } : {}),
            },
          });
          await this.writeEvent(tx, state.id, {
            roundId: round.id,
            type: 'PRIZE_AWARDED',
            payload: { prizeType, prizeName: prize.name, playerId, completedAtSeq },
            gameData: { stateVersion: newVersion },
          });
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ServiceError('DUPLICATE_CLAIM', `You already won ${prize.name}.`);
        }
        throw err;
      }

      const winner: RuntimeWinner = {
        playerId,
        nickname: player.nickname,
        label: player.label,
        completedAtSeq,
        awardedAt: iso(now),
      };
      if (prize.winningSeq === null) prize.winningSeq = completedAtSeq;
      if (prize.awardedAt === null) prize.awardedAt = winner.awardedAt;
      prize.winners.push(winner);
      prize.winnerPlayerIds.add(playerId);
      state.stateVersion = newVersion;

      const awarded: PrizeAwardedPayload = {
        roundId: round.id,
        prize: this.prizeView(prize),
        winner,
        stateVersion: newVersion,
        roundStatus: round.status,
      };
      this.broadcaster.toRoom(state.id, SERVER_EVENTS.PRIZE_AWARDED, awarded);
      this.broadcaster.toPlayer(state.id, playerId, SERVER_EVENTS.PRIZE_CLAIM_RESULT, {
        prizeType,
        won: true,
        prizeName: prize.name,
        stateVersion: newVersion,
      });
      await this.systemChatLocked(handle, `🏆 ${player.nickname} wins ${prize.name}!`, 'WINNER_ANNOUNCEMENT');
      this.broadcastState(handle);
      await this.checkAutoCompleteLocked(handle);

      return { ok: true, claimId, prizeType, won: true, stateVersion: state.stateVersion };
    });
  }

  private buildRoundResults(handle: RoomHandle, round: RuntimeRound): RoundResults {
    const { state } = handle;
    const winners: RoundResults['winners'] = [];
    const unawardedPrizes: RoundResults['unawardedPrizes'] = [];
    for (const p of round.prizes) {
      for (const w of p.winners) {
        winners.push({ prizeId: p.id, prizeType: p.type, prizeName: p.name, winner: { ...w } });
      }
      if (p.enabled && p.winners.length === 0) {
        unawardedPrizes.push({ prizeId: p.id, type: p.type, name: p.name, mandatory: p.mandatory });
      }
    }
    return {
      roundId: round.id,
      roundNumber: round.roundNumber,
      status: round.status,
      endReason: round.endReason,
      startedAt: round.startedAt,
      endedAt: round.endedAt,
      durationMs: round.endedAt ? new Date(round.endedAt).getTime() - new Date(round.startedAt).getTime() : null,
      totalParticipants: round.tickets.size,
      totalNumbersCalled: round.called.length,
      calledNumbers: round.called.map((c) => ({ ...c })),
      winners,
      unawardedPrizes,
    };
  }

  private async checkAutoCompleteLocked(handle: RoomHandle): Promise<void> {
    const round = handle.state.round;
    if (!round) return;
    if (round.status !== 'ACTIVE' && round.status !== 'PAUSED' && round.status !== 'EXHAUSTED') return;
    const mandatory = round.prizes.filter((p) => p.enabled && p.mandatory);
    if (mandatory.length === 0) return;
    if (mandatory.every((p) => p.winners.length > 0)) {
      await this.completeRoundLocked(handle, 'AUTO');
    }
  }

  private async completeRoundLocked(handle: RoomHandle, reason: RoundEndReason): Promise<void> {
    const { state } = handle;
    const round = state.round;
    if (!round || round.status === 'COMPLETED') return;
    this.clearTimer(handle);
    const now = new Date();
    round.status = 'COMPLETED';
    round.endReason = reason;
    round.endedAt = iso(now);
    const newVersion = state.stateVersion + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.round.update({
        where: { id: round.id },
        data: { status: 'COMPLETED', endReason: reason, endedAt: now },
      });
      await this.writeEvent(tx, state.id, {
        roundId: round.id,
        type: 'ROUND_COMPLETED',
        payload: { roundNumber: round.roundNumber, reason },
        gameData: { stateVersion: newVersion },
      });
    });
    state.stateVersion = newVersion;
    const results = this.buildRoundResults(handle, round);
    const payload: RoundCompletedPayload = { results, stateVersion: newVersion };
    this.broadcaster.toRoom(state.id, SERVER_EVENTS.ROUND_COMPLETED, payload);
    this.broadcastState(handle);
    await this.systemChatLocked(handle, `Round ${round.roundNumber} has ended.`, 'SYSTEM_MESSAGE');
  }

  async endRound(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      const round = state.round;
      if (state.status !== 'IN_PROGRESS' || !round) throw new ServiceError('INVALID_STATE', 'No round is running.');
      if (round.status === 'COMPLETED') throw new ServiceError('INVALID_STATE', 'This round has already ended.');
      await this.completeRoundLocked(handle, 'HOST');
    });
  }

  /* ----------------------------- game end --------------------------- */

  private async endGameLocked(handle: RoomHandle): Promise<void> {
    const { state } = handle;
    if (state.status === 'COMPLETED') return;
    this.clearTimer(handle);
    const now = new Date();
    const newVersion = state.stateVersion + 1;
    await this.prisma.$transaction(async (tx) => {
      await tx.game.update({
        where: { id: state.id },
        data: { status: 'COMPLETED', endedAt: now, stateVersion: newVersion },
      });
      await this.writeEvent(tx, state.id, {
        type: 'GAME_COMPLETED',
        payload: { rounds: state.roundCount },
      });
    });
    state.status = 'COMPLETED';
    state.endedAt = iso(now);
    state.stateVersion = newVersion;
    const loaded = await loadGameForExport(this.prisma, state.id);
    if (loaded) {
      const results = buildFinalResults(loaded);
      const payload: GameCompletedPayload = { results, stateVersion: newVersion };
      this.broadcaster.toRoom(state.id, SERVER_EVENTS.GAME_COMPLETED, payload);
    }
    this.broadcastState(handle);
    await this.systemChatLocked(handle, 'Game ended. Thanks for playing!', 'SYSTEM_MESSAGE');
    this.logger.info({ gameId: state.id, rounds: state.roundCount }, 'game completed');
  }

  async endGame(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, playerId);
      if (state.status === 'COMPLETED') throw new ServiceError('INVALID_STATE', 'The game has already ended.');
      if (state.status === 'IN_PROGRESS' && state.round && state.round.status !== 'COMPLETED') {
        throw new ServiceError('INVALID_STATE', 'End the current round first.');
      }
      await this.endGameLocked(handle);
    });
  }

  /* ------------------------------ leave ----------------------------- */

  async leaveRoom(gameId: string, playerId: string): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      const player = this.assertParticipant(handle, playerId);
      if (state.status === 'COMPLETED') return;
      if (player.role === 'HOST') {
        if (state.status === 'LOBBY') {
          await this.endGameLocked(handle);
          return;
        }
        throw new ServiceError('INVALID_STATE', 'A host cannot leave during a game. End the game instead.');
      }
      if (state.status !== 'LOBBY') {
        throw new ServiceError('INVALID_STATE', 'You cannot leave during a game.');
      }
      const newVersion = state.stateVersion + 1;
      player.isRemoved = true;
      player.isConnected = false;
      await this.prisma.$transaction(async (tx) => {
        await tx.player.update({ where: { id: playerId }, data: { isRemoved: true, isConnected: false } });
        await this.writeEvent(tx, state.id, {
          type: 'PLAYER_LEFT',
          payload: { playerId, nickname: player.nickname },
          gameData: { stateVersion: newVersion },
        });
      });
      state.players = state.players.filter((p) => p.id !== playerId);
      state.stateVersion = newVersion;
      await this.systemChatLocked(handle, `${player.nickname} left the room.`, 'SYSTEM_MESSAGE');
      this.broadcastState(handle);
    });
  }

  /* ------------------------------- chat ----------------------------- */

  async sendChat(
    gameId: string,
    playerId: string,
    contentInput: unknown,
    idempotencyKey?: string,
  ): Promise<ChatMessageView> {
    const handle = await this.getHandle(gameId);
    return handle.mutex.run(async () => {
      const { state } = handle;
      const player = this.assertParticipant(handle, playerId);
      if (player.isMuted) throw new ServiceError('MUTED', 'You have been muted by the host.');
      let content: string;
      try {
        content = sanitizeChatContent(contentInput);
      } catch (e) {
        throw new ServiceError('VALIDATION_ERROR', (e as Error).message);
      }
      if (!this.chatLimiter.consume(playerId)) {
        throw new ServiceError('RATE_LIMITED', 'You are sending messages too fast. Slow down.');
      }
      if (idempotencyKey) {
        const existing = await this.prisma.gameEvent.findUnique({ where: { idempotencyKey } });
        if (existing) {
          const seq = (existing.payload as { chatSequence?: number } | null)?.chatSequence;
          const found = state.chat.find((m) => m.sequence === seq);
          if (found) return found;
        }
      }
      const now = new Date();
      const { created, chatSequence } = await this.prisma.$transaction(async (tx) => {
        const g = await tx.game.update({
          where: { id: state.id },
          data: { chatSequence: { increment: 1 } },
          select: { chatSequence: true },
        });
        const msg = await tx.chatMessage.create({
          data: {
            gameId: state.id,
            playerId,
            nickname: player.nickname,
            category: 'PLAYER_MESSAGE',
            content,
            sequence: g.chatSequence,
          },
        });
        if (idempotencyKey) {
          await this.writeEvent(tx, state.id, {
            type: 'CHAT_SENT',
            payload: { chatSequence: g.chatSequence, playerId },
            idempotencyKey,
          });
        }
        return { created: msg, chatSequence: g.chatSequence };
      });
      state.chatSequence = Math.max(state.chatSequence, chatSequence);
      const view: ChatMessageView = {
        id: created.id,
        playerId,
        nickname: player.nickname,
        category: 'PLAYER_MESSAGE',
        content,
        sequence: created.sequence,
        createdAt: iso(created.createdAt),
      };
      state.chat.push(view);
      if (state.chat.length > CHAT_HISTORY_LIMIT) state.chat.splice(0, state.chat.length - CHAT_HISTORY_LIMIT);
      this.broadcaster.toRoom(state.id, SERVER_EVENTS.CHAT_MESSAGE, { message: view });
      void now;
      return view;
    });
  }

  /* --------------------------- moderation --------------------------- */

  async setMuted(gameId: string, actorId: string, targetId: unknown, muted: unknown): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, actorId);
      if (typeof targetId !== 'string' || typeof muted !== 'boolean') {
        throw new ServiceError('VALIDATION_ERROR', 'Player and mute state are required.');
      }
      if (targetId === actorId) throw new ServiceError('FORBIDDEN', 'You cannot mute yourself.');
      const target = state.players.find((p) => p.id === targetId && !p.isRemoved);
      if (!target) throw new ServiceError('VALIDATION_ERROR', 'Player not found.');
      const newVersion = state.stateVersion + 1;
      await this.prisma.$transaction(async (tx) => {
        await tx.player.update({ where: { id: targetId }, data: { isMuted: muted } });
        await this.writeEvent(tx, state.id, {
          type: muted ? 'PLAYER_MUTED' : 'PLAYER_UNMUTED',
          payload: { playerId: targetId },
          gameData: { stateVersion: newVersion },
        });
      });
      target.isMuted = muted;
      state.stateVersion = newVersion;
      await this.systemChatLocked(
        handle,
        `${target.nickname} ${muted ? 'was muted' : 'was unmuted'} by the host.`,
        'SYSTEM_MESSAGE',
      );
      this.broadcastState(handle);
    });
  }

  async kickPlayer(gameId: string, actorId: string, targetId: unknown): Promise<void> {
    const handle = await this.getHandle(gameId);
    await handle.mutex.run(async () => {
      const { state } = handle;
      this.assertHost(handle, actorId);
      if (typeof targetId !== 'string') throw new ServiceError('VALIDATION_ERROR', 'Player is required.');
      if (targetId === actorId) throw new ServiceError('FORBIDDEN', 'You cannot remove yourself.');
      if (state.status !== 'LOBBY') {
        throw new ServiceError('INVALID_STATE', 'Players can only be removed in the lobby. Mute them instead.');
      }
      const target = state.players.find((p) => p.id === targetId && !p.isRemoved);
      if (!target) throw new ServiceError('VALIDATION_ERROR', 'Player not found.');
      const newVersion = state.stateVersion + 1;
      await this.prisma.$transaction(async (tx) => {
        await tx.player.update({ where: { id: targetId }, data: { isRemoved: true, isConnected: false } });
        await this.writeEvent(tx, state.id, {
          type: 'PLAYER_REMOVED',
          payload: { playerId: targetId, nickname: target.nickname },
          gameData: { stateVersion: newVersion },
        });
      });
      state.players = state.players.filter((p) => p.id !== targetId);
      state.stateVersion = newVersion;
      handle.sockets.delete(targetId);
      this.broadcaster.disconnectPlayer(state.id, targetId, {
        code: 'FORBIDDEN',
        message: 'You were removed from the room by the host.',
      });
      await this.systemChatLocked(handle, `${target.nickname} was removed from the room.`, 'SYSTEM_MESSAGE');
      this.broadcastState(handle);
    });
  }

  /* ------------------------------ stats ----------------------------- */

  stats(): { caches: number; timers: number } {
    let timers = 0;
    for (const p of this.handles.values()) {
      void p.then((h) => {
        if (h.timer) timers++;
      }).catch(() => undefined);
    }
    return { caches: this.handles.size, timers };
  }
}
