import type { GameExport } from '@housie/shared';

export const API_BASE = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export const SOCKET_URL = API_BASE || window.location.origin;

export interface HistorySummary {
  gameId: string;
  roomCode: string;
  status: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  totalRounds: number;
  totalParticipants: number;
  winners: Array<{ roundNumber: number; winners: Array<{ prizeName: string; nickname: string }> }>;
  myPlayerId: string;
  myNickname: string;
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error?.message ?? `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export async function fetchGameExport(
  token: string,
  gameId: string,
  scope: 'full' | 'summary' | 'round' = 'full',
  roundNumber?: number,
): Promise<GameExport> {
  const params = new URLSearchParams({ scope });
  if (scope === 'round' && roundNumber !== undefined) params.set('round', String(roundNumber));
  const res = await fetch(`${API_BASE}/api/games/${encodeURIComponent(gameId)}/export?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as GameExport;
}

export async function fetchRoundExport(
  token: string,
  gameId: string,
  roundNumber: number,
): Promise<GameExport> {
  const res = await fetch(
    `${API_BASE}/api/games/${encodeURIComponent(gameId)}/rounds/${roundNumber}/export`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as GameExport;
}

export async function fetchHistory(tokens: string[]): Promise<HistorySummary[]> {
  if (tokens.length === 0) return [];
  const params = new URLSearchParams({ tokens: tokens.join(',') });
  const res = await fetch(`${API_BASE}/api/history?${params.toString()}`);
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { games: HistorySummary[] };
  return data.games;
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
