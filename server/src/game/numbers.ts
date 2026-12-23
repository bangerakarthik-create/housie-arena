import { randomInt } from 'node:crypto';
import { NUMBER_MAX, NUMBER_MIN } from '@housie/shared';
import { secureShuffle } from './tickets.js';

/**
 * Pick a uniformly random number from 1..90 that has not been called yet.
 * Uses the OS cryptographic random source. Returns null when all 90 numbers
 * have been called.
 */
export function pickUncalledNumber(called: ReadonlySet<number> | readonly number[]): number | null {
  const calledSet = called instanceof Set ? called : new Set(called);
  const remaining: number[] = [];
  for (let n = NUMBER_MIN; n <= NUMBER_MAX; n++) {
    if (!calledSet.has(n)) remaining.push(n);
  }
  if (remaining.length === 0) return null;
  return remaining[randomInt(remaining.length)];
}

/** A complete random permutation of 1..90 (useful for tests and simulations). */
export function generateFullSequence(): number[] {
  const all: number[] = [];
  for (let n = NUMBER_MIN; n <= NUMBER_MAX; n++) all.push(n);
  return secureShuffle(all);
}
