import { create } from 'zustand';
import { io, type Socket } from 'socket.io-client';
import {
  CLIENT_EVENTS,
  SERVER_EVENTS,
  type BroadcastState,
  type CalledNumberView,
  type ChatMessageView,
  type ErrorPayload,
  type FinalResults,
  type GameCompletedPayload,
  type GameConfig,
  type GameState,
  type NumberAnnouncedPayload,
  type PrizeAwardedPayload,
  type PrizeType,
  type RoundCompletedPayload,
  type RoundStartedPayload,
  type SelfView,
  type StateUpdatePayload,
  type TicketStateUpdatePayload,
  type TicketView,
} from '@housie/shared';
import { SOCKET_URL } from '../lib/api';
import { newIdempotencyKey } from '../lib/format';
import { saveSession, setCurrentGame, type StoredSession } from '../lib/session';
import { playClaimSound, playNumberSound, playWinSound } from '../lib/sound';
import { useUiStore } from './uiStore';

export type ConnStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

export interface SimpleResult {
  ok: boolean;
  error?: ErrorPayload;
}

type AnyAck =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; error: ErrorPayload };

interface GameStore {
  status: ConnStatus;
  token: string | null;
  self: SelfView | null;
  game: GameState | null;
  chat: ChatMessageView[];
  finalResults: FinalResults | null;
  announcement: CalledNumberView | null;
  sessionError: string | null;
  ticketRoundId: string | null;

  createRoom: (nickname: string) => Promise<SimpleResult>;
  joinRoom: (code: string, nickname: string) => Promise<SimpleResult>;
  connectToSession: (session: StoredSession) => void;
  syncNow: () => void;
  reset: () => void;

  setReady: (ready: boolean) => Promise<SimpleResult>;
  updateConfig: (config: GameConfig) => Promise<SimpleResult>;
  startGame: () => Promise<SimpleResult>;
  startNextRound: () => Promise<SimpleResult>;
  callNumber: () => Promise<SimpleResult>;
  setCallMode: (mode: 'MANUAL' | 'AUTO', intervalSec: number) => Promise<SimpleResult>;
  pauseGame: () => Promise<SimpleResult>;
  resumeGame: () => Promise<SimpleResult>;
  endRound: () => Promise<SimpleResult>;
  endGame: () => Promise<SimpleResult>;
  leaveRoom: () => Promise<SimpleResult>;
  markNumber: (number: number, marked: boolean) => Promise<void>;
  claimPrize: (prizeType: PrizeType) => Promise<boolean>;
  sendChat: (content: string) => Promise<SimpleResult>;
  setMuted: (playerId: string, muted: boolean) => Promise<SimpleResult>;
  kickPlayer: (playerId: string) => Promise<SimpleResult>;
}

let socketRef: Socket | null = null;

const pushToast = (toast: Parameters<ReturnType<typeof useUiStore.getState>['pushToast']>[0]) =>
  useUiStore.getState().pushToast(toast);

function waitConnect(socket: Socket): Promise<void> {
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('connect', onConnect);
      reject(new Error('Could not reach the game server. Please try again.'));
    }, 9000);
    const onConnect = () => {
      clearTimeout(timer);
      resolve();
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      reject(new Error(err.message || 'Could not reach the game server.'));
    });
  });
}

