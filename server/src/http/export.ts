import type { PrismaClient } from '@prisma/client';
import {
  EXPORT_FORMAT,
  EXPORT_FORMAT_VERSION,
  type ChatCategory,
  type ClaimStatus,
  type ExportedClaim,
  type ExportedPlayer,
  type ExportedPrize,
  type ExportedRound,
  type ExportedTicket,
  type FinalResults,
  type GameExport,
  type PlayerStats,
  type PrizeType,
  type RoundEndReason,
  type RoundResultWinner,
  type RoundResults,
  type TicketGrid,
} from '@housie/shared';
import { normalizeStoredConfig } from '../game/config.js';

type GameWithRounds = NonNullable<Awaited<ReturnType<typeof loadGameForExport>>>;

export function loadGameForExport(prisma: PrismaClient, gameId: string) {
  return prisma.game.findUnique({
    where: { id: gameId },
    include: {
      players: { orderBy: { label: 'asc' } },
      rounds: {
        orderBy: { roundNumber: 'asc' },
        include: {
          calledNumbers: { orderBy: { sequence: 'asc' } },
          tickets: { include: { player: true } },
          prizes: {
            include: {
              claims: { where: { status: 'WON' }, include: { player: true }, orderBy: { createdAt: 'asc' } },
            },
          },
          claims: { include: { prize: true, player: true }, orderBy: { createdAt: 'asc' } },
        },
      },
    },
  });
}

function buildRoundResults(round: GameWithRounds['rounds'][number], totalParticipants: number): RoundResults {
  const winners: RoundResultWinner[] = [];
  const unawardedPrizes: RoundResults['unawardedPrizes'] = [];
  // Prizes are presented in their canonical configured order.
  for (const prize of round.prizes) {
    for (const claim of prize.claims) {
      winners.push({
        prizeId: prize.id,
        prizeType: prize.type as PrizeType,
        prizeName: prize.name,
        winner: {
          playerId: claim.player.id,
          nickname: claim.player.nickname,
          label: claim.player.label,
          completedAtSeq: claim.completedAtSeq ?? 0,
          awardedAt: claim.createdAt.toISOString(),
        },
      });
    }
    if (prize.enabled && prize.claims.length === 0) {
      unawardedPrizes.push({
        prizeId: prize.id,
        type: prize.type as PrizeType,
        name: prize.name,
        mandatory: prize.mandatory,
      });
    }
  }
  const startedAt = round.startedAt.toISOString();
  const endedAt = round.endedAt ? round.endedAt.toISOString() : null;
  return {
    roundId: round.id,
    roundNumber: round.roundNumber,
    status: round.status,
    endReason: (round.endReason as RoundEndReason | null) ?? null,
    startedAt,
    endedAt,
    durationMs: round.endedAt ? round.endedAt.getTime() - round.startedAt.getTime() : null,
    totalParticipants,
    totalNumbersCalled: round.calledNumbers.length,
    calledNumbers: round.calledNumbers.map((c) => ({
      number: c.number,
      sequence: c.sequence,
      calledAt: c.calledAt.toISOString(),
    })),
    winners,
    unawardedPrizes,
  };
}

export function buildFinalResults(game: GameWithRounds): FinalResults {
  const activePlayers = game.players.filter((p) => !p.isRemoved);
  const rounds = game.rounds.map((r) => buildRoundResults(r, r.tickets.length));

  const stats: PlayerStats[] = activePlayers.map((p) => {
    let roundsPlayed = 0;
    let prizesWon = 0;
    const prizeNames: string[] = [];
    for (const r of game.rounds) {
      if (r.tickets.some((t) => t.playerId === p.id)) roundsPlayed++;
      for (const prize of r.prizes) {
        const won = prize.claims.some((c) => c.playerId === p.id);
        if (won) {
          prizesWon++;
          prizeNames.push(prize.name);
        }
      }
    }
    return {
      playerId: p.id,
      label: p.label,
      nickname: p.nickname,
      role: p.role,
      roundsPlayed,
      prizesWon,
      prizeNames,
    };
  });

  const startedAt = game.startedAt ? game.startedAt.toISOString() : null;
  const endedAt = game.endedAt ? game.endedAt.toISOString() : null;
  return {
    gameId: game.id,
    code: game.code,
    status: game.status,
    hostPlayerId: game.hostPlayerId,
    startedAt,
    endedAt,
    durationMs:
      game.startedAt && game.endedAt ? game.endedAt.getTime() - game.startedAt.getTime() : null,
    totalRounds: game.rounds.length,
    totalParticipants: activePlayers.length,
    rounds,
    playerStats: stats,
    numberHistory: game.rounds.map((r) => ({
      roundNumber: r.roundNumber,
      numbers: r.calledNumbers.map((c) => c.number),
    })),
  };
}

