/**
 * End-to-end multiplayer integration tests.
 *
 * Starts a throwaway PostgreSQL (embedded binaries), deploys migrations, boots
 * the real HTTP + Socket.IO server and drives it with real socket.io-client
 * connections: 30 players, two independent rooms, claims, chat, timers,
 * reconnection and persistence across a server restart.
 */
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import EmbeddedPostgres from 'embedded-postgres';
import { io, type Socket } from 'socket.io-client';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  defaultGameConfig,
  type FinalResults,
  type GameConfig,
  type GameExport,
  type GameState,
  type PrizeType,
  type RoundResults,
  type TicketGrid,
} from '@housie/shared';
import { validateTicket } from '../game/tickets.js';
import { repoRoot, serverRoot } from '../env.js';
import { createLogger } from '../logger.js';
import { createHousieServer, type HousieServer } from '../server.js';

interface RecordedEvent {
  event: string;
  payload: any;
  t: number;
}

class Client {
  readonly events: RecordedEvent[] = [];
  socket!: Socket;
  name: string;

  constructor(name: string) {
    this.name = name;
  }

  async connect(url: string, token?: string): Promise<void> {
    this.socket = io(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 8000,
      auth: token ? { token } : {},
    });
    this.socket.onAny((event: string, payload: unknown) => {
      this.events.push({ event, payload, t: Date.now() });
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: connect timeout`)), 8000);
      this.socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      this.socket.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(new Error(`${this.name}: connect error ${err.message}`));
      });
    });
  }

  emitAck(event: string, payload: unknown = {}, timeoutMs = 8000): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: ack timeout for ${event}`)), timeoutMs);
      this.socket.emit(event, payload, (res: any) => {
        clearTimeout(timer);
        resolve(res);
      });
    });
  }

  mark(): number {
    return this.events.length;
  }

  waitFor(
    event: string,
    opts: { from?: number; predicate?: (payload: any) => boolean; timeout?: number } = {},
  ): Promise<any> {
    const from = opts.from ?? this.events.length;
    const predicate = opts.predicate ?? (() => true);
    return new Promise((resolve, reject) => {
      for (let i = from; i < this.events.length; i++) {
        const e = this.events[i];
        if (e.event === event && predicate(e.payload)) {
          resolve(e.payload);
          return;
        }
      }
      const timer = setTimeout(() => {
        this.socket.off(event, onEvent);
        reject(new Error(`${this.name}: timeout waiting for ${event}`));
      }, opts.timeout ?? 8000);
      const onEvent = (payload: any) => {
        if (!predicate(payload)) return;
        clearTimeout(timer);
        this.socket.off(event, onEvent);
        resolve(payload);
      };
      this.socket.on(event, onEvent);
    });
  }

  async sync(): Promise<GameState> {
    const res = await this.emitAck(CLIENT_EVENTS.GAME_SYNC_REQUEST, {});
    expect(res.ok).toBe(true);
    return res.state as GameState;
  }

  close(): void {
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function randomKey(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function makeConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  const cfg = defaultGameConfig();
  cfg.prizes = cfg.prizes.map((p) => {
    if (p.type === 'EARLY_FIVE') return { ...p, enabled: true, maxWinners: 2, sharedWinners: true, mandatory: false };
    if (p.type === 'FULL_HOUSE') return { ...p, enabled: true, maxWinners: 1, sharedWinners: false, mandatory: true };
    if (p.type === 'SECOND_FULL_HOUSE') {
      return { ...p, enabled: true, maxWinners: 1, sharedWinners: false, mandatory: true };
    }
    return p;
  });
  return { ...cfg, ...overrides };
}

describe('Housie Arena multiplayer integration', () => {
  let pg: EmbeddedPostgres;
  let pgDir: string;
  let databaseUrl: string;
  let server: HousieServer;
  let url: string;

  const ctx = {
    host: null as unknown as Client,
    players: [] as Client[],
    tokens: new Map<Client, string>(),
    code: '',
    gameId: '',
    tickets: new Map<string, { grid: TicketGrid; numbers: number[] }>(),
    playerGrids: new Map<string, string>(),
    round1TicketIds: new Set<string>(),
    round1Id: '',
    round2Id: '',
    roomB: null as unknown as { host: Client; guest: Client; code: string; gameId: string },
    latestFinalResults: null as unknown as FinalResults,
  };

  const all = () => [ctx.host, ...ctx.players];

  const callNext = async (host: Client, key?: string): Promise<any> => {
    return host.emitAck(CLIENT_EVENTS.NUMBER_CALL, key ? { idempotencyKey: key } : {});
  };

  beforeAll(async () => {
    pgDir = mkdtempSync(path.join(tmpdir(), 'housie-pg-'));
    const port = 21000 + randomInt(15000);
    pg = new EmbeddedPostgres({
      databaseDir: pgDir,
      port,
      user: 'housie',
      password: 'housie',
      persistent: false,
      autoRehydrateSymlinks: true,
      onLog: () => undefined,
      onError: () => undefined,
    });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('housie_test');
    databaseUrl = `postgresql://housie:housie@localhost:${port}/housie_test`;
    const prismaBin = path.join(repoRoot, 'node_modules', '.bin', 'prisma');
    execFileSync(prismaBin, ['migrate', 'deploy'], {
      cwd: serverRoot,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'pipe',
    });
    server = await createHousieServer({
      databaseUrl,
      corsOrigins: '*',
      logger: createLogger('silent'),
    });
    const actualPort = await server.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${actualPort}`;
  }, 180_000);

  afterAll(async () => {
    for (const c of all()) c.close();
    ctx.roomB?.host.close();
    ctx.roomB?.guest.close();
    await server?.close();
    await pg?.stop().catch(() => undefined);
    try {
      rmSync(pgDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('health and readiness endpoints respond', async () => {
    const health = await fetch(`${url}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()).status).toBe('ok');
    const ready = await fetch(`${url}/ready`);
    expect(ready.status).toBe(200);
    expect((await ready.json()).database).toBe('up');
  });

  it('host creates a private room and 29 players join (30 total); 31st is rejected', async () => {
    ctx.host = new Client('host');
    await ctx.host.connect(url);
    const created = await ctx.host.emitAck(CLIENT_EVENTS.ROOM_CREATE, { nickname: 'Host Star' });
    expect(created.ok).toBe(true);
    expect(created.state.game.status).toBe('LOBBY');
    expect(created.state.you.role).toBe('HOST');
    expect(created.state.players).toHaveLength(1);
    expect(created.state.players[0]).toMatchObject({ nickname: 'Host Star', role: 'HOST', isHost: true });
    ctx.code = created.state.game.code;
    ctx.gameId = created.state.game.id;
    ctx.tokens.set(ctx.host, created.token);
    expect(created.state.myTicket).toBeNull();

    for (let i = 1; i <= 29; i++) {
      const c = new Client(`player${i}`);
      await c.connect(url);
      const res = await c.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: ctx.code.toLowerCase(), nickname: `Player ${i}` });
      expect(res.ok, `join ${i}: ${JSON.stringify(res.error)}`).toBe(true);
      expect(res.state.you.role).toBe('PLAYER');
      expect(res.state.game.code).toBe(ctx.code);
      ctx.tokens.set(c, res.token);
      ctx.players.push(c);
    }
    // Host sees all 30 players.
    const hostState = await ctx.host.sync();
    expect(hostState.players).toHaveLength(30);
    expect(new Set(hostState.players.map((p) => p.id)).size).toBe(30);
    expect(hostState.players.filter((p) => p.isHost)).toHaveLength(1);
    expect(hostState.players.every((p) => p.isConnected)).toBe(true);

    // 31st player rejected: room full.
    const extra = new Client('extra');
    await extra.connect(url);
    const full = await extra.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: ctx.code, nickname: 'Player 31' });
    expect(full.ok).toBe(false);
    expect(full.error.code).toBe('ROOM_FULL');
    extra.close();
  });

  it('validates joins, permissions and config updates', async () => {
    const anon = new Client('anon');
    await anon.connect(url);
    const missing = await anon.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: 'ZZZZZZ', nickname: 'Nobody' });
    expect(missing.ok).toBe(false);
    expect(missing.error.code).toBe('ROOM_NOT_FOUND');

    const badCode = await anon.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: 'abc', nickname: 'Nobody' });
    expect(badCode.error.code).toBe('VALIDATION_ERROR');

    const dup = await anon.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: ctx.code, nickname: 'player 1' });
    expect(dup.ok).toBe(false);
    expect(dup.error.code).toBe('NICKNAME_TAKEN');

    const badNick = await anon.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: ctx.code, nickname: 'x' });
    expect(badNick.error.code).toBe('VALIDATION_ERROR');

    const unauth = await anon.emitAck(CLIENT_EVENTS.GAME_START, {});
    expect(unauth.ok).toBe(false);
    expect(unauth.error.code).toBe('NOT_AUTHENTICATED');
    anon.close();

    // Player cannot start or call numbers.
    const p1 = ctx.players[0];
    const startForbidden = await p1.emitAck(CLIENT_EVENTS.GAME_START, {});
    expect(startForbidden.ok).toBe(false);
    expect(startForbidden.error.code).toBe('FORBIDDEN');
    const callForbidden = await p1.emitAck(CLIENT_EVENTS.NUMBER_CALL, {});
    expect(callForbidden.error.code).toBe('FORBIDDEN');
    const configForbidden = await p1.emitAck(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config: makeConfig() });
    expect(configForbidden.error.code).toBe('FORBIDDEN');

    // Invalid configs are rejected.
    const badInterval = await ctx.host.emitAck(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, {
      config: { ...makeConfig(), autoIntervalSec: 7 },
    });
    expect(badInterval.ok).toBe(false);
    expect(badInterval.error.code).toBe('VALIDATION_ERROR');
    const noPrizes = makeConfig();
    noPrizes.prizes = noPrizes.prizes.map((p) => ({ ...p, enabled: false, mandatory: false }));
    const badPrizes = await ctx.host.emitAck(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config: noPrizes });
    expect(badPrizes.ok).toBe(false);
    const mandatoryDisabled = makeConfig();
    mandatoryDisabled.prizes = mandatoryDisabled.prizes.map((p) =>
      p.type === 'FULL_HOUSE' ? { ...p, enabled: false, mandatory: true } : p,
    );
    const badMandatory = await ctx.host.emitAck(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config: mandatoryDisabled });
    expect(badMandatory.ok).toBe(false);

    // Valid custom config is saved and broadcast.
    const config = makeConfig();
    const mark = ctx.players[1].mark();
    const updated = await ctx.host.emitAck(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config });
    expect(updated.ok).toBe(true);
    const stateUpdate = await ctx.players[1].waitFor(SERVER_EVENTS.ROOM_STATE_UPDATE, { from: mark });
    expect(stateUpdate.state.game.config.prizes.find((p: any) => p.type === 'EARLY_FIVE').maxWinners).toBe(2);

    // Ready toggle.
    const readyRes = await p1.emitAck(CLIENT_EVENTS.PLAYER_READY, { ready: true });
    expect(readyRes.ok).toBe(true);
    const p1State = await p1.sync();
    expect(p1State.players.find((p) => p.id === p1State.you.playerId)?.isReady).toBe(true);

    // Game cannot start with fewer than 2 players (checked in a separate room).
  });

  it('starts the game: all 30 players including the host receive one valid ticket', async () => {
    const marks = all().map((c) => c.mark());
    const res = await ctx.host.emitAck(CLIENT_EVENTS.GAME_START, {});
    expect(res.ok).toBe(true);

    // Every client receives the round:started event and its private ticket.
    await Promise.all(
      all().map(async (c, i) => {
        const started = await c.waitFor(SERVER_EVENTS.ROUND_STARTED, { from: marks[i] });
        expect(started.round.roundNumber).toBe(1);
        const assigned = await c.waitFor(SERVER_EVENTS.TICKET_ASSIGNED, { from: marks[i] });
        expect(assigned.roundId).toBe(started.round.id);
      }),
    );

    ctx.round1Id = (await ctx.host.sync()).round!.id;
    const ticketIds = new Set<string>();
    const grids = new Set<string>();
    for (const c of all()) {
      const state = await c.sync();
      expect(state.game.status).toBe('IN_PROGRESS');
      expect(state.round?.status).toBe('ACTIVE');
      expect(state.round?.roundNumber).toBe(1);
      expect(state.myTicket).not.toBeNull();
      const ticket = state.myTicket!;
      expect(ticket.playerId).toBe(state.you.playerId);
      const validation = validateTicket(ticket.grid);
      expect(validation.errors).toEqual([]);
      expect(ticket.numbers).toHaveLength(15);
      expect(ticket.marks).toEqual([]);
      ticketIds.add(ticket.id);
      grids.add(JSON.stringify(ticket.grid));
      ctx.tickets.set(state.you.playerId, { grid: ticket.grid, numbers: ticket.numbers });
      ctx.playerGrids.set(state.you.playerId, JSON.stringify(ticket.grid));
      ctx.round1TicketIds.add(ticket.id);
    }
    expect(ticketIds.size).toBe(30);
    expect(grids.size).toBeGreaterThan(25);
    // Host has a normal ticket and is eligible.
    const hostState = await ctx.host.sync();
    expect(hostState.myTicket).not.toBeNull();
    expect(hostState.players).toHaveLength(30);

    // No new players can join once started.
    const late = new Client('late');
    await late.connect(url);
    const lateJoin = await late.emitAck(CLIENT_EVENTS.ROOM_JOIN, { roomCode: ctx.code, nickname: 'Latecomer' });
    expect(lateJoin.ok).toBe(false);
    expect(lateJoin.error.code).toBe('ROOM_ALREADY_STARTED');
    late.close();
  });

  it('broadcasts identical, unique number announcements and deduplicates retries', async () => {
    const keys: string[] = [];
    for (let i = 0; i < 20; i++) {
      const key = randomKey('call');
      keys.push(key);
      const ack = await callNext(ctx.host, key);
      expect(ack.ok).toBe(true);
      expect(ack.called.sequence).toBe(i + 1);
    }

    // Wait until every client has received the 20th announcement.
    await Promise.all(
      all().map((c) =>
        c.waitFor(SERVER_EVENTS.NUMBER_ANNOUNCED, {
          from: 0,
          predicate: (p) => p.roundId === ctx.round1Id && p.called.sequence === 20,
        }),
      ),
    );

    const sequences: number[][] = [];
    for (const c of all()) {
      const announced = c.events
        .filter((e) => e.event === SERVER_EVENTS.NUMBER_ANNOUNCED && e.payload.roundId === ctx.round1Id)
        .map((e) => e.payload.called);
      expect(announced).toHaveLength(20);
      announced.forEach((a, idx) => expect(a.sequence).toBe(idx + 1));
      expect(new Set(announced.map((a) => a.number)).size).toBe(20);
      announced.forEach((a) => {
        expect(a.number).toBeGreaterThanOrEqual(1);
        expect(a.number).toBeLessThanOrEqual(90);
        expect(typeof a.calledAt).toBe('string');
      });
      sequences.push(announced.map((a) => a.number));
    }
    for (let i = 1; i < sequences.length; i++) {
      expect(sequences[i]).toEqual(sequences[0]);
    }

    // Retrying the same idempotency key does not announce another number.
    const probe = ctx.players[2];
    const before = probe.events.filter((e) => e.event === SERVER_EVENTS.NUMBER_ANNOUNCED).length;
    const retry = await callNext(ctx.host, keys[keys.length - 1]);
    expect(retry.ok).toBe(true);
    expect(retry.duplicate).toBe(true);
    expect(retry.called.sequence).toBe(20);
    await sleep(150);
    expect(probe.events.filter((e) => e.event === SERVER_EVENTS.NUMBER_ANNOUNCED).length).toBe(before);

    // Non-host cannot call.
    const forbidden = await ctx.players[0].emitAck(CLIENT_EVENTS.NUMBER_CALL, {});
    expect(forbidden.error.code).toBe('FORBIDDEN');
  });

  it('handles manual marking: mark, unmark, validation and private persistence', async () => {
    const player = ctx.players[0];
    const state = await player.sync();
    const called = new Set(state.round!.calledNumbers.map((c) => c.number));
    const ticketNos = state.myTicket!.numbers;
    const calledOnTicket = ticketNos.find((n) => called.has(n))!;
    const uncalledOnTicket = ticketNos.find((n) => !called.has(n))!;
    let notOnTicket = 1;
    while (ticketNos.includes(notOnTicket)) notOnTicket++;

    const observerMark = ctx.players[1].mark();
    const ownMark = player.mark();
    const mark = await player.emitAck(CLIENT_EVENTS.TICKET_MARK, { number: calledOnTicket });
    expect(mark.ok).toBe(true);
    expect(mark.ticket.marks).toContain(calledOnTicket);
    const upd = await player.waitFor(SERVER_EVENTS.TICKET_STATE_UPDATE, { from: ownMark });
    expect(upd.ticket.marks).toContain(calledOnTicket);

    const notCalled = await player.emitAck(CLIENT_EVENTS.TICKET_MARK, { number: uncalledOnTicket });
    expect(notCalled.ok).toBe(false);
    expect(notCalled.error.code).toBe('NOT_CALLED');
    const invalid = await player.emitAck(CLIENT_EVENTS.TICKET_MARK, { number: notOnTicket });
    expect(invalid.ok).toBe(false);
    expect(invalid.error.code).toBe('INVALID_MARK');

    const unmark = await player.emitAck(CLIENT_EVENTS.TICKET_UNMARK, { number: calledOnTicket });
    expect(unmark.ok).toBe(true);
    expect(unmark.ticket.marks).not.toContain(calledOnTicket);

    // Mark again and confirm persistence in the DB and privacy from others.
    await player.emitAck(CLIENT_EVENTS.TICKET_MARK, { number: calledOnTicket });
    const row = await server.prisma.ticket.findFirst({
      where: { roundId: ctx.round1Id, playerId: state.you.playerId },
    });
    expect(row?.marks).toContain(calledOnTicket);
    await sleep(100);
    const leaked = ctx.players[1].events
      .slice(observerMark)
      .filter((e) => e.event === SERVER_EVENTS.TICKET_STATE_UPDATE);
    expect(leaked).toHaveLength(0);
  });

  it('validates prize claims: auto, shared winners, duplicates, and rejects invalid claims', async () => {
    // Call numbers until at least two players complete Early Five on the same announcement.
    let round = (await ctx.host.sync()).round!;
    const calledOrder = round.calledNumbers.map((c) => c.number);
    const seqOf = (n: number) => calledOrder.indexOf(n) + 1;

    const earlyFiveGroups = (): Map<number, string[]> => {
      const groups = new Map<number, string[]>();
      for (const [playerId, t] of ctx.tickets) {
        const seqs = t.numbers
          .map((n) => seqOf(n))
          .filter((s) => s > 0)
          .sort((a, b) => a - b);
        if (seqs.length >= 5) {
          const at = seqs[4];
          if (!groups.has(at)) groups.set(at, []);
          groups.get(at)!.push(playerId);
        }
      }
      return groups;
    };

    let groups = earlyFiveGroups();
    let guard = 0;
    while (![...groups.values()].some((g) => g.length >= 2) && guard < 45) {
      const ack = await callNext(ctx.host);
      expect(ack.ok).toBe(true);
      calledOrder.push(ack.called.number);
      groups = earlyFiveGroups();
      guard++;
    }
    const sharedGroup = [...groups.entries()].filter(([, g]) => g.length >= 2).sort((a, b) => a[0] - b[0]);
    expect(sharedGroup.length).toBeGreaterThan(0);
    const [winSeq, winners] = sharedGroup[0];
    expect(winSeq).toBeGreaterThan(0);

    // Map playerId -> client using sync (broadcast state has no `you`).
    const playerClients = new Map<string, Client>();
    for (const c of all()) {
      const s = await c.sync();
      playerClients.set(s.you.playerId, c);
    }

    // A player without 5 called numbers is rejected.
    const notReady = [...ctx.tickets.entries()].find(([, t]) => {
      const count = t.numbers.filter((n) => seqOf(n) > 0).length;
      return count < 5;
    });
    if (notReady) {
      const c = playerClients.get(notReady[0])!;
      const res = await c.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
      expect(res.ok).toBe(false);
      expect(res.error.code).toBe('PRIZE_NOT_COMPLETED');
    }

    const first = playerClients.get(winners[0])!;
    const win1 = await first.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
    expect(win1.ok, JSON.stringify(win1.error)).toBe(true);
    expect(win1.won).toBe(true);

    // Duplicate claim from the same player is rejected.
    const dup = await first.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
    expect(dup.ok).toBe(false);
    expect(dup.error.code).toBe('DUPLICATE_CLAIM');

    if (winners.length >= 2) {
      const second = playerClients.get(winners[1])!;
      const win2 = await second.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
      expect(win2.ok, JSON.stringify(win2.error)).toBe(true);
      expect(win2.won).toBe(true);
    }
    if (winners.length > 2) {
      const third = playerClients.get(winners[2])!;
      const full = await third.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
      expect(full.ok).toBe(false);
      expect(['PRIZE_FULL', 'PRIZE_ALREADY_WON']).toContain(full.error.code);
    }
    // A different-announcement claimant is rejected once the prize has winners.
    const otherGroup = [...groups.entries()].find(([seq, g]) => seq !== winSeq && g.some((p) => !winners.includes(p)));
    if (otherGroup) {
      const c = playerClients.get(otherGroup[1][0])!;
      const res = await c.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'EARLY_FIVE' });
      expect(res.ok).toBe(false);
      expect(res.error.code).toBe('PRIZE_ALREADY_WON');
    }

    // Winner announcement chat is broadcast to everyone in the room.
    const sample = ctx.players[10];
    const announcements = sample.events.filter(
      (e) => e.event === SERVER_EVENTS.CHAT_MESSAGE && e.payload.message.category === 'WINNER_ANNOUNCEMENT',
    );
    expect(announcements.length).toBeGreaterThanOrEqual(1);
    expect(announcements[0].payload.message.content).toContain('Early Five');

    // Prize state is consistent.
    const state = await ctx.host.sync();
    const prize = state.round!.prizes.find((p) => p.type === 'EARLY_FIVE')!;
    expect(prize.winners.length).toBeGreaterThanOrEqual(1);
    expect(prize.winningSeq).toBe(winSeq);
  });

  it('calls all 90 numbers: exhausted state, full house, second full house, auto completion', async () => {
    let state = await ctx.host.sync();
    let calledCount = state.round!.calledCount;
    while (calledCount < 90) {
      const ack = await callNext(ctx.host);
      expect(ack.ok).toBe(true);
      calledCount = ack.called.sequence;
    }
    expect(calledCount).toBe(90);

    // Wait until every client has received the 90th announcement.
    await Promise.all(
      all().map((c) =>
        c.waitFor(SERVER_EVENTS.NUMBER_ANNOUNCED, {
          from: 0,
          predicate: (p) => p.roundId === ctx.round1Id && p.called.sequence === 90,
          timeout: 12000,
        }),
      ),
    );

    // Every client sees the 90th announcement with EXHAUSTED status and all 90 unique numbers.
    for (const c of all()) {
      const announced = c.events
        .filter((e) => e.event === SERVER_EVENTS.NUMBER_ANNOUNCED && e.payload.roundId === ctx.round1Id)
        .map((e) => e.payload);
      expect(announced).toHaveLength(90);
      expect(new Set(announced.map((a) => a.called.number)).size).toBe(90);
      expect(announced[89].roundStatus).toBe('EXHAUSTED');
    }
    state = await ctx.host.sync();
    expect(state.round!.status).toBe('EXHAUSTED');
    expect(state.round!.calledCount).toBe(90);

    const over = await callNext(ctx.host);
    expect(over.ok).toBe(false);
    expect(over.error.code).toBe('NO_NUMBERS_LEFT');

    const playerClients = new Map<string, Client>();
    for (const c of all()) {
      const s = await c.sync();
      playerClients.set(s.you.playerId, c);
    }
    const ids = [...ctx.tickets.keys()];
    const [fhPlayer, secondPlayer, thirdPlayer] = [ids[3], ids[4], ids[5]];
    const fhClient = playerClients.get(fhPlayer)!;
    const secondClient = playerClients.get(secondPlayer)!;
    const thirdClient = playerClients.get(thirdPlayer)!;

    // Invalid prize type.
    const unknown = await fhClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'BINGO' });
    expect(unknown.ok).toBe(false);
    expect(unknown.error.code).toBe('PRIZE_NOT_FOUND');

    // Second Full House cannot be claimed before Full House is awarded.
    const tooEarly = await secondClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'SECOND_FULL_HOUSE' });
    expect(tooEarly.ok).toBe(false);
    expect(tooEarly.error.code).toBe('PRIZE_NOT_COMPLETED');

    // Full House: first valid claim wins. The claimant never marked their ticket.
    const markAll = all().map((c) => c.mark());
    const fh = await fhClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, {
      prizeType: 'FULL_HOUSE',
      idempotencyKey: randomKey('claim'),
    });
    expect(fh.ok, JSON.stringify(fh.error)).toBe(true);
    expect(fh.won).toBe(true);

    // Full House is now closed for other players and duplicate for the winner.
    const fhAgain = await fhClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'FULL_HOUSE' });
    expect(fhAgain.ok).toBe(false);
    expect(fhAgain.error.code).toBe('DUPLICATE_CLAIM');
    const fhOther = await thirdClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'FULL_HOUSE' });
    expect(fhOther.ok).toBe(false);
    expect(fhOther.error.code).toBe('PRIZE_ALREADY_WON');

    // Round must not complete yet: Second Full House is still mandatory and unawarded.
    state = await ctx.host.sync();
    expect(state.round!.status).toBe('EXHAUSTED');

    // Full House winner cannot also win Second Full House.
    const fhWinnerSecond = await fhClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'SECOND_FULL_HOUSE' });
    expect(fhWinnerSecond.ok).toBe(false);
    expect(fhWinnerSecond.error.code).toBe('PRIZE_ALREADY_WON');

    // Another player wins Second Full House -> both mandatory prizes awarded -> auto complete.
    const second = await secondClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, {
      prizeType: 'SECOND_FULL_HOUSE',
      idempotencyKey: randomKey('claim'),
    });
    expect(second.ok, JSON.stringify(second.error)).toBe(true);

    const completions = await Promise.all(
      all().map((c, i) => c.waitFor(SERVER_EVENTS.ROUND_COMPLETED, { from: markAll[i], timeout: 8000 })),
    );
    const results = completions[0].results as RoundResults;
    for (const c of completions) expect(c.results.roundId).toBe(results.roundId);
    expect(results.roundId).toBe(ctx.round1Id);
    expect(results.status).toBe('COMPLETED');
    expect(results.endReason).toBe('AUTO');
    expect(results.totalParticipants).toBe(30);
    expect(results.totalNumbersCalled).toBe(90);
    expect(results.calledNumbers).toHaveLength(90);
    expect(results.winners.some((w) => w.prizeType === 'FULL_HOUSE' && w.winner.playerId === fhPlayer)).toBe(true);
    expect(
      results.winners.some((w) => w.prizeType === 'SECOND_FULL_HOUSE' && w.winner.playerId === secondPlayer),
    ).toBe(true);
    expect(results.unawardedPrizes.some((p) => p.type === 'TOP_LINE')).toBe(true);

    // Round is closed for new claims and numbers.
    const afterEnd = await thirdClient.emitAck(CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: 'TOP_LINE' });
    expect(afterEnd.ok).toBe(false);
    expect(afterEnd.error.code).toBe('INVALID_STATE');
    const callAfter = await callNext(ctx.host);
    expect(callAfter.ok).toBe(false);
  });

  it('delivers chat, sanitises input, rate limits, supports mute, and isolates rooms', async () => {
    // Second independent room.
    const hostB = new Client('hostB');
    await hostB.connect(url);
    const createdB = await hostB.emitAck(CLIENT_EVENTS.ROOM_CREATE, { nickname: 'Host B' });
    expect(createdB.ok).toBe(true);

    // Host B cannot start with a single player.
    const notEnough = await hostB.emitAck(CLIENT_EVENTS.GAME_START, {});
    expect(notEnough.ok).toBe(false);
    expect(notEnough.error.code).toBe('NOT_ENOUGH_PLAYERS');

    const guestB = new Client('guestB');
    await guestB.connect(url);
    const joinedB = await guestB.emitAck(CLIENT_EVENTS.ROOM_JOIN, {
      roomCode: createdB.state.game.code,
      nickname: 'Guest B',
    });
    expect(joinedB.ok).toBe(true);
    ctx.roomB = { host: hostB, guest: guestB, code: createdB.state.game.code, gameId: createdB.state.game.id };
    const markB = guestB.mark();

    // Chat in room A reaches all room A clients, none in room B.
    const sender = ctx.players[5];
    const markA = ctx.players[6].mark();
    const sent = await sender.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: '  Hello <b>arena</b>!  ' });
    expect(sent.ok).toBe(true);
    expect(sent.message.content).toBe('Hello <b>arena</b>!');
    expect(sent.message.nickname).toBe('Player 6');
    const received = await ctx.players[6].waitFor(SERVER_EVENTS.CHAT_MESSAGE, {
      from: markA,
      predicate: (p) => p.message.content === 'Hello <b>arena</b>!',
    });
    expect(received.message.category).toBe('PLAYER_MESSAGE');
    await sleep(200);
    expect(guestB.events.slice(markB).filter((e) => e.event === SERVER_EVENTS.CHAT_MESSAGE)).toHaveLength(0);

    // Validation.
    const tooLong = await sender.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: 'a'.repeat(301) });
    expect(tooLong.ok).toBe(false);
    expect(tooLong.error.code).toBe('VALIDATION_ERROR');
    const empty = await sender.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: '   ' });
    expect(empty.error.code).toBe('VALIDATION_ERROR');

    // Rate limit: 5 messages per 5 seconds per player.
    const spammer = ctx.players[7];
    for (let i = 0; i < 5; i++) {
      const r = await spammer.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: `spam ${i}` });
      expect(r.ok).toBe(true);
    }
    const limited = await spammer.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: 'spam 6' });
    expect(limited.ok).toBe(false);
    expect(limited.error.code).toBe('RATE_LIMITED');

    // Mute / unmute.
    const target = ctx.players[8];
    const targetState = await target.sync();
    const muteRes = await ctx.host.emitAck(CLIENT_EVENTS.HOST_MUTE, {
      playerId: targetState.you.playerId,
      muted: true,
    });
    expect(muteRes.ok).toBe(true);
    const mutedChat = await target.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: 'am I muted?' });
    expect(mutedChat.ok).toBe(false);
    expect(mutedChat.error.code).toBe('MUTED');
    const unmute = await ctx.host.emitAck(CLIENT_EVENTS.HOST_MUTE, {
      playerId: targetState.you.playerId,
      muted: false,
    });
    expect(unmute.ok).toBe(true);
    const afterUnmute = await target.emitAck(CLIENT_EVENTS.CHAT_SEND, { content: 'free again' });
    expect(afterUnmute.ok).toBe(true);

    // Kick is rejected once the game is running.
    const kickInGame = await ctx.host.emitAck(CLIENT_EVENTS.HOST_KICK, { playerId: targetState.you.playerId });
    expect(kickInGame.ok).toBe(false);
    expect(kickInGame.error.code).toBe('INVALID_STATE');
  });

  it('round 2: fresh tickets, reconnection, auto calling, host-disconnect pause and resume', async () => {
    // Host cannot start the next round while round 1 is still active? It is completed, so it can.
    const markAll = all().map((c) => c.mark());
    const startRes = await ctx.host.emitAck(CLIENT_EVENTS.ROUND_START, {});
    expect(startRes.ok).toBe(true);

    await Promise.all(
      all().map(async (c, i) => {
        const started = await c.waitFor(SERVER_EVENTS.ROUND_STARTED, { from: markAll[i] });
        expect(started.round.roundNumber).toBe(2);
        expect(started.round.calledCount).toBe(0);
        expect(started.round.prizes.every((p: any) => p.winners.length === 0)).toBe(true);
        const assigned = await c.waitFor(SERVER_EVENTS.TICKET_ASSIGNED, { from: markAll[i] });
        expect(ctx.round1TicketIds.has(assigned.ticket.id)).toBe(false);
      }),
    );

    let state = await ctx.host.sync();
    ctx.round2Id = state.round!.id;
    expect(state.round!.roundNumber).toBe(2);
    expect(state.round!.calledCount).toBe(0);

    // Fresh tickets for every player.
    const newTickets = new Map<string, { grid: string; id: string; client: Client }>();
    for (const c of all()) {
      const s = await c.sync();
      expect(s.myTicket).not.toBeNull();
      expect(validateTicket(s.myTicket!.grid).valid).toBe(true);
      const grid = JSON.stringify(s.myTicket!.grid);
      expect(ctx.playerGrids.get(s.you.playerId)).not.toBe(grid);
      newTickets.set(s.you.playerId, { grid, id: s.myTicket!.id, client: c });
    }
    expect(new Set([...newTickets.values()].map((t) => t.id)).size).toBe(30);

    // Call three numbers manually, then test player marking + reconnect.
    const callAcks = [];
    for (let i = 0; i < 3; i++) callAcks.push(await callNext(ctx.host));
    expect(callAcks.every((a) => a.ok)).toBe(true);

    const reconnectClient = ctx.players[1];
    const rcState = await reconnectClient.sync();
    const calledSet = new Set(rcState.round!.calledNumbers.map((c) => c.number));
    const markNumber = rcState.myTicket!.numbers.find((n) => calledSet.has(n));
    if (markNumber !== undefined) {
      const markRes = await reconnectClient.emitAck(CLIENT_EVENTS.TICKET_MARK, { number: markNumber });
      expect(markRes.ok).toBe(true);
    }
    const token = ctx.tokens.get(reconnectClient)!;
    const reconnectPlayerId = rcState.you.playerId;
    const expectedTicketId = rcState.myTicket!.id;
    reconnectClient.close();
    await sleep(400);

    const hostView = await ctx.host.sync();
    expect(hostView.players.find((p) => p.id === reconnectPlayerId)?.isConnected).toBe(false);

    const reconnected = new Client('player2-reconnected');
    await reconnected.connect(url, token);
    const initial = await reconnected.waitFor(SERVER_EVENTS.ROOM_STATE_UPDATE, {
      timeout: 8000,
      predicate: (p) => Boolean(p.state?.you),
    });
    const reState = initial.state as GameState;
    expect(reState.you.playerId).toBe(reconnectPlayerId);
    expect(reState.myTicket?.id).toBe(expectedTicketId);
    if (markNumber !== undefined) {
      expect(reState.myTicket?.marks).toContain(markNumber);
    }
    expect(reState.round!.calledNumbers.map((c) => c.number)).toEqual(callAcks.map((a) => a.called.number));
    ctx.players[1] = reconnected;
    ctx.tokens.set(reconnected, token);

    // Switch to automatic calling (5s) and verify the server calls numbers.
    const autoMark = ctx.players[3].mark();
    const modeRes = await ctx.host.emitAck(CLIENT_EVENTS.NUMBER_MODE_CHANGE, { mode: 'AUTO', intervalSec: 5 });
    expect(modeRes.ok).toBe(true);
    const autoAnnounce = await ctx.players[3].waitFor(SERVER_EVENTS.NUMBER_ANNOUNCED, {
      from: autoMark,
      timeout: 9000,
    });
    expect(autoAnnounce.called.sequence).toBe(4);

    const autoCount = (await ctx.host.sync()).round!.calledCount;
    expect(autoCount).toBe(4);

    // Host disconnect pauses automatic calling.
    const otherMark = ctx.players[3].mark();
    const hostToken = ctx.tokens.get(ctx.host)!;
    ctx.host.close();
    const paused = await ctx.players[3].waitFor(SERVER_EVENTS.GAME_PAUSED, { from: otherMark, timeout: 5000 });
    expect(paused.reason).toBe('HOST_DISCONNECTED');
    await sleep(5800);
    const pausedState = await ctx.players[3].sync();
    expect(pausedState.round!.status).toBe('PAUSED');
    expect(pausedState.round!.pauseReason).toBe('HOST_DISCONNECTED');
    expect(pausedState.round!.calledCount).toBe(autoCount);
    const pausedAnnouncements = ctx.players[3].events
      .slice(otherMark)
      .filter((e) => e.event === SERVER_EVENTS.NUMBER_ANNOUNCED);
    expect(pausedAnnouncements).toHaveLength(0);

    // Host reconnects with the same token: privileges and automatic calling resume.
    const hostBack = new Client('host-reconnected');
    await hostBack.connect(url, hostToken);
    const resumed = await ctx.players[3].waitFor(SERVER_EVENTS.GAME_RESUMED, {
      from: ctx.players[3].mark(),
      timeout: 6000,
    });
    expect(resumed.ok ?? true).toBeTruthy();
    ctx.host = hostBack;
    ctx.tokens.set(hostBack, hostToken);
    const hostState = await hostBack.sync();
    expect(hostState.you.role).toBe('HOST');
    expect(hostState.round!.status).toBe('ACTIVE');
    expect(hostState.players).toHaveLength(30);
    // The server continues calling automatically.
    await ctx.players[3].waitFor(SERVER_EVENTS.NUMBER_ANNOUNCED, {
      from: ctx.players[3].mark(),
      timeout: 9000,
      predicate: (p) => p.called.sequence === autoCount + 1,
    });

    // Manual mode, pause / resume, and host ends the round early.
    const manual = await hostBack.emitAck(CLIENT_EVENTS.NUMBER_MODE_CHANGE, { mode: 'MANUAL', intervalSec: 5 });
    expect(manual.ok).toBe(true);
    await sleep(200);
    const countBeforeManual = (await hostBack.sync()).round!.calledCount;
    const manualAck = await callNext(hostBack);
    expect(manualAck.ok).toBe(true);
    expect(manualAck.called.sequence).toBe(countBeforeManual + 1);

    const pause = await hostBack.emitAck(CLIENT_EVENTS.GAME_PAUSE, {});
    expect(pause.ok).toBe(true);
    const callPaused = await callNext(hostBack);
    expect(callPaused.ok).toBe(false);
    expect(callPaused.error.code).toBe('INVALID_STATE');
    const resume = await hostBack.emitAck(CLIENT_EVENTS.GAME_RESUME, {});
    expect(resume.ok).toBe(true);
    const callResumed = await callNext(hostBack);
    expect(callResumed.ok).toBe(true);

    const endMark = ctx.players[3].mark();
    const endRound = await hostBack.emitAck(CLIENT_EVENTS.ROUND_END, {});
    expect(endRound.ok).toBe(true);
    const completed = await ctx.players[3].waitFor(SERVER_EVENTS.ROUND_COMPLETED, { from: endMark });
    expect(completed.results.endReason).toBe('HOST');
    expect(completed.results.roundNumber).toBe(2);
    expect(completed.results.totalNumbersCalled).toBe(callResumed.called.sequence);
    expect(completed.results.calledNumbers.map((c: any) => c.number)).toHaveLength(callResumed.called.sequence);

    // Cannot start another round as a non-host.
    const startForbidden = await ctx.players[0].emitAck(CLIENT_EVENTS.ROUND_START, {});
    expect(startForbidden.error.code).toBe('FORBIDDEN');
  });

  it('ends the game, persists everything, and serves authorised JSON exports', async () => {
    // Non-host cannot end the game.
    const forbidden = await ctx.players[0].emitAck(CLIENT_EVENTS.GAME_END, {});
    expect(forbidden.error.code).toBe('FORBIDDEN');

    // Ending the game while a round is active is rejected (round 2 is completed now, so allowed).
    const mark = ctx.players[2].mark();
    const end = await ctx.host.emitAck(CLIENT_EVENTS.GAME_END, {});
    expect(end.ok).toBe(true);
    const completed = await ctx.players[2].waitFor(SERVER_EVENTS.GAME_COMPLETED, { from: mark });
    const results = completed.results as FinalResults;
    ctx.latestFinalResults = results;
    expect(results.gameId).toBe(ctx.gameId);
    expect(results.status).toBe('COMPLETED');
    expect(results.totalRounds).toBe(2);
    expect(results.totalParticipants).toBe(30);
    expect(results.rounds).toHaveLength(2);
    expect(results.rounds[0].totalNumbersCalled).toBe(90);
    expect(results.playerStats).toHaveLength(30);
    expect(results.numberHistory[0].numbers).toHaveLength(90);

    const finalState = await ctx.host.sync();
    expect(finalState.game.status).toBe('COMPLETED');

    // End room B for history checks.
    const endB = await ctx.roomB.host.emitAck(CLIENT_EVENTS.GAME_END, {});
    expect(endB.ok).toBe(true);

    const hostToken = ctx.tokens.get(ctx.host)!;

    // Unauthorised export access is refused.
    const noToken = await fetch(`${url}/api/games/${ctx.gameId}/export`);
    expect(noToken.status).toBe(403);
    const ownHistoryRes = await fetch(`${url}/api/history?tokens=${encodeURIComponent(hostToken)}`);
    expect(ownHistoryRes.status).toBe(200);

    // Full export.
    const fullRes = await fetch(`${url}/api/games/${ctx.gameId}/export?scope=full`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    expect(fullRes.status).toBe(200);
    const raw = await fullRes.text();
    expect(raw).not.toContain('tokenHash');
    expect(raw).not.toContain(hostToken);
    const full = JSON.parse(raw) as GameExport;
    expect(full.format).toBe('housie-arena.export');
    expect(full.formatVersion).toBe(1);
    expect(full.scope).toBe('full');
    expect(full.game_id).toBe(ctx.gameId);
    expect(full.room_code).toBe(ctx.code);
    expect(full.status).toBe('COMPLETED');
    expect(full.host_id).toBeTruthy();
    expect(full.players).toHaveLength(30);
    expect(full.rounds).toHaveLength(2);
    const r1 = full.rounds[0] as any;
    expect(r1.calledNumbers).toHaveLength(90);
    expect(r1.tickets).toHaveLength(30);
    expect(r1.prizes.length).toBe(7);
    expect(r1.claims.some((c: any) => c.status === 'WON')).toBe(true);
    expect(r1.claims.some((c: any) => c.status === 'REJECTED')).toBe(true);
    expect(r1.results.winners.some((w: any) => w.prizeType === 'FULL_HOUSE')).toBe(true);
    for (const t of r1.tickets) {
      expect(validateTicket(t.grid).valid).toBe(true);
      expect(t.numbers).toHaveLength(15);
    }
    const r2 = full.rounds[1] as any;
    expect(r2.status).toBe('COMPLETED');
    expect(r2.endReason).toBe('HOST');
    expect(r2.tickets).toHaveLength(30);
    expect(full.final_results.totalRounds).toBe(2);
    // Marked numbers from round 2 are exported.
    const marked = r2.tickets.filter((t: any) => t.markedNumbers.length > 0);
    expect(marked.length).toBeGreaterThanOrEqual(1);

    // Round export.
    const roundRes = await fetch(`${url}/api/games/${ctx.gameId}/rounds/1/export`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    expect(roundRes.status).toBe(200);
    const roundExport = (await roundRes.json()) as GameExport;
    expect(roundExport.scope).toBe('round');
    expect(roundExport.rounds).toHaveLength(1);
    expect((roundExport.rounds[0] as any).roundNumber).toBe(1);

    // Summary export omits ticket grids and claims.
    const summaryRes = await fetch(`${url}/api/games/${ctx.gameId}/export?scope=summary`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    const summary = (await summaryRes.json()) as GameExport;
    expect(summary.scope).toBe('summary');
    expect((summary.rounds[0] as any).tickets).toEqual([]);
    expect((summary.rounds[0] as any).claims).toEqual([]);
    expect(summary.final_results.totalRounds).toBe(2);

    // History lists the game for the host token.
    const historyRes = await fetch(`${url}/api/history?tokens=${encodeURIComponent(hostToken)}`);
    const history = (await historyRes.json()) as { games: any[] };
    expect(history.games).toHaveLength(1);
    expect(history.games[0]).toMatchObject({ gameId: ctx.gameId, roomCode: ctx.code, status: 'COMPLETED' });
    expect(history.games[0].totalRounds).toBe(2);

    // Database persistence checks.
    const counts = {
      games: await server.prisma.game.count({ where: { id: ctx.gameId } }),
      players: await server.prisma.player.count({ where: { gameId: ctx.gameId } }),
      rounds: await server.prisma.round.count({ where: { gameId: ctx.gameId } }),
      tickets: await server.prisma.ticket.count({ where: { round: { gameId: ctx.gameId } } }),
      called: await server.prisma.calledNumber.count({ where: { round: { gameId: ctx.gameId } } }),
      prizes: await server.prisma.prize.count({ where: { round: { gameId: ctx.gameId } } }),
      claimsWon: await server.prisma.prizeClaim.count({
        where: { status: 'WON', round: { gameId: ctx.gameId } },
      }),
      events: await server.prisma.gameEvent.count({ where: { gameId: ctx.gameId } }),
      chat: await server.prisma.chatMessage.count({ where: { gameId: ctx.gameId } }),
    };
    expect(counts.players).toBe(30);
    expect(counts.rounds).toBe(2);
    expect(counts.tickets).toBe(60);
    expect(counts.called).toBe(90 + r2.calledNumbers.length);
    expect(counts.prizes).toBe(14);
    expect(counts.claimsWon).toBeGreaterThanOrEqual(3);
    expect(counts.events).toBeGreaterThan(90);
    expect(counts.chat).toBeGreaterThan(0);

    // Restart the server against the same database: state is recovered from PostgreSQL.
    await server.close();
    server = await createHousieServer({ databaseUrl, corsOrigins: '*', logger: createLogger('silent') });
    const newPort = await server.listen(0, '127.0.0.1');
    const newUrl = `http://127.0.0.1:${newPort}`;

    const restartedHost = new Client('host-after-restart');
    await restartedHost.connect(newUrl, hostToken);
    const syncEvent = await restartedHost.waitFor(SERVER_EVENTS.ROOM_STATE_UPDATE, {
      timeout: 8000,
      predicate: (p) => Boolean(p.state?.you),
    });
    const restored = syncEvent.state as GameState;
    expect(restored.game.id).toBe(ctx.gameId);
    expect(restored.game.status).toBe('COMPLETED');
    expect(restored.you.role).toBe('HOST');
    expect(restored.players).toHaveLength(30);
    expect(restored.round!.roundNumber).toBe(2);
    expect(restored.round!.status).toBe('COMPLETED');
    expect(restored.round!.calledNumbers).toHaveLength(r2.calledNumbers.length);
    expect(restored.chat.length).toBeGreaterThan(0);
    const exportAfterRestart = await fetch(`${newUrl}/api/games/${ctx.gameId}/export`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    expect(exportAfterRestart.status).toBe(200);
    restartedHost.close();
    ctx.host = restartedHost;
  });
});