export const useGameStore = create<GameStore>((set, get) => {
  const applyFull = (state: GameState) => {
    set({
      game: state,
      self: state.you,
      chat: state.chat ?? [],
      ticketRoundId: state.round?.id ?? null,
      sessionError: null,
    });
  };

  const applyBroadcast = (incoming: BroadcastState) => {
    const cur = get().game;
    if (!cur) return;
    if (incoming.game.stateVersion < cur.game.stateVersion) return;
    const roundId = incoming.round?.id ?? null;
    const myTicket =
      cur.myTicket && roundId && get().ticketRoundId === roundId ? cur.myTicket : null;
    set({
      game: {
        ...incoming,
        you: cur.you,
        myTicket,
      },
    });
  };

  const requestSync = () => {
    const socket = socketRef;
    if (!socket?.connected) return;
    socket.emit(CLIENT_EVENTS.GAME_SYNC_REQUEST, {}, (res: AnyAck) => {
      if (res && res.ok && res.state) applyFull(res.state as GameState);
    });
  };

  const hasGap = (incomingVersion: number): boolean => {
    const cur = get().game;
    if (!cur) return true;
    return incomingVersion > cur.game.stateVersion + 1;
  };

  const bind = (socket: Socket) => {
    socket.on('connect', () => {
      set({ status: 'connected' });
      requestSync();
    });
    socket.on('disconnect', () => {
      set({ status: 'disconnected' });
    });
    socket.on('connect_error', () => {
      set({ status: 'disconnected' });
    });

    socket.on(SERVER_EVENTS.ROOM_STATE_UPDATE, (payload: StateUpdatePayload) => {
      const s = payload?.state;
      if (!s) return;
      if ('you' in s && s.you) applyFull(s as GameState);
      else applyBroadcast(s as BroadcastState);
    });

    socket.on(SERVER_EVENTS.NUMBER_ANNOUNCED, (p: NumberAnnouncedPayload) => {
      const cur = get().game;
      if (!cur || !cur.round) {
        if (hasGap(p.stateVersion)) requestSync();
        return;
      }
      if (cur.round.id !== p.roundId) return;
      if (cur.round.calledNumbers.some((c) => c.sequence === p.called.sequence)) return;
      if (hasGap(p.stateVersion)) {
        requestSync();
        return;
      }
      const calledNumbers = [...cur.round.calledNumbers, p.called];
      set({
        game: {
          ...cur,
          game: { ...cur.game, stateVersion: p.stateVersion },
          round: {
            ...cur.round,
            calledNumbers,
            calledCount: calledNumbers.length,
            status: p.roundStatus,
          },
        },
        announcement: p.called,
      });
      playNumberSound(useUiStore.getState().soundOn);
    });

    socket.on(SERVER_EVENTS.PRIZE_AWARDED, (p: PrizeAwardedPayload) => {
      const cur = get().game;
      if (!cur || !cur.round || cur.round.id !== p.roundId) return;
      const existing = cur.round.prizes.find((x) => x.id === p.prize.id);
      if (!existing || existing.winners.length < p.prize.winners.length) {
        set({
          game: {
            ...cur,
            game: { ...cur.game, stateVersion: Math.max(cur.game.stateVersion, p.stateVersion) },
            round: {
              ...cur.round,
              status: p.roundStatus,
              prizes: cur.round.prizes.map((x) => (x.id === p.prize.id ? p.prize : x)),
            },
          },
        });
      }
      const me = get().self;
      const soundOn = useUiStore.getState().soundOn;
      if (me && p.winner.playerId === me.playerId) {
        pushToast({
          kind: 'win',
          title: `You won ${p.prize.name}!`,
          message: `Your claim is recorded. Well played!`,
        });
        playWinSound(soundOn);
      } else {
        pushToast({
          kind: 'info',
          title: `${p.winner.nickname} wins ${p.prize.name}`,
          message: `Completed on announcement #${p.winner.completedAtSeq}`,
        });
        playClaimSound(soundOn);
      }
    });

    socket.on(SERVER_EVENTS.TICKET_ASSIGNED, (p: { roundId: string; ticket: TicketView }) => {
      set({ ticketRoundId: p.roundId });
      const cur = get().game;
      if (cur) set({ game: { ...cur, myTicket: p.ticket } });
    });

    socket.on(SERVER_EVENTS.TICKET_STATE_UPDATE, (p: TicketStateUpdatePayload) => {
      if (get().ticketRoundId !== p.roundId) return;
      const cur = get().game;
      if (!cur) return;
      set({ game: { ...cur, myTicket: p.ticket } });
    });

    socket.on(SERVER_EVENTS.CHAT_MESSAGE, (p: { message: ChatMessageView }) => {
      const msg = p?.message;
      if (!msg) return;
      const chat = get().chat;
      if (chat.some((m) => m.id === msg.id)) return;
      const next = [...chat, msg].slice(-200);
      set({ chat: next });
    });

    socket.on(SERVER_EVENTS.ROUND_STARTED, (p: RoundStartedPayload) => {
      const cur = get().game;
      if (!cur) return;
      const myTicket = get().ticketRoundId === p.round.id ? cur.myTicket : null;
      set({
        game: {
          ...cur,
          game: {
            ...cur.game,
            stateVersion: Math.max(cur.game.stateVersion, p.stateVersion),
            roundCount: Math.max(cur.game.roundCount, p.round.roundNumber),
          },
          round: p.round,
          myTicket,
        },
        announcement: null,
        finalResults: null,
      });
    });

    socket.on(SERVER_EVENTS.ROUND_COMPLETED, (p: RoundCompletedPayload) => {
      const cur = get().game;
      if (!cur || !cur.round || cur.round.id !== p.results.roundId) return;
      set({
        game: {
          ...cur,
          game: { ...cur.game, stateVersion: Math.max(cur.game.stateVersion, p.stateVersion) },
          round: {
            ...cur.round,
            status: 'COMPLETED',
            endReason: p.results.endReason,
            endedAt: p.results.endedAt,
          },
        },
      });
    });

    socket.on(SERVER_EVENTS.GAME_COMPLETED, (p: GameCompletedPayload) => {
      const cur = get().game;
      set({ finalResults: p.results });
      if (cur) {
        set({
          game: {
            ...cur,
            game: {
              ...cur.game,
              status: 'COMPLETED',
              endedAt: p.results.endedAt,
              stateVersion: Math.max(cur.game.stateVersion, p.stateVersion),
            },
          },
        });
      }
    });

    socket.on(SERVER_EVENTS.ERROR_NOTIFICATION, (payload: ErrorPayload) => {
      if (!payload) return;
      if (payload.code === 'NOT_AUTHENTICATED') {
        set({ sessionError: payload.message });
        return;
      }
      pushToast({ kind: 'error', title: 'Notice', message: payload.message });
    });
  };

  const ensureSocket = (): Socket => {
    if (socketRef) return socketRef;
    const socket = io(SOCKET_URL, {
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 400,
      reconnectionDelayMax: 4000,
      randomizationFactor: 0.5,
      timeout: 10_000,
      auth: (cb: (data: Record<string, unknown>) => void) => {
        const token = get().token;
        cb(token ? { token } : {});
      },
    });
    socketRef = socket;
    bind(socket);
    return socket;
  };

  const emit = (event: string, payload: unknown = {}): Promise<AnyAck> => {
    return new Promise((resolve) => {
      const socket = socketRef;
      if (!socket || !socket.connected) {
        resolve({
          ok: false,
          error: { code: 'NOT_AUTHENTICATED', message: 'You are offline. Reconnecting…' },
        });
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'The server did not respond. Please try again.' },
        });
      }, 9000);
      socket.emit(event, payload, (res: AnyAck) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res ?? { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Empty response.' } });
      });
    });
  };

  const simple = async (
    event: string,
    payload: unknown = {},
    title = 'Action failed',
  ): Promise<SimpleResult> => {
    const res = await emit(event, payload);
    if (!res.ok) {
      pushToast({ kind: 'error', title, message: res.error.message });
      return { ok: false, error: res.error };
    }
    return { ok: true };
  };

  const finishSessionAuth = (res: AnyAck): SimpleResult => {
    if (!res.ok) return { ok: false, error: res.error };
    const state = res.state as GameState;
    const token = res.token as string;
    const session: StoredSession = {
      gameId: state.game.id,
      code: state.game.code,
      token,
      playerId: state.you.playerId,
      nickname: state.you.nickname,
      savedAt: Date.now(),
    };
    saveSession(session);
    set({ token, status: 'connected' });
    applyFull(state);
    return { ok: true };
  };

  return {
    status: 'idle',
    token: null,
    self: null,
    game: null,
    chat: [],
    finalResults: null,
    announcement: null,
    sessionError: null,
    ticketRoundId: null,

    async createRoom(nickname) {
      try {
        set({ sessionError: null });
        const socket = ensureSocket();
        await waitConnect(socket);
        const res = await emit(CLIENT_EVENTS.ROOM_CREATE, { nickname });
        return finishSessionAuth(res);
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Could not create a room.',
          },
        };
      }
    },

    async joinRoom(code, nickname) {
      try {
        set({ sessionError: null });
        const socket = ensureSocket();
        await waitConnect(socket);
        const res = await emit(CLIENT_EVENTS.ROOM_JOIN, { roomCode: code, nickname });
        return finishSessionAuth(res);
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Could not join the room.',
          },
        };
      }
    },

    connectToSession(session) {
      if (socketRef) {
        socketRef.removeAllListeners();
        socketRef.disconnect();
        socketRef = null;
      }
      set({
        status: 'connecting',
        token: session.token,
        self: {
          playerId: session.playerId,
          label: '',
          nickname: session.nickname || 'Player',
          role: 'PLAYER',
        },
        game: null,
        chat: [],
        finalResults: null,
        announcement: null,
        sessionError: null,
        ticketRoundId: null,
      });
      ensureSocket();
    },

    syncNow() {
      requestSync();
    },

    reset() {
      if (socketRef) {
        socketRef.removeAllListeners();
        socketRef.disconnect();
        socketRef = null;
      }
      setCurrentGame(null);
      set({
        status: 'idle',
        token: null,
        self: null,
        game: null,
        chat: [],
        finalResults: null,
        announcement: null,
        sessionError: null,
        ticketRoundId: null,
      });
    },

    setReady(ready) {
      return simple(CLIENT_EVENTS.PLAYER_READY, { ready }, 'Could not update ready state');
    },

    async updateConfig(config) {
      const res = await emit(CLIENT_EVENTS.ROOM_UPDATE_CONFIG, { config });
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true };
    },

    startGame() {
      return simple(CLIENT_EVENTS.GAME_START, {}, 'Could not start the game');
    },

    startNextRound() {
      return simple(CLIENT_EVENTS.ROUND_START, {}, 'Could not start the next round');
    },

    callNumber() {
      return simple(
        CLIENT_EVENTS.NUMBER_CALL,
        { idempotencyKey: newIdempotencyKey('call') },
        'Could not call a number',
      );
    },

    setCallMode(mode, intervalSec) {
      return simple(CLIENT_EVENTS.NUMBER_MODE_CHANGE, { mode, intervalSec }, 'Could not change calling mode');
    },

    pauseGame() {
      return simple(CLIENT_EVENTS.GAME_PAUSE, {}, 'Could not pause the game');
    },

    resumeGame() {
      return simple(CLIENT_EVENTS.GAME_RESUME, {}, 'Could not resume the game');
    },

    endRound() {
      return simple(CLIENT_EVENTS.ROUND_END, {}, 'Could not end the round');
    },

    endGame() {
      return simple(CLIENT_EVENTS.GAME_END, {}, 'Could not end the game');
    },

    leaveRoom() {
      return simple(CLIENT_EVENTS.ROOM_LEAVE, {}, 'Could not leave the room');
    },

    async markNumber(number, marked) {
      const cur = get().game;
      const ticket = cur?.myTicket;
      const roundId = get().ticketRoundId;
      if (!cur || !ticket || !roundId) return;
      if (marked && !cur.round?.calledNumbers.some((c) => c.number === number)) return;
      const prev = ticket.marks;
      if (marked && prev.includes(number)) return;
      if (!marked && !prev.includes(number)) return;
      const nextMarks = marked
        ? [...prev, number].sort((a, b) => a - b)
        : prev.filter((n) => n !== number);
      set({ game: { ...cur, myTicket: { ...ticket, marks: nextMarks } } });
      const res = await emit(
        marked ? CLIENT_EVENTS.TICKET_MARK : CLIENT_EVENTS.TICKET_UNMARK,
        { number },
      );
      if (!res.ok) {
        const now = get().game;
        if (now?.myTicket?.id === ticket.id) {
          set({ game: { ...now, myTicket: { ...now.myTicket, marks: prev } } });
        }
        pushToast({ kind: 'error', title: 'Could not update ticket', message: res.error.message });
      }
    },

    async claimPrize(prizeType) {
      const res = await emit(CLIENT_EVENTS.PRIZE_CLAIM, {
        prizeType,
        idempotencyKey: newIdempotencyKey('claim'),
      });
      if (!res.ok) {
        pushToast({ kind: 'error', title: 'Claim not accepted', message: res.error.message });
        return false;
      }
      return true;
    },

    async sendChat(content) {
      const res = await emit(CLIENT_EVENTS.CHAT_SEND, {
        content,
        idempotencyKey: newIdempotencyKey('chat'),
      });
      if (!res.ok) {
        pushToast({ kind: 'error', title: 'Message not sent', message: res.error.message });
        return { ok: false, error: res.error };
      }
      return { ok: true };
    },

    setMuted(playerId, muted) {
      return simple(CLIENT_EVENTS.HOST_MUTE, { playerId, muted }, 'Could not update mute state');
    },

    kickPlayer(playerId) {
      return simple(CLIENT_EVENTS.HOST_KICK, { playerId }, 'Could not remove the player');
    },
  };
});
