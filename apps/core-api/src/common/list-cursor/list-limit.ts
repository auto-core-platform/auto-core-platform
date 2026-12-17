import { BadRequestException } from '@nestjs/common';
import { LIST_LIMIT_INVALID_CODE } from './list-cursor.constants.js';

function listLimitInvalidException(max: number): BadRequestException {
  return new BadRequestException({
    code: LIST_LIMIT_INVALID_CODE,
    message: `limit must be a whole number from 1 to ${max}.`,
  });
}

/**
 * Reads a `limit` query value. No value gives the default; anything that is not a whole number from 1 to `max` is a
 * 400 `LIST_LIMIT_INVALID`, never a silently corrected page size (AUT-2538).
 */
export function parseListLimit(
  raw: string | number | undefined,
  options: { defaultLimit: number; max: number },
): number {
  if (raw === undefined) {
    return options.defaultLimit;
  }
  const text = String(raw).trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > options.max) {
    throw listLimitInvalidException(options.max);
  }
  return parsed;
}
