import type { GameState, RoundResultWinner, RoundResults, RoundView } from '@housie/shared';

/** Build the same results structure the server produces, from live round state. */
export function roundResultsFromState(game: GameState, round: RoundView): RoundResults {
  const winners: RoundResultWinner[] = [];
  const unawardedPrizes: RoundResults['unawardedPrizes'] = [];
  for (const p of round.prizes) {
    for (const w of p.winners) {
      winners.push({ prizeId: p.id, prizeType: p.type, prizeName: p.name, winner: w });
    }
    if (p.enabled && p.winners.length === 0) {
      unawardedPrizes.push({ prizeId: p.id, type: p.type, name: p.name, mandatory: p.mandatory });
    }
  }
  const durationMs = round.endedAt
    ? new Date(round.endedAt).getTime() - new Date(round.startedAt).getTime()
    : null;
  return {
    roundId: round.id,
    roundNumber: round.roundNumber,
    status: round.status,
    endReason: round.endReason,
    startedAt: round.startedAt,
    endedAt: round.endedAt,
    durationMs,
    totalParticipants: game.players.length,
    totalNumbersCalled: round.calledNumbers.length,
    calledNumbers: round.calledNumbers,
    winners,
    unawardedPrizes,
  };
}