function buildExportedRound(round: GameWithRounds['rounds'][number], scope: GameExport['scope']): ExportedRound {
  const results = buildRoundResults(round, round.tickets.length);
  const prizes: ExportedPrize[] = round.prizes.map((p) => ({
    prizeId: p.id,
    type: p.type as PrizeType,
    name: p.name,
    enabled: p.enabled,
    maxWinners: p.maxWinners,
    sharedWinners: p.sharedWinners,
    mandatory: p.mandatory,
    winningSeq: p.winningSeq,
    awardedAt: p.awardedAt ? p.awardedAt.toISOString() : null,
    winners: p.claims.map((c) => ({
      playerId: c.player.id,
      nickname: c.player.nickname,
      label: c.player.label,
      completedAtSeq: c.completedAtSeq ?? 0,
      awardedAt: c.createdAt.toISOString(),
    })),
  }));

  const claims: ExportedClaim[] = round.claims.map((c) => ({
    claimId: c.id,
    prizeType: c.prize.type as PrizeType,
    prizeName: c.prize.name,
    playerId: c.player.id,
    nickname: c.player.nickname,
    status: c.status as ClaimStatus,
    reason: c.reason,
    completedAtSeq: c.completedAtSeq,
    sequenceAtClaim: round.calledNumbers.filter((n) => n.calledAt <= c.createdAt).length,
    createdAt: c.createdAt.toISOString(),
  }));

  const tickets: ExportedTicket[] = round.tickets.map((t) => {
    const grid = t.grid as unknown as TicketGrid;
    const numbers = grid.flat().filter((n): n is number => typeof n === 'number').sort((a, b) => a - b);
    return {
      ticketId: t.id,
      playerId: t.playerId,
      playerLabel: t.player.label,
      nickname: t.player.nickname,
      grid,
      numbers,
      markedNumbers: t.marks.slice().sort((a, b) => a - b),
    };
  });

  const base: ExportedRound = {
    roundId: round.id,
    roundNumber: round.roundNumber,
    status: round.status,
    endReason: (round.endReason as RoundEndReason | null) ?? null,
    callMode: round.callMode,
    autoIntervalSec: round.autoIntervalSec,
    startedAt: round.startedAt.toISOString(),
    endedAt: round.endedAt ? round.endedAt.toISOString() : null,
    durationMs: results.durationMs,
    calledNumbers: results.calledNumbers,
    tickets,
    prizes,
    claims,
    results,
  };

  if (scope === 'summary') {
    return { ...base, tickets: [], claims: [] };
  }
  return base;
}

/**
 * Build a versioned JSON export for a game. Never includes tokens, token
 * hashes or any credentials.
 */
export async function buildGameExport(
  prisma: PrismaClient,
  gameId: string,
  scope: GameExport['scope'],
  roundNumber?: number,
): Promise<GameExport | null> {
  const game = await loadGameForExport(prisma, gameId);
  if (!game) return null;
  const finalResults = buildFinalResults(game);

  let rounds = game.rounds;
  if (scope === 'round') {
    rounds = rounds.filter((r) => r.roundNumber === roundNumber);
  }

  const exportedRounds = rounds.map((r) => buildExportedRound(r, scope));

  const players: GameExport['players'] =
    scope === 'full'
      ? game.players
          .filter((p) => !p.isRemoved)
          .map<ExportedPlayer>((p) => {
            const stat = finalResults.playerStats.find((s) => s.playerId === p.id);
            return {
              playerId: p.id,
              label: p.label,
              nickname: p.nickname,
              role: p.role,
              joinedAt: p.joinedAt.toISOString(),
              roundsPlayed: stat?.roundsPlayed ?? 0,
              prizesWon: stat?.prizesWon ?? 0,
            };
          })
      : game.players
          .filter((p) => !p.isRemoved)
          .map((p) => ({
            playerId: p.id,
            label: p.label,
            nickname: p.nickname,
            role: p.role,
            joinedAt: p.joinedAt.toISOString(),
          }));

  return {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    scope,
    exportedAt: new Date().toISOString(),
    game_id: game.id,
    room_code: game.code,
    status: game.status,
    host_id: game.hostPlayerId,
    game_started_at: game.startedAt ? game.startedAt.toISOString() : null,
    game_ended_at: game.endedAt ? game.endedAt.toISOString() : null,
    game_duration_ms: finalResults.durationMs,
    config: normalizeStoredConfig(game.config),
    players,
    rounds: exportedRounds,
    final_results: finalResults,
  };
}

export function historySummary(exported: GameExport) {
  return {
    gameId: exported.game_id,
    roomCode: exported.room_code,
    status: exported.status,
    startedAt: exported.game_started_at,
    endedAt: exported.game_ended_at,
    durationMs: exported.game_duration_ms,
    totalRounds: exported.final_results.totalRounds,
    totalParticipants: exported.final_results.totalParticipants,
    myPrizes: exported.final_results.playerStats.reduce((acc, p) => acc + p.prizesWon, 0),
    winners: exported.final_results.rounds.map((r) => ({
      roundNumber: r.roundNumber,
      winners: r.winners.map((w) => ({ prizeName: w.prizeName, nickname: w.winner.nickname })),
    })),
  };
}

export type { ChatCategory };
