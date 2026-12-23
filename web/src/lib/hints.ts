import type { CalledNumberView, PrizeType, PrizeView, TicketGrid } from '@housie/shared';

/**
 * Client-side hint for the Claim button. This is UX only - the server
 * re-validates every claim against the official ticket and called sequence.
 */

function rowNumbers(grid: TicketGrid, row: number): number[] {
  return grid[row].filter((n): n is number => typeof n === 'number');
}

function requiredNumbers(type: PrizeType, grid: TicketGrid): number[] {
  switch (type) {
    case 'EARLY_FIVE':
    case 'FULL_HOUSE':
    case 'SECOND_FULL_HOUSE':
      return grid.flat().filter((n): n is number => typeof n === 'number').sort((a, b) => a - b);
    case 'TOP_LINE':
      return rowNumbers(grid, 0);
    case 'MIDDLE_LINE':
      return rowNumbers(grid, 1);
    case 'BOTTOM_LINE':
      return rowNumbers(grid, 2);
    case 'FOUR_CORNERS': {
      const top = rowNumbers(grid, 0);
      const bottom = rowNumbers(grid, 2);
      return [top[0], top[top.length - 1], bottom[0], bottom[bottom.length - 1]];
    }
  }
}

export interface ClaimHint {
  won: boolean;
  ready: boolean;
  progress: number;
  total: number;
  note: string | null;
}

export function getClaimHint(
  prize: PrizeView,
  grid: TicketGrid | null,
  calledNumbers: CalledNumberView[],
  allPrizes: PrizeView[],
  selfId: string,
): ClaimHint {
  const total = prize.type === 'EARLY_FIVE' ? 5 : prize.type === 'FULL_HOUSE' || prize.type === 'SECOND_FULL_HOUSE' ? 15 : prize.type === 'FOUR_CORNERS' ? 4 : 5;
  if (!prize.enabled) return { won: false, ready: false, progress: 0, total, note: 'Not played this round' };
  const won = prize.winners.some((w) => w.playerId === selfId);
  if (won) return { won: true, ready: false, progress: total, total, note: 'You won this prize' };
  if (!grid) return { won: false, ready: false, progress: 0, total, note: null };

  const seqByNumber = new Map<number, number>();
  for (const c of calledNumbers) seqByNumber.set(c.number, c.sequence);
  const required = requiredNumbers(prize.type, grid);
  const calledCount = required.filter((n) => seqByNumber.has(n)).length;

  let satisfied = false;
  let completedAtSeq: number | null = null;
  if (prize.type === 'EARLY_FIVE') {
    const seqs = required
      .filter((n) => seqByNumber.has(n))
      .map((n) => seqByNumber.get(n) as number)
      .sort((a, b) => a - b);
    if (seqs.length >= 5) {
      satisfied = true;
      completedAtSeq = seqs[4];
    }
  } else if (required.length > 0 && required.every((n) => seqByNumber.has(n))) {
    satisfied = true;
    completedAtSeq = Math.max(...required.map((n) => seqByNumber.get(n) as number));
  }
  const progress = Math.min(total, calledCount);

  if (!satisfied) {
    return {
      won: false,
      ready: false,
      progress,
      total,
      note: prize.type === 'EARLY_FIVE' ? `${progress}/5 numbers` : `${progress}/${total} called`,
    };
  }

  if (prize.type === 'SECOND_FULL_HOUSE') {
    const fullHouse = allPrizes.find((p) => p.type === 'FULL_HOUSE');
    if (!fullHouse || fullHouse.winners.length === 0) {
      return { won: false, ready: false, progress, total, note: 'Opens after Full House is won' };
    }
    if (fullHouse.winners.some((w) => w.playerId === selfId)) {
      return { won: false, ready: false, progress, total, note: 'Full House winner cannot claim this' };
    }
  }

  if (prize.winners.length > 0) {
    if (!prize.sharedWinners || prize.maxWinners <= 1) {
      return { won: false, ready: false, progress, total, note: `Won by ${prize.winners[0].nickname}` };
    }
    if (prize.winningSeq !== completedAtSeq) {
      return { won: false, ready: false, progress, total, note: 'Won on an earlier announcement' };
    }
    if (prize.winners.length >= prize.maxWinners) {
      return { won: false, ready: false, progress, total, note: 'All winner slots filled' };
    }
  }

  return { won: false, ready: true, progress, total, note: 'Ready to claim!' };
}
