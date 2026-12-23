import {
  ROWS,
  type PrizeType,
  type TicketGrid,
} from '@housie/shared';
import { fourCornersNumbers, rowNumbers, ticketNumbers } from './tickets.js';

export interface PrizeEvaluation {
  satisfied: boolean;
  /** Announcement sequence number at which the condition became true, if satisfied. */
  completedAtSeq: number | null;
}

/**
 * All numbers involved in a prize. EARLY_FIVE and FULL_HOUSE use the full
 * ticket; lines use the row; FOUR_CORNERS uses the four corner numbers.
 */
export function prizeRequiredNumbers(type: PrizeType, grid: TicketGrid): number[] {
  switch (type) {
    case 'EARLY_FIVE':
    case 'FULL_HOUSE':
    case 'SECOND_FULL_HOUSE':
      return ticketNumbers(grid);
    case 'TOP_LINE':
      return rowNumbers(grid, 0);
    case 'MIDDLE_LINE':
      return rowNumbers(grid, 1);
    case 'BOTTOM_LINE':
      return rowNumbers(grid, 2);
    case 'FOUR_CORNERS':
      return fourCornersNumbers(grid);
  }
}

/**
 * Evaluate a prize for a ticket against the official called-number sequence.
 * `seqByNumber` maps each called number to its 1-based announcement sequence.
 *
 * The result is independent of the player's marking history: it only looks at
 * the ticket and the server's called sequence.
 */
export function evaluatePrize(
  type: PrizeType,
  grid: TicketGrid,
  seqByNumber: ReadonlyMap<number, number>,
): PrizeEvaluation {
  const has = (n: number) => seqByNumber.has(n);
  const seqOf = (n: number) => seqByNumber.get(n) as number;

  if (type === 'EARLY_FIVE') {
    const calledSeqs = ticketNumbers(grid)
      .filter(has)
      .map(seqOf)
      .sort((a, b) => a - b);
    if (calledSeqs.length < 5) return { satisfied: false, completedAtSeq: null };
    return { satisfied: true, completedAtSeq: calledSeqs[4] };
  }

  const required = prizeRequiredNumbers(type, grid);
  if (required.length === 0) return { satisfied: false, completedAtSeq: null };
  if (!required.every(has)) return { satisfied: false, completedAtSeq: null };
  const completedAtSeq = Math.max(...required.map(seqOf));
  return { satisfied: true, completedAtSeq };
}

/** Number of required numbers currently called (for progress display / hints). */
export function prizeProgress(
  type: PrizeType,
  grid: TicketGrid,
  called: ReadonlySet<number>,
): { called: number; total: number; numbers: number[] } {
  const numbers = prizeRequiredNumbers(type, grid);
  const total = type === 'EARLY_FIVE' ? 5 : numbers.length;
  const calledCount = Math.min(total, numbers.filter((n) => called.has(n)).length);
  return { called: calledCount, total, numbers };
}

export { ROWS };
