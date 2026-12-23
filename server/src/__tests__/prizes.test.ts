import { describe, expect, it } from 'vitest';
import type { TicketGrid } from '@housie/shared';
import { evaluatePrize, prizeRequiredNumbers, prizeProgress } from '../game/prizes.js';
import { fourCornersNumbers, rowNumbers, ticketNumbers } from '../game/tickets.js';

const grid: TicketGrid = [
  [1, 10, null, 30, null, null, 60, null, 80],
  [null, 11, 20, null, 40, null, 61, 70, null],
  [null, null, 21, null, 41, 50, null, 71, 90],
];

/** Build a sequence map from an ordered call list. */
function seqMap(order: number[]): Map<number, number> {
  const m = new Map<number, number>();
  order.forEach((n, i) => m.set(n, i + 1));
  return m;
}

describe('prize required numbers', () => {
  it('uses the right numbers for every prize type', () => {
    expect(prizeRequiredNumbers('EARLY_FIVE', grid)).toEqual(ticketNumbers(grid));
    expect(prizeRequiredNumbers('TOP_LINE', grid)).toEqual(rowNumbers(grid, 0));
    expect(prizeRequiredNumbers('TOP_LINE', grid)).toEqual([1, 10, 30, 60, 80]);
    expect(prizeRequiredNumbers('MIDDLE_LINE', grid)).toEqual([11, 20, 40, 61, 70]);
    expect(prizeRequiredNumbers('BOTTOM_LINE', grid)).toEqual([21, 41, 50, 71, 90]);
    expect(prizeRequiredNumbers('FOUR_CORNERS', grid)).toEqual(fourCornersNumbers(grid));
    expect(prizeRequiredNumbers('FOUR_CORNERS', grid)).toEqual([1, 80, 21, 90]);
    expect(prizeRequiredNumbers('FULL_HOUSE', grid)).toHaveLength(15);
    expect(prizeRequiredNumbers('SECOND_FULL_HOUSE', grid)).toHaveLength(15);
  });
});

describe('Early Five', () => {
  it('is not satisfied with fewer than five ticket numbers called', () => {
    const m = seqMap([1, 10, 11, 20]);
    expect(evaluatePrize('EARLY_FIVE', grid, m)).toEqual({ satisfied: false, completedAtSeq: null });
  });

  it('is satisfied with any five ticket numbers and reports the 5th announcement', () => {
    const m = seqMap([2, 3, 41, 1, 80, 21, 4]); // 2, 3, 4 are not on the ticket
    const res = evaluatePrize('EARLY_FIVE', grid, m);
    // Called ticket numbers: 41 (seq3), 1 (seq4), 80 (seq5), 21 (seq6) -> only 4
    expect(res.satisfied).toBe(false);
    const m2 = seqMap([2, 3, 41, 1, 80, 21, 71, 4]);
    const res2 = evaluatePrize('EARLY_FIVE', grid, m2);
    expect(res2).toEqual({ satisfied: true, completedAtSeq: 7 });
  });

  it('ignores numbers that are not on the ticket', () => {
    const order = [2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15];
    expect(evaluatePrize('EARLY_FIVE', grid, seqMap(order)).satisfied).toBe(false);
  });
});

describe('line prizes', () => {
  it('Top Line requires all five top row numbers', () => {
    const partial = seqMap([1, 10, 30, 60, 11]);
    expect(evaluatePrize('TOP_LINE', grid, partial).satisfied).toBe(false);
    const full = seqMap([80, 1, 10, 60, 30, 11]);
    expect(evaluatePrize('TOP_LINE', grid, full)).toEqual({ satisfied: true, completedAtSeq: 5 });
  });

  it('Middle Line requires all five middle row numbers', () => {
    const m = seqMap([70, 11, 61, 40, 20]);
    expect(evaluatePrize('MIDDLE_LINE', grid, m)).toEqual({ satisfied: true, completedAtSeq: 5 });
    expect(evaluatePrize('TOP_LINE', grid, m).satisfied).toBe(false);
  });

  it('Bottom Line requires all five bottom row numbers', () => {
    const m = seqMap([21, 41, 50, 71]);
    expect(evaluatePrize('BOTTOM_LINE', grid, m).satisfied).toBe(false);
    m.set(90, 5);
    expect(evaluatePrize('BOTTOM_LINE', grid, m)).toEqual({ satisfied: true, completedAtSeq: 5 });
  });
});

describe('Four Corners', () => {
  it('requires the four corner numbers only', () => {
    const partial = seqMap([1, 80, 21, 10, 11, 20]);
    expect(evaluatePrize('FOUR_CORNERS', grid, partial).satisfied).toBe(false);
    const full = seqMap([1, 80, 21, 10, 11, 20, 90]);
    expect(evaluatePrize('FOUR_CORNERS', grid, full)).toEqual({ satisfied: true, completedAtSeq: 7 });
  });
});

describe('Full House', () => {
  it('requires all fifteen numbers', () => {
    const ticketNums = ticketNumbers(grid);
    const fourteen = seqMap(ticketNums.slice(0, 14));
    expect(evaluatePrize('FULL_HOUSE', grid, fourteen).satisfied).toBe(false);
    const all = seqMap([...ticketNums].reverse());
    const res = evaluatePrize('FULL_HOUSE', grid, all);
    expect(res.satisfied).toBe(true);
    expect(res.completedAtSeq).toBe(15);
    expect(evaluatePrize('SECOND_FULL_HOUSE', grid, all)).toEqual(res);
  });

  it('reports the announcement sequence of the last required number', () => {
    const order = [1, 2, 3, 10, 11, 20, 30, 40, 41, 50, 60, 61, 70, 71, 80, 21, 90];
    // last ticket number (90) is at sequence 17
    const res = evaluatePrize('FULL_HOUSE', grid, seqMap(order));
    expect(res).toEqual({ satisfied: true, completedAtSeq: 17 });
  });
});

describe('progress helper', () => {
  it('tracks called/total for early five and rows', () => {
    const called = new Set([1, 10, 30]);
    expect(prizeProgress('EARLY_FIVE', grid, called)).toMatchObject({ called: 3, total: 5 });
    expect(prizeProgress('TOP_LINE', grid, called)).toMatchObject({ called: 3, total: 5 });
    expect(prizeProgress('BOTTOM_LINE', grid, called)).toMatchObject({ called: 0, total: 5 });
    expect(prizeProgress('FULL_HOUSE', grid, called)).toMatchObject({ called: 3, total: 15 });
  });
});
