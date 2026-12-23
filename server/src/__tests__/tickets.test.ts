import { describe, expect, it } from 'vitest';
import { COLUMN_RANGES, COLUMNS, ROWS } from '@housie/shared';
import {
  columnOfNumber,
  columnRange,
  fourCornersNumbers,
  generateTicket,
  ticketNumbers,
  validateTicket,
} from '../game/tickets.js';

function makeValidGrid(): (number | null)[][] {
  return [
    [1, 10, null, 30, null, null, 60, null, 80],
    [null, 11, 20, null, 40, null, 61, 70, null],
    [null, null, 21, null, 41, 50, null, 71, 90],
  ];
}

describe('ticket generator', () => {
  it('column mapping matches printed ranges', () => {
    expect(columnOfNumber(1)).toBe(0);
    expect(columnOfNumber(9)).toBe(0);
    expect(columnOfNumber(10)).toBe(1);
    expect(columnOfNumber(19)).toBe(1);
    expect(columnOfNumber(80)).toBe(8);
    expect(columnOfNumber(90)).toBe(8);
    expect(columnOfNumber(0)).toBe(-1);
    expect(columnOfNumber(91)).toBe(-1);
    for (let c = 0; c < COLUMNS; c++) {
      const [min, max] = columnRange(c);
      expect(columnOfNumber(min)).toBe(c);
      expect(columnOfNumber(max)).toBe(c);
    }
  });

  it('generates 2000 valid tickets', () => {
    for (let i = 0; i < 2000; i++) {
      const grid = generateTicket();
      const result = validateTicket(grid);
      expect(result.errors).toEqual([]);
      expect(result.valid).toBe(true);
      expect(grid.length).toBe(ROWS);
      expect(grid.every((r) => r.length === COLUMNS)).toBe(true);
      expect(ticketNumbers(grid)).toHaveLength(15);
    }
  });

  it('satisfies every structural rule across many tickets', () => {
    for (let i = 0; i < 500; i++) {
      const grid = generateTicket();
      const seen = new Set<number>();
      const colCounts = new Array(9).fill(0);
      for (let r = 0; r < 3; r++) {
        let rowCount = 0;
        for (let c = 0; c < 9; c++) {
          const cell = grid[r][c];
          if (cell === null) continue;
          rowCount++;
          colCounts[c]++;
          expect(cell).toBeGreaterThanOrEqual(COLUMN_RANGES[c][0]);
          expect(cell).toBeLessThanOrEqual(COLUMN_RANGES[c][1]);
          expect(seen.has(cell)).toBe(false);
          seen.add(cell);
        }
        expect(rowCount).toBe(5);
      }
      expect(seen.size).toBe(15);
      expect(colCounts.every((n) => n >= 1 && n <= 3)).toBe(true);
      for (let c = 0; c < 9; c++) {
        const col = [grid[0][c], grid[1][c], grid[2][c]].filter((n): n is number => n !== null);
        expect(col).toEqual([...col].sort((a, b) => a - b));
      }
    }
  });

  it('produces different tickets (no constant output)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(JSON.stringify(generateTicket()));
    expect(seen.size).toBeGreaterThan(45);
  });

  it('four corners are the top/bottom row extremes', () => {
    expect(fourCornersNumbers(makeValidGrid())).toEqual([1, 80, 21, 90]);
  });
});

describe('ticket validation', () => {
  it('accepts a valid ticket', () => {
    expect(validateTicket(makeValidGrid())).toEqual({ valid: true, errors: [] });
  });

  it('rejects wrong row count', () => {
    const g = makeValidGrid();
    expect(validateTicket(g.slice(0, 2)).valid).toBe(false);
    expect(validateTicket(null).valid).toBe(false);
    expect(validateTicket('ticket').valid).toBe(false);
  });

  it('rejects wrong column count', () => {
    const g = makeValidGrid();
    g[0] = g[0].slice(0, 8);
    expect(validateTicket(g).valid).toBe(false);
  });

  it('rejects duplicate numbers', () => {
    const g = makeValidGrid();
    g[0][0] = 11; // duplicate and wrong column
    const res = validateTicket(g);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('Duplicate'))).toBe(true);
  });

  it('rejects numbers outside their column range', () => {
    const g = makeValidGrid();
    g[0][0] = 19; // column 1 allows 1-9
    const res = validateTicket(g);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('range'))).toBe(true);
  });

  it('rejects numbers outside 1-90', () => {
    const g = makeValidGrid();
    g[2][8] = 91;
    expect(validateTicket(g).valid).toBe(false);
  });

  it('rejects a row with the wrong number count', () => {
    const g = makeValidGrid();
    g[0][0] = null;
    const res = validateTicket(g);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('Row 1 has 4'))).toBe(true);
  });

  it('rejects an empty column', () => {
    const g = makeValidGrid();
    // Move column 6 (50) into column 4? Simpler: build grid with empty column.
    const bad = [
      [1, 10, null, 30, null, null, 60, null, 80],
      [null, 11, 20, null, 40, null, 61, 70, null],
      [null, null, 21, null, 41, null, null, 71, 90],
    ];
    expect(validateTicket(bad).valid).toBe(false);
    expect(validateTicket(g).valid).toBe(true);
  });

  it('rejects descending order within a column', () => {
    const g = makeValidGrid();
    [g[0][1], g[1][1]] = [g[1][1], g[0][1]]; // 11 above 10
    const res = validateTicket(g);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('ascending'))).toBe(true);
  });

  it('rejects non-integer cells', () => {
    const g = makeValidGrid();
    (g[0] as unknown[])[0] = 1.5;
    expect(validateTicket(g).valid).toBe(false);
  });
});
