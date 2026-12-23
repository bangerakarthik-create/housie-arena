import { describe, expect, it } from 'vitest';
import { generateFullSequence, pickUncalledNumber } from '../game/numbers.js';

describe('number calling engine', () => {
  it('picks only uncalled numbers in range', () => {
    const called = new Set<number>();
    for (let i = 0; i < 90; i++) {
      const n = pickUncalledNumber(called);
      expect(n).not.toBeNull();
      expect(n!).toBeGreaterThanOrEqual(1);
      expect(n!).toBeLessThanOrEqual(90);
      expect(called.has(n!)).toBe(false);
      called.add(n!);
    }
    expect(called.size).toBe(90);
    expect(pickUncalledNumber(called)).toBeNull();
  });

  it('never returns an already called number', () => {
    const called = new Set<number>();
    for (let n = 1; n <= 80; n++) called.add(n);
    for (let i = 0; i < 200; i++) {
      const n = pickUncalledNumber(called);
      expect(n).not.toBeNull();
      expect(n!).toBeGreaterThan(80);
    }
  });

  it('generates complete permutations of 1..90', () => {
    for (let i = 0; i < 20; i++) {
      const seq = generateFullSequence();
      expect(seq).toHaveLength(90);
      expect(new Set(seq).size).toBe(90);
      expect(Math.min(...seq)).toBe(1);
      expect(Math.max(...seq)).toBe(90);
    }
  });

  it('is not deterministic across calls', () => {
    const a = generateFullSequence().join(',');
    const b = generateFullSequence().join(',');
    expect(a).not.toBe(b);
  });
});
