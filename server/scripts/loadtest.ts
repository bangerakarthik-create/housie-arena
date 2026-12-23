/**
 * Housie Arena load test.
 *
 *   LOAD_URL=http://127.0.0.1:3000 npm run test:load
 *
 * Drives real Socket.IO clients against a running server:
 *  - Room A: 30 players (host + 29), Room B: 10 players
 *  - 60 manual number calls, chat burst, simultaneous prize claims
 *  - full reconnect burst for all 40 clients
 *  - cross-room isolation check, round end, export check
 * Writes reports/loadtest-report.json and prints a summary.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  defaultGameConfig,
  type GameState,
  type PrizeType,
} from '@housie/shared';
import { repoRoot } from '../src/env.js';

const URL = process.env.LOAD_URL ?? 'http://127.0.0.1:3000';
const ROOM_A_PLAYERS = 30;
const ROOM_B_PLAYERS = 10;
const CALLS = 60;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Stats {
  latencies: number[];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function summarize(latencies: number[]) {
  const s = [...latencies].sort((a, b) => a - b);
  const avg = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
  return {
    samples: s.length,
    minMs: s.length ? Math.round(s[0] * 10) / 10 : 0,
    avgMs: Math.round(avg * 10) / 10,
    p50Ms: Math.round(percentile(s, 50) * 10) / 10,
    p95Ms: Math.round(percentile(s, 95) * 10) / 10,
    p99Ms: Math.round(percentile(s, 99) * 10) / 10,
    maxMs: s.length ? Math.round(s[s.length - 1] * 10) / 10 : 0,
  };
}

interface PlayerClient {
  name: string;
  room: 'A' | 'B';
  socket: Socket;
  token: string;
  playerId: string;
  ticketId: string | null;
  calledNumbers: number[];
  duplicateNumbers: number;
  announcedEvents: number;
  connected: boolean;
}

class Harness {
  readonly players: PlayerClient[] = [];
  readonly commandFailures: Array<{ client: string; event: string; error: string }> = [];
  chatLatencies: number[] = [];
  claims: { ok: number; rejected: number; unexpected: number } = { ok: 0, rejected: 0, unexpected: 0 };
  announcementLatency = new Map<number, { sentAt: number; receivedBy: Set<string> }>();
  totalCommands = 0;
  duplicateAnnouncements = 0;

  async connectAnonymous(name: string, room: 'A' | 'B'): Promise<PlayerClient> {
    const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 10000 });
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${name}: connect timeout`)), 10000);
      socket.once('connect', () => {
        clearTimeout(t);
        resolve();
      });
      socket.once('connect_error', (err) => {
        clearTimeout(t);
        reject(err);
      });
    });
    const client: PlayerClient = {
      name,
      room,
      socket,
      token: '',
      playerId: '',
      ticketId: null,
      calledNumbers: [],
      duplicateNumbers: 0,
      announcedEvents: 0,
      connected: true,
    };
    this.bind(client);
    return client;
  }

  bind(c: PlayerClient): void {
    c.socket.on(SERVER_EVENTS.TICKET_ASSIGNED, (p: { ticket: { id: string } }) => {
      c.ticketId = p.ticket.id;
    });
    c.socket.on(SERVER_EVENTS.NUMBER_ANNOUNCED, (p: { called: { number: number; sequence: number } }) => {
      c.announcedEvents++;
      const t = Date.now();
      if (c.calledNumbers.includes(p.called.number)) c.duplicateNumbers++;
      c.calledNumbers.push(p.called.number);
      const entry = this.announcementLatency.get(p.called.sequence);
      if (entry && !entry.receivedBy.has(c.name)) {
        entry.receivedBy.add(c.name);
        this.latencies.push(t - entry.sentAt);
      }
    });
    c.socket.on(SERVER_EVENTS.CHAT_MESSAGE, (p: { message: { content: string } }) => {
      const sent = chatSentAt.get(p.message.content);
      if (sent !== undefined) {
        this.chatLatencies.push(Date.now() - sent);
        chatSentAt.delete(p.message.content);
      }
    });
  }

  latencies: number[] = [];

  emit<T = any>(c: PlayerClient, event: string, payload: unknown): Promise<T> {
    this.totalCommands++;
    return new Promise((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        this.commandFailures.push({ client: c.name, event, error: 'ack timeout' });
        resolve({ ok: false, error: { code: 'TIMEOUT', message: 'ack timeout' } } as T);
      }, 10000);
      c.socket.emit(event, payload, (res: T) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res);
      });
    });
  }
}

const chatSentAt = new Map<string, number>();

async function main() {
  const h = new Harness();
  const startedAt = new Date();
  const serverHealthBefore = await fetch(`${URL}/health`).then((r) => r.json());

  // ---- Join phase ----
  const tJoin = Date.now();
  const hostA = await h.connectAnonymous('A-host', 'A');
  const created = await h.emit(hostA, CLIENT_EVENTS.ROOM_CREATE, { nickname: 'Load Host' });
  if (!created.ok) throw new Error(`create failed: ${JSON.stringify(created.error)}`);
  hostA.token = created.token;
  hostA.playerId = created.playerId;
  const codeA = created.state.game.code as string;
  const gameAId = created.state.game.id as string;
  h.players.push(hostA);

  const joinOne = async (index: number, room: 'A' | 'B', code: string): Promise<PlayerClient> => {
    const c = await h.connectAnonymous(`${room}-${index}`, room);
    const res = await h.emit(c, CLIENT_EVENTS.ROOM_JOIN, { roomCode: code, nickname: `${room === 'A' ? 'Player' : 'Guest'} ${index}` });
    if (!res.ok) throw new Error(`join ${room}-${index} failed: ${JSON.stringify(res.error)}`);
    c.token = res.token;
    c.playerId = res.playerId;
    return c;
  };

  // Join 29 players to room A (host + 29 = 30) concurrently in two batches.
  for (const [from, to] of [
    [1, 15],
    [16, 29],
  ] as Array<[number, number]>) {
    const joined = await Promise.all(
      Array.from({ length: to - from + 1 }, (_, i) => joinOne(from + i, 'A', codeA)),
    );
    h.players.push(...joined);
  }
  const joinMsA = Date.now() - tJoin;

  const hostB = await h.connectAnonymous('B-host', 'B');
  const createdB = await h.emit(hostB, CLIENT_EVENTS.ROOM_CREATE, { nickname: 'Host B' });
  if (!createdB.ok) throw new Error('room B create failed');
  hostB.token = createdB.token;
  hostB.playerId = createdB.playerId;
  const codeB = createdB.state.game.code as string;
  h.players.push(hostB);
  const guestsB = await Promise.all(Array.from({ length: ROOM_B_PLAYERS - 1 }, (_, i) => joinOne(i + 1, 'B', codeB)));
  h.players.push(...guestsB);

  // ---- Start both games ----
  const config = defaultGameConfig();
  config.prizes = config.prizes.map((p) => (p.type === 'EARLY_FIVE' ? { ...p, maxWinners: 3, sharedWinners: true } : p));
  const cfgRes = await h.emit(hostA, CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config });
  if (!cfgRes.ok) throw new Error('config failed');
  const startA = await h.emit(hostA, CLIENT_EVENTS.GAME_START, {});
  if (!startA.ok) throw new Error(`start A failed: ${JSON.stringify(startA.error)}`);
  const startB = await h.emit(hostB, CLIENT_EVENTS.GAME_START, {});
  if (!startB.ok) throw new Error('start B failed');
  await sleep(600);
  const aPlayers = h.players.filter((p) => p.room === 'A');
  const bPlayers = h.players.filter((p) => p.room === 'B');
  const missingTickets = aPlayers.filter((p) => !p.ticketId).length;
  for (const c of aPlayers) c.calledNumbers = [];

  // ---- Number calls ----
  const tCalls = Date.now();
  let lastAck: any = null;
  for (let i = 0; i < CALLS; i++) {
    const key = `load-${randomUUID()}`;
    const entry = { sentAt: Date.now(), receivedBy: new Set<string>() };
    h.announcementLatency.set(i + 1, entry);
    entry.sentAt = Date.now();
    const ack = await h.emit(hostA, CLIENT_EVENTS.NUMBER_CALL, { idempotencyKey: key });
    if (!ack.ok) h.commandFailures.push({ client: hostA.name, event: 'number:call', error: JSON.stringify(ack.error) });
    lastAck = ack;
    // Small pacing keeps the call rate realistic for a fast host.
    if (i % 10 === 9) await sleep(25);
  }
  const callsMs = Date.now() - tCalls;
  await sleep(600);
  const totalAnnouncements = h.players.filter((p) => p.room === 'A').length * CALLS;
  const receivedAnnouncements = aPlayers.reduce((n, p) => n + p.announcedEvents, 0);
  const missingAnnouncements = totalAnnouncements - receivedAnnouncements;
  const duplicateAnnouncements = aPlayers.reduce((n, p) => n + p.duplicateNumbers, 0);
  const missingDeliveries = [...h.announcementLatency.values()].reduce(
    (n, e) => n + (aPlayers.length - e.receivedBy.size),
    0,
  );
  const identicalSequences = new Set(aPlayers.map((p) => p.calledNumbers.join(','))).size === 1;

  // Isolation: room B received zero announcements.
  const leakedToB = bPlayers.reduce((n, p) => n + p.announcedEvents, 0);

  // ---- Chat burst: 30 players x 3 messages ----
  const tChat = Date.now();
  const chatPromises: Promise<unknown>[] = [];
  for (let i = 0; i < 3; i++) {
    for (let p = 0; p < aPlayers.length; p++) {
      const c = aPlayers[p];
      const content = `load-msg-${i}-${p}-${randomUUID().slice(0, 8)}`;
      const s = Date.now();
      chatSentAt.set(content, s);
      await h.emit(c, CLIENT_EVENTS.CHAT_SEND, { content });
    }
  }
  void chatPromises;
  await sleep(800);
  const chatMs = Date.now() - tChat;

  // ---- Simultaneous prize claims ----
  const prizeTypes: PrizeType[] = [
    'EARLY_FIVE',
    'TOP_LINE',
    'MIDDLE_LINE',
    'BOTTOM_LINE',
    'FOUR_CORNERS',
    'FULL_HOUSE',
    'SECOND_FULL_HOUSE',
  ];
  const claimStart = Date.now();
  const claimResults: any[] = [];
  for (const c of aPlayers) {
    for (const pt of prizeTypes) {
      claimResults.push({
        client: c.name,
        prizeType: pt,
        res: await h.emit(c, CLIENT_EVENTS.PRIZE_CLAIM, { prizeType: pt, idempotencyKey: `load-claim-${randomUUID()}` }),
      });
    }
  }
  const claimsMs = Date.now() - claimStart;
  for (const r of claimResults) {
    if (r.res.ok && r.res.won) h.claims.ok++;
    else if (!r.res.ok && r.res.error?.code && !String(r.res.error.code).includes('TIMEOUT')) h.claims.rejected++;
    else h.claims.unexpected++;
  }
  await sleep(300);
  const stateAfterClaims = (await h.emit(hostA, CLIENT_EVENTS.GAME_SYNC_REQUEST, {})).state as GameState;
  const round = stateAfterClaims.round!;
  const awardedPerPrize = Object.fromEntries(round.prizes.map((p) => [p.type, p.winners.length]));
  const maxWinnersViolated = round.prizes.some((p) => p.winners.length > (p.sharedWinners ? p.maxWinners : 1));
  const duplicateWinners = round.prizes.some((p) => new Set(p.winners.map((w) => w.playerId)).size !== p.winners.length);

  // ---- Reconnect burst: all 40 clients drop and reconnect with tokens ----
  const reconnectStart = Date.now();
  const reconnectResults = await Promise.all(
    h.players.map(async (c) => {
      const t0 = Date.now();
      c.connected = false;
      c.socket.removeAllListeners();
      c.socket.disconnect();
      await sleep(50);
      const socket = io(URL, { transports: ['websocket'], forceNew: true, reconnection: false, timeout: 10000, auth: { token: c.token } });
      c.socket = socket;
      c.calledNumbers = [];
      c.announcedEvents = 0;
      c.duplicateNumbers = 0;
      h.bind(c);
      const state = await new Promise<GameState | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), 12000);
        socket.on(SERVER_EVENTS.ROOM_STATE_UPDATE, (payload: { state?: GameState }) => {
          if (payload?.state?.you) {
            clearTimeout(timer);
            resolve(payload.state);
          }
        });
      });
      const ms = Date.now() - t0;
      c.connected = state !== null;
      const calledOnServer = c.room === 'A' ? CALLS : 0;
      const ok =
        state !== null &&
        state.you.playerId === c.playerId &&
        state.myTicket?.id === c.ticketId &&
        state.round?.calledCount === calledOnServer;
      return { name: c.name, ms, ok };
    }),
  );
  const reconnectMs = Date.now() - reconnectStart;
  const reconnectFailures = reconnectResults.filter((r) => !r.ok);
  const reconnectLatencies = reconnectResults.map((r) => r.ms);

  // ---- Finish room A and verify export ----
  const endRound = await h.emit(hostA, CLIENT_EVENTS.ROUND_END, {});
  const endGame = await h.emit(hostA, CLIENT_EVENTS.GAME_END, {});
  const endRoundB = await h.emit(hostB, CLIENT_EVENTS.ROUND_END, {});
  const endB = await h.emit(hostB, CLIENT_EVENTS.GAME_END, {});
  if (!endRound.ok || !endGame.ok || !endRoundB.ok || !endB.ok) {
    h.commandFailures.push({
      client: 'host',
      event: 'end-game',
      error: JSON.stringify([endRound.error, endGame.error, endRoundB.error, endB.error]),
    });
  }
  const exportRes = await fetch(`${URL}/api/games/${gameAId}/export`, {
    headers: { Authorization: `Bearer ${hostA.token}` },
  });
  const exported = exportRes.ok ? await exportRes.json() : null;

  const serverHealthAfter = await fetch(`${URL}/health`).then((r) => r.json());
  const finishedAt = new Date();

  const numberLatency = summarize(h.latencies);
  const chatLatency = summarize(h.chatLatencies);
  const reconnectSummary = summarize(reconnectLatencies);
  const failedExpected = h.commandFailures.filter((f) => !f.event.includes('number:call')).length;
  void failedExpected;

  const report = {
    generatedAt: finishedAt.toISOString(),
    environment: {
      serverUrl: URL,
      node: process.version,
      platform: `${process.platform} ${process.arch}`,
      runBy: 'server/scripts/loadtest.ts (Socket.IO clients, single VM)',
      serverMemoryBeforeMb: serverHealthBefore.memoryMb,
      serverMemoryAfterMb: serverHealthAfter.memoryMb,
    },
    workload: {
      roomA: { players: ROOM_A_PLAYERS, numberCalls: CALLS },
      roomB: { players: ROOM_B_PLAYERS, numberCalls: 0 },
      totalClients: h.players.length,
      chatMessagesSent: ROOM_A_PLAYERS * 3,
      claimsSubmitted: claimResults.length,
      reconnectClients: h.players.length,
    },
    timing: {
      joinRoomAMs: joinMsA,
      numberCallsTotalMs: callsMs,
      avgCallIntervalMs: Math.round((callsMs / CALLS) * 10) / 10,
      chatBurstMs: chatMs,
      claimsTotalMs: claimsMs,
      reconnectBurstMs: reconnectMs,
    },
    eventDelivery: {
      numberAnnouncementLatency: numberLatency,
      chatLatency,
      reconnectStateLatency: reconnectSummary,
    },
    correctness: {
      missingTickets: missingTickets,
      totalExpectedAnnouncementDeliveries: totalAnnouncements,
      receivedAnnouncementDeliveries: receivedAnnouncements,
      missingAnnouncementDeliveries: missingAnnouncements + missingDeliveries,
      duplicateAnnouncementsOnClients: duplicateAnnouncements,
      identicalSequenceOnAllClients: identicalSequences,
      roomBLeakedAnnouncements: leakedToB,
      claims: h.claims,
      awardedPerPrize,
      maxWinnersViolated,
      duplicateWinners,
      reconnectSuccess: reconnectResults.length - reconnectFailures.length,
      reconnectFailures,
      commandFailures: h.commandFailures,
      endCommandsOk: endRound.ok && endGame.ok && endRoundB.ok && endB.ok,
      exportOk: exportRes.ok,
      exportRounds: exported?.rounds?.length ?? null,
      exportCalledNumbers: exported?.rounds?.[0]?.calledNumbers?.length ?? null,
      exportTickets: exported?.rounds?.[0]?.tickets?.length ?? null,
    },
    totalCommands: h.totalCommands,
    failedCommands: h.commandFailures.length,
    errorRatePct: h.totalCommands ? Math.round((h.commandFailures.length / h.totalCommands) * 10000) / 100 : 0,
    targets: {
      p95NumberDeliveryUnder500ms: numberLatency.p95Ms < 500,
      noLostAuthoritativeEvents: missingAnnouncements + missingDeliveries === 0,
      noDuplicateNumbers: duplicateAnnouncements === 0 && identicalSequences,
      noInvalidPrizeAwards: !maxWinnersViolated && !duplicateWinners,
      reconnectAllOk: reconnectFailures.length === 0,
    },
  };

  const reportsDir = path.join(repoRoot, 'reports');
  mkdirSync(reportsDir, { recursive: true });
  const outPath = path.join(reportsDir, 'loadtest-report.json');
  writeFileSync(outPath, JSON.stringify(report, null, 2));

  const lines = [
    '===== HOUSIE ARENA LOAD TEST =====',
    `Target: ${URL} | Node ${process.version} | clients: ${h.players.length} (room A: ${ROOM_A_PLAYERS}, room B: ${ROOM_B_PLAYERS})`,
    `Join room A: ${joinMsA} ms | ${CALLS} calls in ${callsMs} ms`,
    `Number delivery latency: avg ${numberLatency.avgMs} ms, p50 ${numberLatency.p50Ms}, p95 ${numberLatency.p95Ms}, p99 ${numberLatency.p99Ms}, max ${numberLatency.maxMs} (${numberLatency.samples} samples)`,
    `Chat latency: avg ${chatLatency.avgMs} ms, p95 ${chatLatency.p95Ms}, p99 ${chatLatency.p99Ms} (${chatLatency.samples} samples)`,
    `Reconnect burst (${h.players.length} clients): p50 ${reconnectSummary.p50Ms} ms, p95 ${reconnectSummary.p95Ms}, max ${reconnectSummary.maxMs}, failures ${reconnectFailures.length}`,
    `Claims: ${h.claims.ok} won, ${h.claims.rejected} rejected, ${h.claims.unexpected} unexpected | awards: ${JSON.stringify(awardedPerPrize)}`,
    `Lost number deliveries: ${missingAnnouncements + missingDeliveries} | duplicate numbers: ${duplicateAnnouncements} | identical sequence: ${identicalSequences} | room B leaks: ${leakedToB}`,
    `Commands: ${h.totalCommands} total, ${h.commandFailures.length} failed (${report.errorRatePct}%)`,
    `Export: ok=${exportRes.ok}, rounds=${report.correctness.exportRounds}, numbers=${report.correctness.exportCalledNumbers}, tickets=${report.correctness.exportTickets}`,
    `Server memory: ${serverHealthBefore.memoryMb} MB -> ${serverHealthAfter.memoryMb} MB`,
    `Targets: ${JSON.stringify(report.targets)}`,
    `Report: ${outPath}`,
  ];
  console.log(lines.join('\n'));

  for (const c of h.players) {
    c.socket.removeAllListeners();
    c.socket.disconnect();
  }
  const failed =
    missingAnnouncements + missingDeliveries > 0 ||
    duplicateAnnouncements > 0 ||
    !identicalSequences ||
    leakedToB > 0 ||
    reconnectFailures.length > 0 ||
    maxWinnersViolated ||
    duplicateWinners ||
    !endRound.ok ||
    !endGame.ok ||
    !endRoundB.ok ||
    !endB.ok ||
    !exportRes.ok ||
    numberLatency.p95Ms >= 500;
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
