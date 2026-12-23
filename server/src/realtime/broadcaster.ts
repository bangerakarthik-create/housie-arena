import type { ErrorPayload } from '@housie/shared';

/** Decouples the game service from Socket.IO so it can be tested in isolation. */
export interface Broadcaster {
  toRoom(gameId: string, event: string, payload: unknown): void;
  toPlayer(gameId: string, playerId: string, event: string, payload: unknown): void;
  disconnectPlayer(gameId: string, playerId: string, payload: ErrorPayload): void;
}

export const noopBroadcaster: Broadcaster = {
  toRoom: () => undefined,
  toPlayer: () => undefined,
  disconnectPlayer: () => undefined,
};

export const roomChannel = (gameId: string) => `game:${gameId}`;
export const playerChannel = (playerId: string) => `player:${playerId}`;
