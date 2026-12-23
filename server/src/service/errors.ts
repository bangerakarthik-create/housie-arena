import type { ErrorCode } from '@housie/shared';

/** Error with a safe, client-facing code and message. */
export class ServiceError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ServiceError';
    this.code = code;
  }
}

export function errorPayload(err: unknown): { code: ErrorCode; message: string } {
  if (err instanceof ServiceError) return { code: err.code, message: err.message };
  return { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' };
}
