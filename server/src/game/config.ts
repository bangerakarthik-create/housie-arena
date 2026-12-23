import { z } from 'zod';
import {
  AUTO_INTERVALS,
  CHAT_MAX_LENGTH,
  NICKNAME_MAX_LENGTH,
  NICKNAME_MIN_LENGTH,
  PRIZE_NAME_MAX_LENGTH,
  PRIZE_TYPES,
  ROOM_CODE_LENGTH,
  defaultGameConfig,
  defaultPrizes,
  type GameConfig,
  type PrizeConfig,
  type PrizeType,
} from '@housie/shared';

const prizeTypeTuple = PRIZE_TYPES as [PrizeType, ...PrizeType[]];

export const prizeConfigSchema = z
  .object({
    type: z.enum(prizeTypeTuple),
    name: z.string().trim().min(1).max(PRIZE_NAME_MAX_LENGTH),
    enabled: z.boolean(),
    maxWinners: z.number().int().min(1).max(30),
    sharedWinners: z.boolean(),
    mandatory: z.boolean(),
  })
  .strict();

export const gameConfigSchema = z
  .object({
    callMode: z.enum(['MANUAL', 'AUTO']),
    autoIntervalSec: z
      .number()
      .int()
      .refine((v) => (AUTO_INTERVALS as readonly number[]).includes(v), {
        message: `Interval must be one of ${AUTO_INTERVALS.join(', ')} seconds`,
      }),
    prizes: z.array(prizeConfigSchema).length(PRIZE_TYPES.length),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    for (const p of cfg.prizes) {
      if (seen.has(p.type)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate prize type ${p.type}` });
      }
      seen.add(p.type);
      if (p.mandatory && !p.enabled) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${p.name || p.type} cannot be mandatory while disabled`,
        });
      }
    }
    if (!cfg.prizes.some((p) => p.enabled)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enable at least one prize' });
    }
  });

/** Validate and normalise a client supplied game config. Throws ZodError. */
export function parseGameConfig(input: unknown): GameConfig {
  const cfg = gameConfigSchema.parse(input);
  // Keep prizes in canonical order; single-winner prizes cannot share.
  const byType = new Map(cfg.prizes.map((p) => [p.type, p]));
  const prizes: PrizeConfig[] = PRIZE_TYPES.map((type) => {
    const p = byType.get(type) as PrizeConfig;
    return {
      type,
      name: p.name.trim(),
      enabled: p.enabled,
      maxWinners: p.sharedWinners ? p.maxWinners : 1,
      sharedWinners: p.sharedWinners,
      mandatory: p.enabled ? p.mandatory : false,
    } as PrizeConfig;
  });
  return { callMode: cfg.callMode, autoIntervalSec: cfg.autoIntervalSec, prizes };
}

export function normalizeStoredConfig(raw: unknown): GameConfig {
  try {
    return parseGameConfig(raw);
  } catch {
    // Fall back to defaults if stored config is corrupt or from an older format.
    return defaultGameConfig();
  }
}

export function normalizeStoredPrizes(raw: unknown): PrizeConfig[] {
  if (Array.isArray(raw)) {
    try {
      return parseGameConfig({ callMode: 'MANUAL', autoIntervalSec: 8, prizes: raw }).prizes;
    } catch {
      /* ignore */
    }
  }
  return defaultPrizes();
}

const NICKNAME_RE = /^[\p{L}\p{N} _.-]+$/u;

export function normalizeNickname(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Nickname is required');
  const nickname = input.replace(/\s+/g, ' ').trim();
  if (nickname.length < NICKNAME_MIN_LENGTH || nickname.length > NICKNAME_MAX_LENGTH) {
    throw new Error(`Nickname must be ${NICKNAME_MIN_LENGTH}-${NICKNAME_MAX_LENGTH} characters`);
  }
  if (!NICKNAME_RE.test(nickname)) {
    throw new Error('Nickname may use letters, numbers, spaces, dot, dash and underscore only');
  }
  return nickname;
}

const ROOM_CODE_RE = new RegExp(`^[A-Z0-9]{${ROOM_CODE_LENGTH}}$`);

export function normalizeRoomCode(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Room code is required');
  const code = input.trim().toUpperCase();
  if (!ROOM_CODE_RE.test(code)) throw new Error('Room code must be 6 letters or digits');
  return code;
}

/** Sanitise chat text: single line, no control characters, bounded length. */
export function sanitizeChatContent(input: unknown): string {
  if (typeof input !== 'string') throw new Error('Message is required');
  // eslint-disable-next-line no-control-regex
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0) throw new Error('Message cannot be empty');
  if (cleaned.length > CHAT_MAX_LENGTH) throw new Error(`Message cannot exceed ${CHAT_MAX_LENGTH} characters`);
  return cleaned;
}

export const idempotencyKeySchema = z.string().min(8).max(100).optional();
export const prizeTypeSchema = z.enum(prizeTypeTuple);
