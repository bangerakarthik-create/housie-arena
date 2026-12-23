/**
 * @housie/shared - protocol, domain types and constants shared by the
 * Housie Arena server and web client.
 *
 * This package contains types and pure constants only. All validation and
 * game logic stays on the server.
 */

export const APP_NAME = 'Housie Arena';
export const EXPORT_FORMAT = 'housie-arena.export';
export const EXPORT_FORMAT_VERSION = 1;

export const MAX_PLAYERS = 30;
export const MIN_PLAYERS_TO_START = 2;
export const NUMBER_MIN = 1;
export const NUMBER_MAX = 90;
export const NUMBERS_PER_TICKET = 15;
export const ROWS = 3;
export const COLUMNS = 9;
export const ROW_NUMBER_COUNT = 5;
export const CHAT_MAX_LENGTH = 300;
export const CHAT_HISTORY_PAGE = 50;
export const CHAT_HISTORY_LIMIT = 200;
export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 20;
export const PRIZE_NAME_MAX_LENGTH = 32;
export const AUTO_INTERVALS = [5, 8, 10] as const;
export const ROOM_CODE_LENGTH = 6;

/** Column ranges (1-indexed column -> inclusive [min, max]). */
export const COLUMN_RANGES: ReadonlyArray<readonly [number, number]> = [
  [1, 9],
  [10, 19],
  [20, 29],
  [30, 39],
  [40, 49],
  [50, 59],
  [60, 69],
  [70, 79],
  [80, 90],
];

export type Role = 'HOST' | 'PLAYER';
export type GameStatus = 'LOBBY' | 'IN_PROGRESS' | 'COMPLETED';
export type RoundStatus = 'ACTIVE' | 'PAUSED' | 'EXHAUSTED' | 'COMPLETED';
export type CallMode = 'MANUAL' | 'AUTO';
export type PauseReason = 'HOST' | 'HOST_DISCONNECTED';
export type RoundEndReason = 'AUTO' | 'HOST' | 'GAME_ENDED';
export type PrizeType =
  | 'EARLY_FIVE'
  | 'TOP_LINE'
  | 'MIDDLE_LINE'
  | 'BOTTOM_LINE'
  | 'FOUR_CORNERS'
  | 'FULL_HOUSE'
  | 'SECOND_FULL_HOUSE';
export type ChatCategory = 'PLAYER_MESSAGE' | 'SYSTEM_MESSAGE' | 'WINNER_ANNOUNCEMENT';
export type ClaimStatus = 'WON' | 'REJECTED';

export const PRIZE_TYPES: readonly PrizeType[] = [
  'EARLY_FIVE',
  'TOP_LINE',
  'MIDDLE_LINE',
  'BOTTOM_LINE',
  'FOUR_CORNERS',
  'FULL_HOUSE',
  'SECOND_FULL_HOUSE',
];

export const PRIZE_LABELS: Record<PrizeType, string> = {
  EARLY_FIVE: 'Early Five',
  TOP_LINE: 'Top Line',
  MIDDLE_LINE: 'Middle Line',
  BOTTOM_LINE: 'Bottom Line',
  FOUR_CORNERS: 'Four Corners',
  FULL_HOUSE: 'Full House',
  SECOND_FULL_HOUSE: 'Second Full House',
};

export const PRIZE_DESCRIPTIONS: Record<PrizeType, string> = {
  EARLY_FIVE: 'First to get any five numbers on their ticket called.',
  TOP_LINE: 'All five numbers of the top row called.',
  MIDDLE_LINE: 'All five numbers of the middle row called.',
  BOTTOM_LINE: 'All five numbers of the bottom row called.',
  FOUR_CORNERS:
    'The leftmost and rightmost numbers of the top row and of the bottom row all called.',
  FULL_HOUSE: 'All fifteen numbers on the ticket called.',
  SECOND_FULL_HOUSE: 'First player, other than the Full House winner, to complete a full house.',
};

/**
 * Four Corners uses the four corner numbers of the printed ticket: the first
 * and last numbers of the top row, and the first and last numbers of the
 * bottom row. These numbers are always present on a valid ticket.
 */
