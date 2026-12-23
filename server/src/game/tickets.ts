import { randomInt } from 'node:crypto';
import {
  COLUMN_RANGES,
  COLUMNS,
  ROWS,
  ROW_NUMBER_COUNT,
  NUMBERS_PER_TICKET,
  NUMBER_MAX,
  NUMBER_MIN,
  type TicketGrid,
} from '@housie/shared';

/** Cryptographically secure Fisher-Yates shuffle. Returns a new array. */
export function secureShuffle<T>(input: readonly T[]): T[] {
  const arr = input.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function securePick<T>(input: readonly T[]): T {
  return input[randomInt(input.length)];
}

/** Column index (0..8) for a number 1..90, or -1 if out of range. */
export function columnOfNumber(n: number): number {
  if (!Number.isInteger(n) || n < NUMBER_MIN || n > NUMBER_MAX) return -1;
  if (n <= 9) return 0;
  if (n >= 90) return 8;
  return Math.floor(n / 10);
}

export function columnRange(col: number): readonly [number, number] {
  return COLUMN_RANGES[col];
}

export interface TicketValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validate a ticket against every Housie rule:
 * 3 rows x 9 columns, 15 unique numbers, 5 per row, at least one number per
 * column, correct column ranges, ascending numbers within a column.
 */
export function validateTicket(grid: unknown): TicketValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(grid) || grid.length !== ROWS) {
    return { valid: false, errors: ['Ticket must have exactly 3 rows'] };
  }
  const seen = new Set<number>();
  const colCounts = new Array<number>(COLUMNS).fill(0);
  let total = 0;

  for (let r = 0; r < ROWS; r++) {
    const row = grid[r];
    if (!Array.isArray(row) || row.length !== COLUMNS) {
      errors.push(`Row ${r + 1} must have exactly 9 columns`);
      continue;
    }
    let rowCount = 0;
    for (let c = 0; c < COLUMNS; c++) {
      const cell = row[c];
      if (cell === null || cell === undefined) continue;
      if (typeof cell !== 'number' || !Number.isInteger(cell)) {
        errors.push(`Cell r${r + 1}c${c + 1} is not an integer`);
        continue;
      }
      rowCount++;
      total++;
      colCounts[c]++;
      if (cell < NUMBER_MIN || cell > NUMBER_MAX) {
        errors.push(`Number ${cell} out of range 1-90`);
      }
      const [min, max] = COLUMN_RANGES[c];
      if (cell < min || cell > max) {
        errors.push(`Number ${cell} is not in column ${c + 1} range ${min}-${max}`);
      }
      if (seen.has(cell)) errors.push(`Duplicate number ${cell}`);
      seen.add(cell);
    }
    if (rowCount !== ROW_NUMBER_COUNT) {
      errors.push(`Row ${r + 1} has ${rowCount} numbers, expected ${ROW_NUMBER_COUNT}`);
    }
  }

  if (total !== NUMBERS_PER_TICKET) {
    errors.push(`Ticket has ${total} numbers, expected ${NUMBERS_PER_TICKET}`);
  }
  for (let c = 0; c < COLUMNS; c++) {
    if (colCounts[c] < 1) errors.push(`Column ${c + 1} is empty`);
    if (colCounts[c] > ROWS) errors.push(`Column ${c + 1} has too many numbers`);
    // Ascending order within the column
    let prev = -Infinity;
    for (let r = 0; r < ROWS; r++) {
      const row = grid[r];
      if (!Array.isArray(row)) continue;
      const cell = row[c];
      if (typeof cell === 'number') {
        if (cell <= prev) errors.push(`Column ${c + 1} is not in ascending order`);
        prev = cell;
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Recursive backtracking that places each column's numbers in distinct rows
 * so that every row ends with exactly 5 numbers.
 */
function assignRowsToColumns(
  colCounts: number[],
  columnOrder: number[],
  rowCounts: number[],
  result: Map<number, number[]>,
  index: number,
): boolean {
  if (index === columnOrder.length) {
    return rowCounts.every((n) => n === ROW_NUMBER_COUNT);
  }
  const col = columnOrder[index];
  const k = colCounts[col];
  const combos: number[][] = [];
  for (let a = 0; a < ROWS; a++) {
    for (let b = a + 1; b < ROWS; b++) {
      for (let c = b + 1; c < ROWS; c++) {
        const triple = [a, b, c];
        // All subsets of size k from the triple
        if (k === 1) combos.push([a], [b], [c]);
        if (k === 2) combos.push([a, b], [a, c], [b, c]);
        if (k === 3) combos.push(triple);
      }
    }
  }
  for (const rows of secureShuffle(combos)) {
    if (rows.some((r) => rowCounts[r] + 1 > ROW_NUMBER_COUNT)) continue;
    rows.forEach((r) => rowCounts[r]++);
    result.set(col, rows);
    if (assignRowsToColumns(colCounts, columnOrder, rowCounts, result, index + 1)) {
      return true;
    }
    rows.forEach((r) => rowCounts[r]--);
    result.delete(col);
  }
  return false;
}

function attemptGenerate(): TicketGrid | null {
  // 1. Decide how many numbers each column holds: 15 numbers over 9 columns,
  //    every column 1..3.
  const counts = new Array<number>(COLUMNS).fill(1);
  let extra = NUMBERS_PER_TICKET - COLUMNS;
  while (extra > 0) {
    const candidates: number[] = [];
    for (let c = 0; c < COLUMNS; c++) if (counts[c] < ROWS) candidates.push(c);
    const col = securePick(candidates);
    counts[col]++;
    extra--;
  }

  // 2. Assign each column's numbers to distinct rows (5 per row).
  const columnOrder = secureShuffle([...Array(COLUMNS).keys()]);
  const rowAssignments = new Map<number, number[]>();
  if (!assignRowsToColumns(counts, columnOrder, [0, 0, 0], rowAssignments, 0)) {
    return null;
  }

  // 3. Pick numbers per column and place them in ascending order top to bottom.
  const grid: TicketGrid = Array.from({ length: ROWS }, () =>
    new Array<number | null>(COLUMNS).fill(null),
  );
  for (let c = 0; c < COLUMNS; c++) {
    const [min, max] = COLUMN_RANGES[c];
    const pool: number[] = [];
    for (let n = min; n <= max; n++) pool.push(n);
    const picked = secureShuffle(pool)
      .slice(0, counts[c])
      .sort((a, b) => a - b);
    const rows = (rowAssignments.get(c) ?? []).slice().sort((a, b) => a - b);
    rows.forEach((row, i) => {
      grid[row][c] = picked[i];
    });
  }
  return grid;
}

/**
 * Generate one valid, cryptographically random Tambola ticket.
 * Every ticket is validated before being returned. Invalid candidates are
 * discarded and regenerated.
 */
export function generateTicket(): TicketGrid {
  for (let attempt = 0; attempt < 500; attempt++) {
    const grid = attemptGenerate();
    if (grid && validateTicket(grid).valid) return grid;
  }
  throw new Error('Ticket generation failed after 500 attempts');
}

/** Flat list of the 15 numbers on a ticket, ascending. */
export function ticketNumbers(grid: TicketGrid): number[] {
  const out: number[] = [];
  for (const row of grid) for (const cell of row) if (typeof cell === 'number') out.push(cell);
  return out.sort((a, b) => a - b);
}

export function rowNumbers(grid: TicketGrid, rowIndex: number): number[] {
  return grid[rowIndex].filter((n): n is number => typeof n === 'number');
}

/**
 * Four Corners numbers: leftmost and rightmost number of the top row plus
 * leftmost and rightmost number of the bottom row.
 */
export function fourCornersNumbers(grid: TicketGrid): number[] {
  const top = rowNumbers(grid, 0);
  const bottom = rowNumbers(grid, ROWS - 1);
  return [top[0], top[top.length - 1], bottom[0], bottom[bottom.length - 1]];
}
