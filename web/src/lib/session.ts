/** Browser-side storage for player session tokens (never used as game state). */

export interface StoredSession {
  gameId: string;
  code: string;
  token: string;
  playerId: string;
  nickname: string;
  savedAt: number;
}

const SESSIONS_KEY = 'housie:sessions';
const CURRENT_KEY = 'housie:current';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage may be unavailable in private mode; play still works for this tab */
  }
}

export function listSessions(): StoredSession[] {
  const list = read<StoredSession[]>(SESSIONS_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter((s) => s && typeof s.token === 'string' && typeof s.gameId === 'string');
}

export function saveSession(session: StoredSession): void {
  const list = listSessions().filter((s) => s.gameId !== session.gameId);
  list.unshift(session);
  write(SESSIONS_KEY, list.slice(0, 40));
  write(CURRENT_KEY, session.gameId);
}

export function setCurrentGame(gameId: string | null): void {
  write(CURRENT_KEY, gameId);
}

export function getCurrentSession(): StoredSession | null {
  const gameId = read<string | null>(CURRENT_KEY, null);
  if (!gameId) return null;
  return listSessions().find((s) => s.gameId === gameId) ?? null;
}

export function getSessionForGame(gameId: string): StoredSession | null {
  return listSessions().find((s) => s.gameId === gameId) ?? null;
}

export function removeSession(gameId: string): void {
  write(
    SESSIONS_KEY,
    listSessions().filter((s) => s.gameId !== gameId),
  );
  if (read<string | null>(CURRENT_KEY, null) === gameId) setCurrentGame(null);
}

export function clearCurrent(): void {
  setCurrentGame(null);
}