export const FOUR_CORNERS_DESCRIPTION =
  'Top row: leftmost + rightmost number. Bottom row: leftmost + rightmost number.';

export interface PrizeConfig {
  type: PrizeType;
  name: string;
  enabled: boolean;
  maxWinners: number;
  sharedWinners: boolean;
  mandatory: boolean;
}

export interface GameConfig {
  callMode: CallMode;
  autoIntervalSec: number;
  prizes: PrizeConfig[];
}

/** Default rule set used when a room is created. */
export function defaultPrizes(): PrizeConfig[] {
  const base: Record<PrizeType, Partial<PrizeConfig>> = {
    EARLY_FIVE: { enabled: true, maxWinners: 1, sharedWinners: true, mandatory: false },
    TOP_LINE: { enabled: true, maxWinners: 1, sharedWinners: true, mandatory: false },
    MIDDLE_LINE: { enabled: true, maxWinners: 1, sharedWinners: true, mandatory: false },
    BOTTOM_LINE: { enabled: true, maxWinners: 1, sharedWinners: true, mandatory: false },
    FOUR_CORNERS: { enabled: true, maxWinners: 1, sharedWinners: true, mandatory: false },
    FULL_HOUSE: { enabled: true, maxWinners: 1, sharedWinners: false, mandatory: true },
    SECOND_FULL_HOUSE: { enabled: true, maxWinners: 1, sharedWinners: false, mandatory: true },
  };
  return PRIZE_TYPES.map((type) => ({
    type,
    name: PRIZE_LABELS[type],
    enabled: base[type].enabled ?? true,
    maxWinners: base[type].maxWinners ?? 1,
    sharedWinners: base[type].sharedWinners ?? false,
    mandatory: base[type].mandatory ?? false,
  }));
}

export function defaultGameConfig(): GameConfig {
  return { callMode: 'MANUAL', autoIntervalSec: 8, prizes: defaultPrizes() };
}

/** 3 rows x 9 columns. A null cell is empty. */
export type TicketGrid = (number | null)[][];

export interface PlayerView {
  id: string;
  label: string;
  nickname: string;
  role: Role;
  isReady: boolean;
  isConnected: boolean;
  isMuted: boolean;
  isHost: boolean;
}

export interface WinnerView {
  playerId: string;
  nickname: string;
  label: string;
  completedAtSeq: number;
  awardedAt: string;
}

export interface PrizeView {
  id: string;
  type: PrizeType;
  name: string;
  enabled: boolean;
  maxWinners: number;
  sharedWinners: boolean;
  mandatory: boolean;
  winningSeq: number | null;
  awardedAt: string | null;
  winners: WinnerView[];
}

export interface CalledNumberView {
  number: number;
  sequence: number;
  calledAt: string;
}

export interface RoundView {
  id: string;
  roundNumber: number;
  status: RoundStatus;
  pauseReason: PauseReason | null;
  callMode: CallMode;
  autoIntervalSec: number;
  startedAt: string;
  endedAt: string | null;
  endReason: RoundEndReason | null;
  calledCount: number;
  prizes: PrizeView[];
  calledNumbers: CalledNumberView[];
}

export interface TicketView {
  id: string;
  grid: TicketGrid;
  marks: number[];
  numbers: number[];
  playerId: string;
}

export interface ChatMessageView {
  id: string;
  playerId: string | null;
  nickname: string;
  category: ChatCategory;
  content: string;
  sequence: number;
  createdAt: string;
}

export interface GameInfoView {
  id: string;
  code: string;
  status: GameStatus;
  hostPlayerId: string | null;
  config: GameConfig;
  stateVersion: number;
  roundCount: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface SelfView {
  playerId: string;
  label: string;
  nickname: string;
  role: Role;
}

/**
 * Full state snapshot sent to one socket. `myTicket` is private to the
 * receiving player. Broadcast updates omit `myTicket` unless a new ticket was
 * assigned to that player.
 */
export interface GameState {
  game: GameInfoView;
  you: SelfView;
  players: PlayerView[];
  round: RoundView | null;
  myTicket: TicketView | null;
  chat: ChatMessageView[];
  serverTime: string;
}

export interface RoundResultWinner {
  prizeId: string;
  prizeType: PrizeType;
  prizeName: string;
  winner: WinnerView;
}

export interface RoundResults {
  roundId: string;
  roundNumber: number;
  status: RoundStatus;
  endReason: RoundEndReason | null;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  totalParticipants: number;
  totalNumbersCalled: number;
  calledNumbers: CalledNumberView[];
  winners: RoundResultWinner[];
  unawardedPrizes: Array<{ prizeId: string; type: PrizeType; name: string; mandatory: boolean }>;
}

export interface PlayerStats {
  playerId: string;
  label: string;
  nickname: string;
  role: Role;
  roundsPlayed: number;
  prizesWon: number;
  prizeNames: string[];
}

export interface FinalResults {
  gameId: string;
  code: string;
  status: GameStatus;
  hostPlayerId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  totalRounds: number;
  totalParticipants: number;
  rounds: RoundResults[];
  playerStats: PlayerStats[];
  numberHistory: Array<{ roundNumber: number; numbers: number[] }>;
}

/* ------------------------------------------------------------------ */
/* Socket protocol                                                     */
/* ------------------------------------------------------------------ */

export const CLIENT_EVENTS = {
  ROOM_CREATE: 'room:create',
  ROOM_JOIN: 'room:join',
  ROOM_LEAVE: 'room:leave',
  ROOM_UPDATE_CONFIG: 'room:update-config',
  PLAYER_READY: 'player:ready',
  GAME_START: 'game:start',
  NUMBER_CALL: 'number:call',
  NUMBER_MODE_CHANGE: 'number:mode-change',
  GAME_PAUSE: 'game:pause',
  GAME_RESUME: 'game:resume',
  TICKET_MARK: 'ticket:mark',
  TICKET_UNMARK: 'ticket:unmark',
  PRIZE_CLAIM: 'prize:claim',
  ROUND_END: 'round:end',
  ROUND_START: 'round:start',
  GAME_END: 'game:end',
  CHAT_SEND: 'chat:send',
  HOST_MUTE: 'host:mute',
  HOST_KICK: 'host:kick',
  GAME_SYNC_REQUEST: 'game:sync-request',
} as const;

export const SERVER_EVENTS = {
  ROOM_CREATED: 'room:created',
  ROOM_JOINED: 'room:joined',
  ROOM_STATE_UPDATE: 'room:state-update',
  ROOM_PLAYER_UPDATE: 'room:player-update',
  GAME_STARTED: 'game:started',
  GAME_PAUSED: 'game:paused',
  GAME_RESUMED: 'game:resumed',
  GAME_COMPLETED: 'game:completed',
  NUMBER_ANNOUNCED: 'number:announced',
  NUMBER_HISTORY_UPDATE: 'number:history-update',
  TICKET_ASSIGNED: 'ticket:assigned',
  TICKET_STATE_UPDATE: 'ticket:state-update',
  PRIZE_CLAIM_RESULT: 'prize:claim-result',
  PRIZE_AWARDED: 'prize:awarded',
  ROUND_STARTED: 'round:started',
  ROUND_COMPLETED: 'round:completed',
  CHAT_MESSAGE: 'chat:message',
  PLAYER_DISCONNECTED: 'player:disconnected',
  PLAYER_RECONNECTED: 'player:reconnected',
  ERROR_NOTIFICATION: 'error:notification',
} as const;

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_ALREADY_STARTED'
  | 'NICKNAME_TAKEN'
  | 'NOT_AUTHENTICATED'
  | 'FORBIDDEN'
  | 'INVALID_STATE'
  | 'NOT_ENOUGH_PLAYERS'
  | 'NO_NUMBERS_LEFT'
  | 'PRIZE_NOT_FOUND'
  | 'PRIZE_DISABLED'
  | 'PRIZE_NOT_COMPLETED'
  | 'PRIZE_ALREADY_WON'
  | 'PRIZE_FULL'
  | 'DUPLICATE_CLAIM'
  | 'TICKET_NOT_FOUND'
  | 'INVALID_MARK'
  | 'NOT_CALLED'
  | 'MUTED'
  | 'RATE_LIMITED'
  | 'INTERNAL_ERROR';

export interface ErrorPayload {
  code: ErrorCode;
  message: string;
}

export type Ack<T = undefined> =
  | ({ ok: true } & (T extends undefined ? Record<string, never> : T))
  | { ok: false; error: ErrorPayload };

/** Result of room:create / room:join acknowledgements. */
export interface SessionAck {
  token: string;
  playerId: string;
  state: GameState;
}

export interface SyncAck {
  state: GameState;
}

export interface NumberCallAck {
  ok: true;
  stateVersion: number;
  called: CalledNumberView | null;
  duplicate?: boolean;
}

export interface ClaimAck {
  claimId: string;
  prizeType: PrizeType;
  won: boolean;
  stateVersion: number;
}

export interface NumberAnnouncedPayload {
  roundId: string;
  called: CalledNumberView;
  roundStatus: RoundStatus;
  stateVersion: number;
}

export interface PrizeAwardedPayload {
  roundId: string;
  prize: PrizeView;
  winner: WinnerView;
  stateVersion: number;
  roundStatus: RoundStatus;
}

export interface RoundCompletedPayload {
  results: RoundResults;
  stateVersion: number;
}

export interface GameCompletedPayload {
  results: FinalResults;
  stateVersion: number;
}

export interface RoundStartedPayload {
  round: RoundView;
  stateVersion: number;
}

export interface TicketStateUpdatePayload {
  roundId: string;
  ticket: TicketView;
}

export interface PlayerUpdatePayload {
  players: PlayerView[];
  stateVersion: number;
}

export interface ChatMessagePayload {
  message: ChatMessageView;
}

/** Broadcast state never carries private data (myTicket). */
export type BroadcastState = Omit<GameState, 'myTicket' | 'you'>;

export interface StateUpdatePayload {
  /** Full GameState on a private sync, BroadcastState on room broadcasts. */
  state: BroadcastState | GameState;
}

/* ------------------------------------------------------------------ */
/* Export format                                                       */
/* ------------------------------------------------------------------ */

export interface ExportedTicket {
  ticketId: string;
  playerId: string;
  playerLabel: string;
  nickname: string;
  grid: TicketGrid;
  numbers: number[];
  markedNumbers: number[];
}

export interface ExportedPrize {
  prizeId: string;
  type: PrizeType;
  name: string;
  enabled: boolean;
  maxWinners: number;
  sharedWinners: boolean;
  mandatory: boolean;
  winningSeq: number | null;
  awardedAt: string | null;
  winners: WinnerView[];
}

export interface ExportedClaim {
  claimId: string;
  prizeType: PrizeType;
  prizeName: string;
  playerId: string;
  nickname: string;
  status: ClaimStatus;
  reason: string | null;
  completedAtSeq: number | null;
  sequenceAtClaim: number;
  createdAt: string;
}

export interface ExportedRound {
  roundId: string;
  roundNumber: number;
  status: RoundStatus;
  endReason: RoundEndReason | null;
  callMode: CallMode;
  autoIntervalSec: number;
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  calledNumbers: CalledNumberView[];
  tickets: ExportedTicket[];
  prizes: ExportedPrize[];
  claims: ExportedClaim[];
  results: RoundResults;
}

export interface ExportedPlayer {
  playerId: string;
  label: string;
  nickname: string;
  role: Role;
  joinedAt: string;
  roundsPlayed: number;
  prizesWon: number;
}

export interface GameExport {
  format: typeof EXPORT_FORMAT;
  formatVersion: number;
  scope: 'full' | 'summary' | 'round';
  exportedAt: string;
  game_id: string;
  room_code: string;
  status: GameStatus;
  host_id: string | null;
  game_started_at: string | null;
  game_ended_at: string | null;
  game_duration_ms: number | null;
  config: GameConfig;
  players: ExportedPlayer[] | Array<Pick<ExportedPlayer, 'playerId' | 'label' | 'nickname' | 'role' | 'joinedAt'>>;
  rounds: Array<ExportedRound | (Omit<ExportedRound, 'tickets' | 'claims'> & { tickets?: never; claims?: never })>;
  final_results: FinalResults;
}

/** Small helpers shared by client and server. */
export function roundLabel(n: number): string {
  return `Round ${n}`;
}

export function formatNumber(n: number): string {
  return String(n).padStart(2, '0');
}
